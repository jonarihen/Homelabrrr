// Makes the backups people scheduled for their VMs (vm_backup_schedules), if an
// administrator has switched that on (utils/portalBackups.ts).
//
// The host does the work. A row is moved to its next time before the host is
// asked, so a run can never happen twice, and everything needed to follow it is
// in the database, so a restart of the portal changes nothing. This loop also
// keeps backups started by hand up to date, see routes/vms/backups.ts.

import { and, asc, eq, lte } from 'drizzle-orm';
import { findLive } from './alarmMonitor.ts';
import { db, type DbOrTx } from './db/client.ts';
import { backupTasks, users, vmBackupSchedules } from './db/schema/index.ts';
import { createVMBackup, deleteVMBackup, getAllVMs, getHostIdForNode, getLXCStatus, getTaskLog, getVMBackups, getVMStatus } from './proxmox.ts';
import { backupStorageForVm, refreshBackupTasks } from './routes/vms/backups.ts';
import { logSystemAudit } from './utils/audit.ts';
import { archiveFromLog, retention, type Made } from './utils/backupPlan.ts';
import { parseUpid } from './utils/backupTask.ts';
import { decodeNodeRef } from './utils/nodeRef.ts';
import { notifyVmOwner } from './utils/notifyVmOwner.ts';
import { portalBackupsOn } from './utils/portalBackups.ts';
import { portalLink } from './utils/portalLink.ts';
import { nextRun } from './utils/schedule.ts';
import { storageExposedForHost } from './utils/storageVisibility.ts';
import { translateUpstreamError } from './utils/upstreamError.ts';
import { userCanPerformVmOp, vmAssignees } from './utils/vmAccess.ts';
import { vmMigrationPending, withVmMigrationLock } from './utils/vmMigrationLock.ts';

const TICK_MS = 30_000;
// A run the portal or the host slept through is made up for within this time.
const TOO_LATE_MS = 6 * 60 * 60_000;
// Proxmox writes one backup after the other on a node; more would only queue there.
const PER_NODE = 2;
// How long a finished task may take to show its log.
const LOG_PATIENCE_MS = 60 * 60_000;

type Schedule = typeof vmBackupSchedules.$inferSelect;
type Task = typeof backupTasks.$inferSelect;
type Result = 'ok' | 'failed' | 'missed' | 'skipped' | 'unknown';
type Change = Partial<typeof vmBackupSchedules.$inferInsert>;

let timer: ReturnType<typeof setInterval> | null = null;
let running: Promise<void> | null = null;
let stopping = false;

const nameOf = (row: Schedule, vm?: any) => String(vm?.name || `VM ${row.vmid}`);
const audit = (row: Schedule, what: string, detail = '') => logSystemAudit(`vm_scheduled_backup_${what}`, `${row.node}/${row.vmid}`, detail, 'scheduler');
const tell = (row: Schedule, title: string, detail: string) =>
  notifyVmOwner('backup.failed', row.node, row.vmid, { title, detail, url: portalLink(`/vm/${row.node}/${row.vmid}/backups`) });

// Takes the due run, or finds that somebody changed the schedule meanwhile.
async function claim(row: Schedule, change: Change, database: DbOrTx = db) {
  const claimed = await database.update(vmBackupSchedules).set(change)
    .where(and(eq(vmBackupSchedules.id, row.id), eq(vmBackupSchedules.node, row.node), eq(vmBackupSchedules.next_run_at, row.next_run_at!)));
  return claimed.rowCount === 1;
}
function passed(row: Schedule, result: Result | 'running', now: number): Change {
  const next_run_at = new Date(nextRun(now, row));
  // The run before this one is not over: keep following it.
  if (row.last_result === 'running') return { next_run_at };
  return { next_run_at, last_run_at: new Date(now), last_result: result, last_error: '', task_id: null };
}

// The same rights as making and deleting a backup by hand.
async function refusal(row: Schedule, hostId: number): Promise<'' | 'wait' | 'access' | 'storage'> {
  const [user] = row.user_id ? await db.select({ is_admin: users.is_admin }).from(users).where(eq(users.id, row.user_id)).limit(1) : [];
  if (!user) return 'access';
  if (!await userCanPerformVmOp(row.user_id!, row.node, row.vmid, false, 'vm.backups.schedule')) {
    // An assignment without a host number cannot always be placed; that is no loss of access.
    return (await vmAssignees(row.node, row.vmid)).some(({ userId }) => userId === row.user_id) ? 'wait' : 'access';
  }
  return user.is_admin || await storageExposedForHost(hostId, row.storage) ? '' : 'storage';
}

const WHY = {
  access: 'The person who set them up can no longer use this VM.',
  storage: 'An administrator closed the backup storage for users.',
};

async function stop(row: Schedule, vm: any, why: keyof typeof WHY) {
  if (!await claim(row, { next_run_at: null, stopped: why })) return;
  await audit(row, 'stopped', why);
  await tell(row, `${nameOf(row, vm)}: scheduled backups have stopped`, `${WHY[why]} Set them up again on the Backups tab of the VM.`);
}

async function run(row: Schedule, vms: any[]) {
  const now = Date.now();
  const vm = findLive(vms, row.node, row.vmid);
  if (now - row.next_run_at!.getTime() > TOO_LATE_MS) {
    if (!await claim(row, passed(row, 'missed', now))) return;
    await audit(row, 'missed');
    await tell(row, `${nameOf(row, vm)}: a scheduled backup was missed`, 'It could not start for 6 hours, because the portal, the host or the VM was not available. The next one runs as planned.');
    return;
  }
  // Without an answer from the host it stays due and is tried again.
  if (!vm) return;
  const refused = await refusal(row, vm.hostId);
  if (refused === 'wait') return;
  if (refused) { await stop(row, vm, refused); return; }

  const { lock } = await (vm.type === 'lxc' ? getLXCStatus : getVMStatus)(row.node, row.vmid) as { lock?: string };
  const busy = await db.select().from(backupTasks).where(eq(backupTasks.status, 'running'));
  if (lock === 'backup' || busy.some((task) => task.vmid === row.vmid && findLive([vm], task.node, task.vmid))) {
    if (await claim(row, passed(row, 'skipped', now))) await audit(row, 'skipped');
    return;
  }
  const { nodeRef, nodeName } = decodeNodeRef(row.node);
  if (row.last_result === 'running') return; // it ended, but is not put away yet
  if (lock || busy.filter((task) => [nodeRef, nodeName].includes(task.node)).length >= PER_NODE) return; // waits its turn

  let failure: string | null = null;
  await withVmMigrationLock(row.vmid, async (database) => {
    if (await vmMigrationPending(database, row.vmid) || !await portalBackupsOn(database) || !await claim(row, passed(row, 'running', now), database)) return;
    let upid: string;
    // Without "remove" Proxmox would apply the storage's own retention to all
    // backups of this VM, also to those made by hand.
    try { upid = await createVMBackup(row.node, row.vmid, { storage: row.storage, notes: 'Scheduled backup', remove: 0 }) as string; }
    catch (err: any) {
      console.warn(`[backups] could not start ${row.node}/${row.vmid}: ${err.message}`);
      failure = translateUpstreamError(err)?.detail ?? 'Proxmox did not accept it.';
      return;
    }
    await database.transaction(async (tx) => {
      const [task] = await tx.insert(backupTasks).values({
        user_id: row.user_id, node: row.node, vmid: row.vmid, upid, storage: row.storage, started_epoch: parseUpid(upid)?.startTime || 0, schedule_id: row.id,
      }).returning({ id: backupTasks.id });
      await tx.update(vmBackupSchedules).set({ task_id: task!.id }).where(eq(vmBackupSchedules.id, row.id));
    });
    await audit(row, 'started', row.storage);
  }, true);
  if (failure !== null && await finish(row, { last_result: 'failed', last_error: failure })) {
    await audit(row, 'failed', failure);
    await tell(row, `${nameOf(row, vm)}: the scheduled backup failed`, `It could not be started. ${failure}`);
  }
}

async function finish(row: Schedule, change: Change) {
  const done = await db.update(vmBackupSchedules).set(change).where(and(eq(vmBackupSchedules.id, row.id), eq(vmBackupSchedules.last_result, 'running')));
  return done.rowCount === 1;
}

// ─── After a run ─────────────────────────────────────────────────────────────

// Remembers what the run made, then lets go of what is more than wanted. An
// archive is only forgotten when it is no longer listed, so a deletion that did
// not work is tried again after the next run.
//
// The task and its archive stay where the VM was then; it may have moved since.
async function tidy(row: Schedule, task: Task) {
  let volid: string | null;
  try { volid = archiveFromLog(await getTaskLog(task.node, task.upid, { limit: 200 }) as any[] || [], task.storage!); }
  catch {
    if (Date.now() - (task.finished_at?.getTime() ?? 0) < LOG_PATIENCE_MS) return; // asked again at the next tick
    volid = null;
  }
  if (!volid || backupStorageForVm(volid, String(row.vmid)) !== task.storage) { await finish(row, { last_result: 'ok' }); return; }

  const hostId: number = await getHostIdForNode(row.node, row.vmid);
  let complete = true;
  const listed: any[] = await getVMBackups(row.node, row.vmid, db, { onIncomplete: () => { complete = false; } }).catch(() => { complete = false; return []; });
  const at = Number(listed.find((archive) => archive.volid === volid)?.ctime) || Number(task.started_epoch);
  const { made, remove } = retention({ made: row.made, listed, newest: { hostId: await getHostIdForNode(task.node, row.vmid), storage: task.storage!, volid, at }, keep: row.keep, hostId, complete });
  if (!await finish(row, { last_result: 'ok', made })) return;
  let left = 0;
  for (const old of remove) {
    if (!await portalBackupsOn()) return; // the rest stays for the run after the next switching on
    if (!await discard(row, old, hostId)) left += 1;
  }
  if (left) await db.update(vmBackupSchedules).set({ last_error: 'An older backup could not be deleted' }).where(and(eq(vmBackupSchedules.id, row.id), eq(vmBackupSchedules.last_result, 'ok')));
}

async function discard(row: Schedule, old: Made, hostId: number) {
  if (backupStorageForVm(old.volid, String(row.vmid)) !== old.storage) return false;
  if (await refusal({ ...row, storage: old.storage }, hostId)) return true; // not theirs to delete any more
  try {
    await deleteVMBackup(row.node, old.storage, old.volid);
    await audit(row, 'pruned', old.volid);
    return true;
  } catch (err: any) {
    console.warn(`[backups] could not delete ${old.volid}: ${err.message}`);
    return false;
  }
}

async function follow() {
  const open = await db.select({ row: vmBackupSchedules, task: backupTasks }).from(vmBackupSchedules)
    .leftJoin(backupTasks, eq(backupTasks.id, vmBackupSchedules.task_id)).where(eq(vmBackupSchedules.last_result, 'running'));
  for (const { row, task } of open) {
    try {
      if (!task) await finish(row, { last_result: 'unknown' }); // the portal stopped just as it began
      else if (task.status === 'ok') await tidy(row, task);
      else if (task.status === 'failed') await finish(row, { last_result: 'failed', last_error: translateUpstreamError(task.status_detail)?.detail ?? task.status_detail ?? '' });
    } catch (err: any) { console.warn(`[backups] ${row.node}/${row.vmid}: ${err.message}`); }
  }
}

async function tick() {
  await refreshBackupTasks(await db.select().from(backupTasks).where(eq(backupTasks.status, 'running')));
  // Switched off, nothing is started and nothing is deleted.
  if (!await portalBackupsOn()) return;
  await follow();
  const now = Date.now();
  const due = await db.select().from(vmBackupSchedules).where(lte(vmBackupSchedules.next_run_at, new Date(now))).orderBy(asc(vmBackupSchedules.next_run_at), asc(vmBackupSchedules.id));
  if (!due.length) return;
  const vms = await getAllVMs();
  for (const row of due) {
    if (stopping || !await portalBackupsOn()) return;
    // A busy VM leaves the row due; the next tick tries again until it is too late.
    try { await run(row, vms); }
    catch (err: any) { if (err.statusCode !== 409) console.warn(`[backups] ${row.node}/${row.vmid}: ${err.message}`); }
  }
}

/** One round over the schedules. Never overlaps with itself. */
export function runVmBackupTick(): Promise<void> {
  running ??= tick().catch((err) => { console.error(`[backups] tick failed: ${err.message}`); }).finally(() => { running = null; });
  return running;
}

/** Resolves when nothing is under way any more. */
export const vmBackupTickDone = async () => { await running; };

export function startVmBackupScheduler() {
  stopping = false;
  timer = setInterval(() => { void runVmBackupTick(); }, TICK_MS);
  timer.unref?.();
}

export async function stopVmBackupScheduler() {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = null;
  await running;
}
