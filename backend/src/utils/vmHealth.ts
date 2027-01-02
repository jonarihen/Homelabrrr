// What is wrong with a VM, without anybody having set up an alarm. Pure: the
// loop that looks at the VMs is src/healthMonitor.ts, and the words are in
// frontend/src/utils/attention.js.

import { backupBelongsToTask } from './backupTask.ts';

const DISK_FULL = 85;
const DISK_URGENT = 95;
// 90% of 14 TB still leaves room for months, so a share alone says little there.
const PLENTY_BYTES = 100 * 2 ** 30;
const DAY_MS = 86_400_000;
export const BACKUP_MAX_AGE_MS = 14 * DAY_MS;

export type Problem =
  | { kind: 'stopped'; urgent: boolean; after: 'off_hours' | 'reboot'; at: number }
  | { kind: 'disk'; urgent: boolean; percent: number; where: string }
  | { kind: 'lease'; urgent: boolean; ended: boolean; at: number }
  | { kind: 'backup'; urgent: boolean; at: number | null };

export interface Filesystem { mountpoint: string; usedBytes: number | null; totalBytes: number | null }

export interface Seen {
  /** What the guest says about its disks, or null when it did not say. */
  disks: Filesystem[] | null;
  /** When the last good backup was made; null when a missing one is not known to be a problem. */
  backup: { at: number | null } | null;
  lease: { status: string; expiresAt: Date | null; reclaimable: boolean } | null;
  /** A start the portal tried and that failed, while the VM is off. */
  failedStart: { after: 'off_hours' | 'reboot'; at: number } | null;
}

/**
 * The disk that somebody should look at, or null. It counts from 85% full; with more
 * than 100 GB free only from 95%, and then it is not urgent.
 */
export function fullDisk(filesystems: Filesystem[] | null) {
  const full = (filesystems ?? []).flatMap(({ mountpoint, usedBytes, totalBytes }) => {
    if (!totalBytes || usedBytes === null) return [];
    const percent = Math.min(100, usedBytes / totalBytes * 100);
    const plenty = totalBytes - usedBytes > PLENTY_BYTES;
    return percent >= (plenty ? DISK_URGENT : DISK_FULL) ? [{ where: mountpoint, percent, urgent: percent >= DISK_URGENT && !plenty }] : [];
  });
  return full.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.percent - a.percent)[0] ?? null;
}

export function problemsOf({ disks, backup, lease, failedStart }: Seen, now: number): Problem[] {
  const problems: Problem[] = [];
  const ended = lease?.status === 'expired';
  // With the lease ended it is meant to be off.
  if (failedStart && !ended) problems.push({ kind: 'stopped', urgent: true, ...failedStart });
  const disk = fullDisk(disks);
  if (disk) problems.push({ kind: 'disk', urgent: disk.urgent, percent: Math.floor(disk.percent), where: disk.where });
  if (lease?.expiresAt && (ended || lease.status === 'expiring')) {
    const at = lease.expiresAt.getTime();
    // Long ended and nobody renewed it: no longer news.
    problems.push({ kind: 'lease', urgent: ended ? !lease.reclaimable : at - now < DAY_MS, ended, at });
  }
  if (backup && (backup.at === null || now - backup.at > BACKUP_MAX_AGE_MS)) problems.push({ kind: 'backup', urgent: false, at: backup.at });
  return problems.sort(byUrgency);
}

const ORDER = ['stopped', 'disk', 'lease', 'backup'];
// Within a kind: the fullest disk, the lease that ends first, the oldest backup.
const weight = (problem: Problem) => (problem.kind === 'disk' ? -problem.percent : problem.at ?? 0);

export function byUrgency(a: Problem, b: Problem) {
  return Number(b.urgent) - Number(a.urgent) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || weight(a) - weight(b);
}

// A backup is stamped with the time it began, by the same clock as its task.
const SAME_RUN_SECONDS = 120;

/** When the newest usable archive was made (ms), or null. */
export function newestGoodBackup(
  archives: { storage: string; ctime?: number; verification?: { state?: string } }[],
  tasks: { status: string | null; storage: string | null; upid: string; started_epoch: number | null }[],
) {
  let newest = 0;
  for (const archive of archives) {
    const ctime = Number(archive.ctime) || 0;
    if (ctime <= newest || archive.verification?.state === 'failed') continue;
    // Still being written, or left behind by a run that failed.
    const broken = tasks.some((task) => backupBelongsToTask(archive, task)
      && (task.status === 'running' || (task.status === 'failed' && ctime <= (Number(task.started_epoch) || 0) + SAME_RUN_SECONDS)));
    if (!broken) newest = ctime;
  }
  return newest ? newest * 1000 : null;
}

/** When QEMU says the VM was created (ms): `meta: creation-qemu=9.0.2,ctime=1700000000`. */
export function createdAt(config: any) {
  const seconds = Number(/(?:^|,)ctime=(\d+)/.exec(String(config?.meta ?? ''))?.[1]);
  return seconds ? seconds * 1000 : null;
}
