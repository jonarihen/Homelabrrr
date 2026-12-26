// Per-VM power schedule enforcement loop.
//
// Every minute this scans enabled vm_schedules rows, evaluates each VM's OFF
// window in its configured timezone/days, and drives Proxmox power actions:
//   - Entering (or still inside) the OFF window with the VM running → graceful
//     shutdown, hard-stop fallback (proxmox.scheduledStopVM).
//   - Leaving the OFF window with the VM stopped → start.
// Manual overrides win: a manual start inside the OFF window is detected (the
// scheduler already stopped the VM this window, yet it's running again) and
// respected until the next scheduled stop. A "skip tonight" one-off suppresses
// actions until skip_until.

import { and, count, eq, sql } from 'drizzle-orm';
import { db, pool, type DbOrTx } from './db/client.ts';
import { vmSchedules } from './db/schema/index.ts';
import { getAllVMs, scheduledStopVM, scheduledStartVM } from './proxmox.ts';
import { logSystemAudit, logAuditEntry } from './utils/audit.ts';
import { runFullTagSync, isTagSyncRunning, getTagSyncSettings } from './utils/vmTags.ts';
import { decodeNodeRef, nodeLookupCandidates } from './utils/nodeRef.ts';
import { withMigrationSafeSchedule } from './utils/vmMigrationLock.ts';
import { pinLegacyAssignments } from './utils/vmAccess.ts';
import { leaseBlocksStart } from './utils/leases.ts';
import {
  isValidTime, isValidTimezone, timeToMinutes, zonedParts, offWindowContains,
} from './utils/schedule.ts';

const TICK_MS = 60_000;
const FIRST_RUN_DELAY_MS = 15_000;
const SHUTDOWN_TIMEOUT_MS = Number(process.env.VM_SCHEDULE_SHUTDOWN_TIMEOUT_MS) || 120_000;

// Guards against a slow tick overlapping the next timer fire, and against
// issuing a duplicate action for a VM whose stop/start is still in flight.
let ticking = false;
let stopping = false;
const inFlight = new Set<string>();
const claiming = new Set<string>();
let firstRunTimer: ReturnType<typeof setTimeout> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;

export function findVmStatus(vms: any[], node: any, vmid: any) {
  const candidates = new Set(nodeLookupCandidates(node));
  const target = Number.parseInt(vmid, 10);
  const vm = vms.find((v) => (
    Number.parseInt(v.vmid, 10) === target
    && (decodeNodeRef(node).hostId !== null ? v.nodeRef === decodeNodeRef(node).nodeRef : candidates.has(v.nodeRef) || candidates.has(v.node))
  ));
  return vm ? vm.status : null;
}

type Schedule = typeof vmSchedules.$inferSelect;
type ScheduleFlags = Pick<Schedule, 'last_off' | 'running_due_to_manual' | 'stopped_this_window'>;

function scheduleConfigurationMatches(schedule: Schedule) {
  return and(
    eq(vmSchedules.id, schedule.id),
    eq(vmSchedules.node, schedule.node),
    eq(vmSchedules.vmid, schedule.vmid),
    eq(vmSchedules.enabled, true),
    sql`${vmSchedules.stop_time} IS NOT DISTINCT FROM ${schedule.stop_time}`,
    sql`${vmSchedules.start_time} IS NOT DISTINCT FROM ${schedule.start_time}`,
    sql`${vmSchedules.days} IS NOT DISTINCT FROM ${schedule.days}`,
    sql`${vmSchedules.timezone} IS NOT DISTINCT FROM ${schedule.timezone}`,
    sql`${vmSchedules.skip_until} IS NOT DISTINCT FROM ${schedule.skip_until}`,
    sql`date_trunc('milliseconds', ${vmSchedules.updated_at}) IS NOT DISTINCT FROM ${schedule.updated_at}`,
  );
}

function scheduleSnapshotMatches(schedule: Schedule) {
  return and(
    scheduleConfigurationMatches(schedule),
    sql`${vmSchedules.last_off} IS NOT DISTINCT FROM ${schedule.last_off}`,
    sql`${vmSchedules.running_due_to_manual} IS NOT DISTINCT FROM ${schedule.running_due_to_manual}`,
    sql`${vmSchedules.stopped_this_window} IS NOT DISTINCT FROM ${schedule.stopped_this_window}`,
  );
}

async function markAction(schedule: Schedule, action: string, detail: string, database: DbOrTx) {
  await database.update(vmSchedules)
    .set({ last_action: `${action}${detail ? `:${detail}` : ''}`, last_action_at: Date.now() })
    .where(scheduleConfigurationMatches(schedule));
}

// Execute a stop/start out of band so a slow graceful shutdown doesn't stall the
// tick or other VMs. Updates bookkeeping + audit on completion.
function claimAndRunAction(schedule: Schedule, action: 'stop' | 'start', flags: ScheduleFlags) {
  if (stopping) return;
  const key = `${schedule.node}/${schedule.vmid}`;
  if (inFlight.has(key) || inFlight.size >= pool.options.max - 1) return;
  inFlight.add(key);
  claiming.add(key);

  const target = `${schedule.node}/${schedule.vmid}`;
  const run = withMigrationSafeSchedule(schedule, async (database) => {
    if (stopping) return;
    const claimed = await database.update(vmSchedules).set(flags).where(scheduleSnapshotMatches(schedule));
    if (claimed.rowCount !== 1) return;
    claiming.delete(key);
    try {
      if (action === 'start' && await leaseBlocksStart(schedule.node, schedule.vmid, database)) {
        await markAction(schedule, 'start_skipped', 'lease_expired', database);
        return;
      }
      const result = action === 'stop'
        ? await scheduledStopVM(schedule.node, schedule.vmid, { timeoutMs: SHUTDOWN_TIMEOUT_MS }, database)
        : await scheduledStartVM(schedule.node, schedule.vmid, database);
      if (action === 'stop') {
        await database.update(vmSchedules)
          .set({
            stopped_this_window: sql`CASE WHEN ${vmSchedules.last_off} = 1 THEN true ELSE ${vmSchedules.stopped_this_window} END`,
            last_action: `stop:${result.method}`,
            last_action_at: Date.now(),
          })
          .where(scheduleConfigurationMatches(schedule));
      } else {
        await markAction(schedule, 'start', result.method, database);
      }
      void logSystemAudit(`vm_schedule_${action}`, target, `method=${result.method}`, 'scheduler');
    } catch (err: any) {
      await markAction(schedule, `${action}_failed`, '', database).catch(() => {});
      void logSystemAudit(`vm_schedule_${action}_failed`, target, String(err.message || err).slice(0, 300), 'scheduler');
    }
  });

  run.catch((err: any) => {
    console.warn(`[scheduler] error claiming schedule ${target}: ${err.message}`);
  }).finally(() => {
    claiming.delete(key);
    inFlight.delete(key);
  });
}

export async function runScheduleTick() {
  if (ticking || stopping) return;
  ticking = true;
  try {
    // Cheap early-out before touching Proxmox.
    const [{ c }] = await db.select({ c: count() }).from(vmSchedules).where(eq(vmSchedules.enabled, true));
    if (Number(c) === 0) return;

    let vms: any[] = [];
    try {
      vms = await getAllVMs();
    } catch (err: any) {
      console.warn(`[scheduler] could not list VMs this tick: ${err.message}`);
      // Without status we can't act safely — try again next tick.
      return;
    }

    const schedules = await db.select().from(vmSchedules).where(eq(vmSchedules.enabled, true));
    if (schedules.length === 0) return;

    const now = Date.now();
    const nowDate = new Date(now);

    for (const s of schedules) {
      try {
        if (claiming.has(`${s.node}/${s.vmid}`)) continue;
        // Skip malformed schedules rather than throw (keeps the loop alive).
        if (!isValidTime(s.stop_time) || !isValidTime(s.start_time) || !isValidTimezone(s.timezone)) {
          continue;
        }

        const parts = zonedParts(nowDate, s.timezone);
        const off = offWindowContains(parts, {
          stopM: timeToMinutes(s.stop_time),
          startM: timeToMinutes(s.start_time),
          days: Number(s.days),
        });

        const status = findVmStatus(vms, s.node, s.vmid);
        if (status === null) {
          // VM not visible (host down / not found). Freeze last_off so the
          // window edge is preserved and caught up once it reappears.
          continue;
        }

        const isRunning = status === 'running';
        const isStopped = status === 'stopped';
        const skipping = (Number(s.skip_until) || 0) > now;
        const prevOff = Number(s.last_off);
        const enteringOff = off && prevOff !== 1;
        const leavingOff = !off && prevOff === 1;

        let manual = Boolean(s.running_due_to_manual);
        let stoppedThisWindow = Boolean(s.stopped_this_window);
        let action: 'stop' | 'start' | null = null;

        // A fresh window boundary resets the per-window override/stop flags.
        if (enteringOff || leavingOff) {
          manual = false;
          stoppedThisWindow = false;
        }

        if (!skipping) {
          if (off) {
            if (!manual) {
              if (isRunning) {
                if (stoppedThisWindow) {
                  // We already stopped it this window, yet it's running →
                  // a manual start. Respect it until the next scheduled stop.
                  manual = true;
                } else if (!inFlight.has(`${s.node}/${s.vmid}`)) {
                  action = 'stop';
                }
              } else if (isStopped) {
                // Already off during the window — treat the window as satisfied
                // so a subsequent manual start is detected as an override.
                stoppedThisWindow = true;
              }
            }
          } else if (leavingOff && isStopped && !inFlight.has(`${s.node}/${s.vmid}`)) {
            // Start edge: only act at the transition so a manual daytime
            // shutdown outside the window is not fought.
            action = 'start';
          }
        }

        if (stopping) return;
        const flags: ScheduleFlags = {
          last_off: off ? 1 : 0,
          running_due_to_manual: manual,
          stopped_this_window: stoppedThisWindow,
        };
        if (action) {
          claimAndRunAction(s, action, flags);
          continue;
        }
        const res = await withMigrationSafeSchedule(s, async (database) => {
          if (stopping) return;
          return database.update(vmSchedules).set(flags).where(scheduleSnapshotMatches(s));
        });
        if (res?.rowCount !== 1) continue;

        if (manual && !s.running_due_to_manual) {
          void logSystemAudit('vm_schedule_manual_override', `${s.node}/${s.vmid}`, 'running inside off-window', 'scheduler');
        }
      } catch (err: any) {
        // One bad schedule must never abort the sweep.
        console.warn(`[scheduler] error evaluating schedule ${s.node}/${s.vmid}: ${err.message}`);
      }
    }
  } catch (err: any) {
    console.error(`[scheduler] tick failed: ${err.message}`);
  } finally {
    ticking = false;
  }
}

// ─── Background PVE tag auto-sync ticker ──────────────────────────────────────
//
// Periodically walks the fleet and corrects owner/VLAN tag drift (VMs re-tagged
// in the raw PVE UI, renamed VLANs, migrations/restores, lost assignment writes).
// The tick is coarse (every few minutes); each tick checks whether a full run is
// actually due based on the persisted interval and last-run time, so the cadence
// survives restarts and honours the DB-backed pause switch. A run is skipped when
// paused or when one is already in flight (in-memory single-run lock lives in
// utils/vmTags — the backend is single-process). Shares the exact fleet loop
// used by POST /admin/sync-vm-tags via runFullTagSync().
const TAG_SYNC_TICK_MS = 5 * 60 * 1000;   // re-evaluate whether a run is due
const tagSyncSchedulerStart = Date.now();
let tagSyncTimer: ReturnType<typeof setInterval> | null = null;

async function tagSyncTick() {
  try {
    if (isTagSyncRunning()) return;
    const settings = await getTagSyncSettings();
    if (settings.paused) return;

    // Anchor the cadence to the last completed run (persisted) so restarts don't
    // reset the clock; fall back to process start when nothing has run yet.
    const lastRunAt = settings.lastRun?.time ? Date.parse(settings.lastRun.time) : NaN;
    const anchor = Number.isFinite(lastRunAt) ? lastRunAt : tagSyncSchedulerStart;
    const dueAt = anchor + settings.intervalHours * 60 * 60 * 1000;
    if (Date.now() < dueAt) return;

    const summary = await runFullTagSync({ trigger: 'scheduled' });
    await logAuditEntry({
      username: 'system',
      action: 'vm_tags_sync_scheduled',
      target: 'all',
      detail: `${summary.checked} checked, ${summary.updated} updated, ${summary.failed} failed`,
    });
    console.log(`[tag-sync] scheduled run: ${summary.checked} checked, ${summary.updated} updated, ${summary.failed} failed (${summary.durationMs}ms)`);
  } catch (err: any) {
    if (err.code === 'TAG_SYNC_BUSY') return;   // manual run raced us — fine
    console.warn(`[tag-sync] scheduled run failed: ${err.message}`);
  }
}

export function startScheduler() {
  stopping = false;
  firstRunTimer = setTimeout(() => {
    runScheduleTick();
    intervalTimer = setInterval(runScheduleTick, TICK_MS);
  }, FIRST_RUN_DELAY_MS);
  tagSyncTimer = setInterval(() => { tagSyncTick(); }, TAG_SYNC_TICK_MS);
  tagSyncTimer.unref?.();   // don't keep the process alive just for the ticker
  pinLegacyAssignments().catch((err) => console.warn(`[scheduler] could not pin legacy assignments: ${err.message}`));
  console.log('[scheduler] VM power schedule loop armed');
  return stopScheduler;
}

export function stopScheduler() {
  stopping = true;
  if (firstRunTimer) clearTimeout(firstRunTimer);
  if (intervalTimer) clearInterval(intervalTimer);
  if (tagSyncTimer) clearInterval(tagSyncTimer);
  tagSyncTimer = null;
  firstRunTimer = null;
  intervalTimer = null;
}

export async function waitForSchedulerIdle(timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while ((ticking || inFlight.size > 0) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !ticking && inFlight.size === 0;
}
