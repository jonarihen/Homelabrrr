// Scheduled backups, the part without a database or a network: what somebody may
// set, which archive a run made, and which old ones may go. The loop is
// src/vmBackupScheduler.ts.

import { isValidDaysMask, isValidTime, isValidTimezone } from './schedule.ts';

export const MAX_KEEP = 14;
export interface Made { hostId: number; storage: string; volid: string; at: number }

/** Cleans what a user sent, or says what is wrong with it. */
export function parsePlan(input: any) {
  const { time, days, timezone, storage, keep = 7 } = input || {};
  if (!isValidTime(time)) return { error: 'The time must be HH:MM (24-hour)' };
  if (!isValidDaysMask(days)) return { error: 'Choose at least one day' };
  if (!isValidTimezone(timezone)) return { error: 'The timezone must be a valid name, such as Europe/Copenhagen' };
  if (typeof storage !== 'string' || !storage) return { error: 'Choose a backup storage' };
  if (!Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) return { error: `Keep between 1 and ${MAX_KEEP} backups` };
  return { time, days, timezone, storage, keep } as { time: string; days: number; timezone: string; storage: string; keep: number };
}

/**
 * The volume a vzdump task wrote, from its log:
 *   creating vzdump archive '/mnt/pve/nas/dump/vzdump-qemu-102-2027_01_03-03_00_04.vma.zst'
 *   creating Proxmox Backup Server archive 'vm/102/2027-01-03T02:00:04Z'
 * Null when it does not say; then nobody knows, and nothing is deleted for it.
 */
export function archiveFromLog(lines: { t?: string }[], storage: string) {
  for (const { t } of lines) {
    const path = /\bcreating (?:[\w ]+ )?archive '([^']+)'/.exec(t ?? '')?.[1];
    if (path) return `${storage}:backup/${path.startsWith('/') ? path.slice(path.lastIndexOf('/') + 1) : path}`;
  }
  return null;
}

/**
 * What to remember and what to delete after a run that made `newest`. Only
 * archives this schedule made are ever named, and only once the new one is
 * really there. `complete` says that every storage was listed.
 */
export function retention({ made, listed, newest, keep, hostId, complete }: {
  made: Made[]; listed: { volid: string; ctime?: number; protected?: unknown }[]; newest: Made; keep: number; hostId: number; complete: boolean;
}) {
  const there = new Map(listed.map((archive) => [archive.volid, archive]));
  const all = [newest, ...made.filter((entry) => entry.volid !== newest.volid || entry.hostId !== newest.hostId)];
  if (!there.has(newest.volid)) return { made: all, remove: [] };
  // Archives on another host belong to the time before a migration.
  const here = all.filter((entry) => entry.hostId === hostId && there.has(entry.volid)).sort((a, b) => b.at - a.at);
  return {
    made: all.filter((entry) => entry.hostId !== hostId || there.has(entry.volid) || !complete),
    remove: here.slice(keep).filter((entry) => entry.volid !== newest.volid && !Number(there.get(entry.volid)!.protected)),
  };
}
