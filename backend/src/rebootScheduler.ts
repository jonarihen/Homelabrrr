// Runs the reboots people scheduled for their VMs (vm_reboots).
//
// The host does the work: the portal only asks for the reboot when it is due and
// watches how it goes. A row is moved to its next time before the host is asked,
// so a reboot can never run twice, not even when the portal restarts meanwhile.

import { and, asc, eq, isNull, lt, lte } from 'drizzle-orm';
import { db } from './db/client.ts';
import { vmReboots } from './db/schema/index.ts';
import { reportRebootProblem } from './alarmMonitor.ts';
import { resetVM, startReboot, waitForTask } from './proxmox.ts';
import { logSystemAudit } from './utils/audit.ts';
import { leaseBlocksStart } from './utils/leases.ts';
import { sanitizeError } from './utils/sanitize.ts';
import { nextRun } from './utils/schedule.ts';
import { vmMigrationPending, withVmMigrationLock } from './utils/vmMigrationLock.ts';

const TICK_MS = 30_000;
// After this long a reboot would come as a surprise (the portal or the host was
// away, or the VM was busy), so it is skipped and reported instead.
const TOO_LATE_MS = 15 * 60_000;
// How long the guest gets to shut down.
const SHUTDOWN_SECONDS = 300;
// Hosts asked at the same time, so a popular hour does not use up the database
// connections other work needs.
const PARALLEL = 4;
const KEEP_DONE_MS = 7 * 24 * 60 * 60_000;

export type Reboot = typeof vmReboots.$inferSelect;
type Result = 'ok' | 'forced' | 'failed' | 'missed' | 'not_running' | 'lease_expired' | 'unknown';

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;
let stopping = false;
const inFlight = new Set<Promise<void>>();

const following = (row: Reboot, now: number) => (row.time && row.days && row.timezone
  ? new Date(nextRun(now, { time: row.time, days: row.days, timezone: row.timezone })) : null);

async function finish(row: Reboot, result: Result, error = '') {
  await db.update(vmReboots).set({ last_result: result, last_error: error }).where(eq(vmReboots.id, row.id));
  await logSystemAudit(`vm_scheduled_reboot_${result}`, `${row.node}/${row.vmid}`, error, 'scheduler');
  // One that worked is noticed like any other reboot.
  if (result === 'failed' || result === 'missed') await reportRebootProblem(row.node, row.vmid, result, error);
}

// What Proxmox reports when the guest ignored the shutdown. Any other failure
// (a backup holds the VM, the host is away) is no reason to cut the power.
const guestDidNotShutDown = (err: any) => /quit\/powerdown failed/i.test(err?.exitstatus || '');

// Moves the row on and asks the host for the reboot. The lock is only held here,
// not while the VM reboots.
async function start(row: Reboot) {
  return withVmMigrationLock(row.vmid, async (database) => {
    const now = Date.now();
    const late = now - row.next_run_at!.getTime() > TOO_LATE_MS;
    if (!late && await vmMigrationPending(database, row.vmid)) return null; // stays due, tried again
    const claimed = await database.update(vmReboots)
      .set({ next_run_at: following(row, now), last_run_at: new Date(now), last_result: 'running', last_error: '' })
      .where(and(eq(vmReboots.id, row.id), eq(vmReboots.node, row.node), eq(vmReboots.next_run_at, row.next_run_at!)));
    if (claimed.rowCount !== 1) return null;
    if (late) return { result: 'missed' as const };
    try {
      if (await leaseBlocksStart(row.node, row.vmid, database)) return { result: 'lease_expired' as const };
      const { vmtype, upid } = await startReboot(row.node, row.vmid, SHUTDOWN_SECONDS, database);
      return upid ? { vmtype, upid } : { result: 'not_running' as const };
    } catch (err: any) {
      return { result: 'failed' as const, error: sanitizeError(err.message) };
    }
  }, true);
}

async function outcome(row: Reboot, vmtype: string, upid: string): Promise<[Result, string?]> {
  try {
    await waitForTask(row.node, upid, { timeoutMs: (SHUTDOWN_SECONDS + 120) * 1000 });
    return ['ok'];
  } catch (err: any) {
    // Without the task's own verdict the VM may be up and running again.
    if (!err.exitstatus) return ['unknown', sanitizeError(err.message)];
    if (!row.force || vmtype !== 'qemu' || !guestDidNotShutDown(err)) return ['failed', sanitizeError(err.message)];
  }
  try {
    await resetVM(row.node, row.vmid);
    return ['forced'];
  } catch (err: any) {
    return ['failed', sanitizeError(err.message)];
  }
}

async function run(row: Reboot) {
  try {
    const started = await start(row);
    if (!started) return;
    if ('result' in started) { await finish(row, started.result!, started.error); return; }
    const watching = outcome(row, started.vmtype, started.upid)
      .then(([result, error]) => finish(row, result, error))
      .catch((err) => console.warn(`[reboots] could not record ${row.node}/${row.vmid}: ${err.message}`))
      .finally(() => { inFlight.delete(watching); });
    inFlight.add(watching);
  } catch (err: any) {
    // A busy VM leaves the row due; the next tick tries again until it is too late.
    if (err.statusCode !== 409) console.warn(`[reboots] ${row.node}/${row.vmid}: ${err.message}`);
  }
}

export async function runRebootTick() {
  if (ticking || stopping) return;
  ticking = true;
  try {
    const now = Date.now();
    await db.delete(vmReboots).where(and(isNull(vmReboots.next_run_at), lt(vmReboots.last_run_at, new Date(now - KEEP_DONE_MS))));
    const due = await db.select().from(vmReboots).where(lte(vmReboots.next_run_at, new Date(now))).orderBy(asc(vmReboots.next_run_at));
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let row = due.shift(); row && !stopping; row = due.shift()) await run(row);
    }));
  } catch (err: any) {
    console.error(`[reboots] tick failed: ${err.message}`);
  } finally {
    ticking = false;
  }
}

/** Resolves when nothing the last ticks started is still running. For tests. */
export async function rebootsSettled() {
  while (inFlight.size) await Promise.all(inFlight);
}

export function startRebootScheduler() {
  stopping = false;
  // Whatever a previous process was watching: the host finished it, unseen.
  db.update(vmReboots).set({ last_result: 'unknown' }).where(eq(vmReboots.last_result, 'running'))
    .catch((err) => console.warn(`[reboots] could not settle interrupted runs: ${err.message}`));
  timer = setInterval(() => { void runRebootTick(); }, TICK_MS);
  timer.unref?.();
}

export function stopRebootScheduler() {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = null;
}
