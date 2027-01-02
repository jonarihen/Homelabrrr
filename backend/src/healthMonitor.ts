// Looks at every VM now and then, so the portal can say what needs attention
// without asking Proxmox on every page view. What counts as a problem is decided
// in utils/vmHealth.ts. Whatever could not be read is left out: unknown is not a
// problem.

import { and, eq, gt, inArray } from 'drizzle-orm';
import { filesystemsOf, findLive } from './alarmMonitor.ts';
import { db } from './db/client.ts';
import { backupTasks, provisionedVms, vmBackupWaivers, vmLeases, vmReboots, vmSchedules } from './db/schema/index.ts';
import { getAllVMs, getHosts, getVMConfig, hostGet } from './proxmox.ts';
import { computeLeaseView, getLeaseSettings } from './utils/leases.ts';
import { portalBackupsOn } from './utils/portalBackups.ts';
import { storageVisibilityMap } from './utils/storageVisibility.ts';
import { assignedVmNodes } from './utils/vmAccess.ts';
import { BACKUP_MAX_AGE_MS, byUrgency, createdAt, fullDisk, newestGoodBackup, problemsOf, type Filesystem, type Problem } from './utils/vmHealth.ts';

const EVERY_MS = 15 * 60_000;
// Somebody who makes room wants to see that it worked.
const FULL_DISKS_EVERY_MS = 2 * 60_000;
// Hosts need a moment after a restart of the portal, and so does the portal.
const FIRST_LOOK_MS = 20_000;
const PARALLEL = 4;
const DAY_MS = 86_400_000;

interface Look {
  vm: any;
  disks: Filesystem[] | null;
  /** When the disks were read. */
  disksAt: number;
  backup: { at: number | null } | null;
  /** Backup storages the VM's node can use. */
  storages: string[];
  /** When it was last seen running. */
  runningAt: number;
}

let looks = new Map<string, Look>();
let checkedAt: number | null = null;
// Creation dates do not change, so each VM is asked once.
const created = new Map<string, number | null>();

let timer: ReturnType<typeof setTimeout> | null = null;
let diskTimer: ReturnType<typeof setTimeout> | null = null;
let rechecking: Promise<void> | null = null;
let running: Promise<void> | null = null;
let stopping = false;

const keyOf = (vm: any) => `${vm.hostId}/${vm.vmid}`;
const isAbout = (vm: any, row: { node: string; vmid: number }) => row.vmid === Number(vm.vmid) && !!findLive([vm], row.node, row.vmid);

async function inParallel<T>(items: T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let item = queue.shift(); item !== undefined && !stopping; item = queue.shift()) await work(item);
  }));
}

// Every archive of a host, listed once per storage instead of once per VM.
async function hostBackups(host: any) {
  const archives = new Map<number, any[]>();
  const storages = new Map<string, string[]>(); // by node
  let complete = true;
  const seen = new Set<string>();
  let nodes: any[] = [];
  try { nodes = await hostGet(host, '/nodes') as any[]; } catch { complete = false; }
  // A storage that is switched off can hold backups nobody can look at now. Only
  // here it says so; for a node, "disabled" also means that it is for other nodes.
  try { if ((await hostGet(host, '/storage') as any[]).some((s) => s.disable && s.content?.includes('backup'))) complete = false; } catch { complete = false; }
  for (const { node } of nodes) {
    let defs: any[];
    const base = `/nodes/${encodeURIComponent(node)}/storage`;
    // A node that is off may hold backups of its own.
    try { defs = (await hostGet(host, base) as any[]).filter((s) => s.enabled && s.content?.includes('backup')); } catch { complete = false; continue; }
    storages.set(node, defs.filter((s) => s.active).map((s) => s.storage));
    for (const { storage, active, shared } of defs) {
      const key = shared ? storage : `${node}/${storage}`;
      if (!active) { complete = false; continue; }
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        for (const archive of await hostGet(host, `${base}/${encodeURIComponent(storage)}/content?content=backup`) as any[] || []) {
          const vmid = Number(archive.vmid);
          archives.set(vmid, [...archives.get(vmid) ?? [], { ...archive, storage }]);
        }
      } catch { complete = false; }
    }
  }
  return { archives, storages, complete };
}

// A VM from this morning has no backup yet, and that is fine.
async function olderThanADay(vm: any, provisioned: { node: string; vmid: number; created_at: Date | null }[], now: number) {
  if (Number(vm.uptime) * 1000 > DAY_MS) return true;
  const made = provisioned.filter((row) => isAbout(vm, row)).map((row) => row.created_at?.getTime() ?? 0);
  if (made.length) return now - Math.max(...made) > DAY_MS;
  if (vm.type !== 'qemu') return false; // a container does not know
  const key = keyOf(vm);
  if (!created.has(key)) {
    try { created.set(key, createdAt(await getVMConfig(vm.nodeRef, vm.vmid))); } catch { return false; }
  }
  const at = created.get(key);
  return !!at && now - at > DAY_MS;
}

// Off, or without a guest agent: nothing is known about the disks.
async function readDisks(vm: any): Promise<Pick<Look, 'disks' | 'disksAt'>> {
  let disks: Filesystem[] | null = null;
  if (vm.status === 'running') {
    try { disks = await filesystemsOf(vm); } catch { /* no guest agent */ }
  }
  return { disks, disksAt: Date.now() };
}

/** Looks again at the VMs with a full disk, and at no others. */
export async function recheckFullDisks() {
  const full = [...looks.values()].filter((item) => fullDisk(item.disks));
  if (!full.length) return;
  const live = await getAllVMs();
  await inParallel(full, async (item) => {
    const vm = live.find((entry) => keyOf(entry) === keyOf(item.vm));
    const read = vm && await readDisks(vm);
    // A host or guest that does not answer changes nothing.
    if (read && (read.disks || vm.status !== 'running')) Object.assign(item, read);
  });
}

/** Takes over what was just read for the page of a VM, so that the two never disagree. */
export function noteDisks(node: string, vmid: number, disks: Filesystem[]) {
  const item = [...looks.values()].find(({ vm }) => isAbout(vm, { node, vmid }));
  if (item) Object.assign(item, { disks, disksAt: Date.now() });
}

async function look() {
  const now = Date.now();
  const vms = (await getAllVMs()).filter((vm) => !vm.template);
  const [hosts, tasks, provisioned] = await Promise.all([
    getHosts(),
    db.select().from(backupTasks).where(inArray(backupTasks.status, ['running', 'failed'])),
    db.select({ node: provisionedVms.node, vmid: provisionedVms.vmid, created_at: provisionedVms.created_at }).from(provisionedVms),
  ]);
  // Somebody else looks after the backups: their lists are not even read.
  const watchBackups = await portalBackupsOn();
  const backups = new Map<number, Awaited<ReturnType<typeof hostBackups>>>();
  if (watchBackups) await inParallel(hosts.filter((host) => vms.some((vm) => vm.hostId === host.id)), async (host) => { backups.set(host.id, await hostBackups(host)); });

  const next = new Map<string, Look>();
  await inParallel(vms, async (vm) => {
    const found = backups.get(vm.hostId);
    if (watchBackups && !found) return;
    const storages = found?.storages.get(vm.node) ?? [];
    const at = newestGoodBackup(found?.archives.get(Number(vm.vmid)) ?? [], tasks.filter((task) => isAbout(vm, task)));
    const recent = at !== null && now - at <= BACKUP_MAX_AGE_MS;
    const known = recent || (storages.length > 0 && !!found?.complete && await olderThanADay(vm, provisioned, now));
    next.set(keyOf(vm), { vm, ...await readDisks(vm), storages, backup: known ? { at } : null, runningAt: vm.status === 'running' ? now : looks.get(keyOf(vm))?.runningAt ?? 0 });
  });
  if (stopping) return;
  // One slow guest holds this up. What was read of the others meanwhile is newer.
  for (const [key, item] of next) {
    const old = looks.get(key);
    if (old && old.disksAt > item.disksAt) Object.assign(item, { disks: old.disks, disksAt: old.disksAt });
  }
  looks = next;
  checkedAt = now;
  for (const key of created.keys()) if (!next.has(key)) created.delete(key);
}

/** One look at all VMs. Never overlaps with itself. */
export function runHealthCheck(): Promise<void> {
  running ??= look().catch((err) => { console.error(`[health] check failed: ${err.message}`); }).finally(() => { running = null; });
  return running;
}

// ─── Reading ─────────────────────────────────────────────────────────────────

// Starts the portal tried itself in the last day. Anything else that is off may
// be off on purpose.
async function failedStarts(vmids: number[], now: number) {
  const since = now - DAY_MS;
  const [schedules, reboots] = await Promise.all([
    db.select().from(vmSchedules).where(and(inArray(vmSchedules.vmid, vmids), eq(vmSchedules.enabled, true), eq(vmSchedules.last_off, 0), gt(vmSchedules.last_action_at, since))),
    db.select().from(vmReboots).where(and(inArray(vmReboots.vmid, vmids), eq(vmReboots.last_result, 'failed'), gt(vmReboots.last_run_at, new Date(since)))),
  ]);
  return [
    ...schedules.filter((row) => row.last_action?.startsWith('start_failed')).map(({ node, vmid, last_action_at }) => ({ node, vmid, after: 'off_hours' as const, at: Number(last_action_at) })),
    ...reboots.map(({ node, vmid, last_run_at }) => ({ node, vmid, after: 'reboot' as const, at: last_run_at!.getTime() })),
  ].sort((a, b) => b.at - a.at);
}

async function judge(chosen: Look[], isAdmin: boolean): Promise<Map<Look, Problem[]>> {
  if (!chosen.length) return new Map();
  const now = Date.now();
  const vmids = [...new Set(chosen.map(({ vm }) => Number(vm.vmid)))];
  const hostIds = [...new Set(chosen.map(({ vm }) => vm.hostId as number))];
  const [leases, waivers, done, starts, { graceDays }, hidden, remind] = await Promise.all([
    db.select().from(vmLeases).where(inArray(vmLeases.vmid, vmids)),
    db.select().from(vmBackupWaivers).where(inArray(vmBackupWaivers.vmid, vmids)),
    // Finished since the last look. An older one is in what that look found, or has been deleted.
    db.select().from(backupTasks).where(and(inArray(backupTasks.vmid, vmids), eq(backupTasks.status, 'ok'), gt(backupTasks.finished_at, new Date(checkedAt ?? now)))),
    failedStarts(vmids, now),
    getLeaseSettings(),
    Promise.all(hostIds.map(async (id) => [id, await storageVisibilityMap(id)] as const)).then((entries) => new Map(entries)),
    portalBackupsOn(),
  ]);
  // The last look may be older than the press of a button.
  const live = starts.length ? await getAllVMs() : [];
  const result = new Map<Look, Problem[]>();
  for (const item of chosen) {
    const { vm } = item;
    const isThis = (row: { node: string; vmid: number }) => isAbout(vm, row);
    const lease = leases.find((row) => row.node === vm.nodeRef && row.vmid === Number(vm.vmid)) ?? leases.find(isThis);
    const failed = starts.find(isThis);
    const off = failed && item.runningAt < failed.at && findLive(live, vm.nodeRef, Number(vm.vmid))?.status === 'stopped';
    // Nothing to ask of somebody who has no storage to put a backup on.
    const canBackUp = isAdmin || item.storages.some((storage) => hidden.get(vm.hostId)?.get(storage) ?? true);
    const reminder = remind && canBackUp && !waivers.some(isThis) && !done.some(isThis);
    result.set(item, problemsOf({
      disks: item.disks,
      backup: reminder ? item.backup : null,
      lease: lease ? await computeLeaseView(lease, graceDays) : null,
      failedStart: off ? { after: failed.after, at: failed.at } : null,
    }, now));
  }
  return result;
}

// Members hear about the VMs assigned to them, administrators about all.
async function visibleTo(userId: number, isAdmin: boolean) {
  const all = [...looks.values()];
  if (isAdmin) return all;
  const assigned = await assignedVmNodes(userId);
  return all.filter(({ vm }) => assigned.some((row) => isAbout(vm, row)));
}

/** All problems somebody should know of, the most urgent first. */
export async function attentionFor(userId: number, isAdmin: boolean) {
  const judged = await judge(await visibleTo(userId, isAdmin), isAdmin);
  const items = [...judged].flatMap(([{ vm }, problems]) => problems.map((problem) => ({ nodeRef: vm.nodeRef as string, vmid: Number(vm.vmid), name: vm.name || `VM ${vm.vmid}`, ...problem })));
  return { checkedAt, items: items.sort((a, b) => byUrgency(a, b) || a.name.localeCompare(b.name)) };
}

/** The problems of one VM, whoever asks. The caller has checked that they may. */
export async function attentionOfVm(node: string, vmid: number, isAdmin: boolean) {
  const item = [...looks.values()].find(({ vm }) => isAbout(vm, { node, vmid }));
  return { checkedAt: checkedAt && Math.max(checkedAt, item?.disksAt ?? 0), problems: item ? (await judge([item], isAdmin)).get(item)! : [] };
}

/** Adds the problems to a list of VMs, for those the user is responsible for. */
export async function attachProblems<T extends { nodeRef: string; vmid: number }>(list: T[], userId: number, isAdmin: boolean) {
  const judged = [...await judge(await visibleTo(userId, isAdmin), isAdmin)].filter(([, problems]) => problems.length);
  return list.map((entry) => {
    const found = judged.find(([{ vm }]) => isAbout(vm, { node: entry.nodeRef, vmid: Number(entry.vmid) }));
    return found ? { ...entry, problems: found[1] } : entry;
  });
}

export function startHealthMonitor() {
  stopping = false;
  const round = async () => {
    await runHealthCheck();
    if (!stopping) timer = setTimeout(round, EVERY_MS).unref();
  };
  timer = setTimeout(round, FIRST_LOOK_MS).unref();
  const again = async () => {
    rechecking = recheckFullDisks().catch((err) => { console.error(`[health] check of full disks failed: ${err.message}`); });
    await rechecking;
    if (!stopping) diskTimer = setTimeout(again, FULL_DISKS_EVERY_MS).unref();
  };
  diskTimer = setTimeout(again, FULL_DISKS_EVERY_MS).unref();
}

export async function stopHealthMonitor() {
  stopping = true;
  if (timer) clearTimeout(timer);
  if (diskTimer) clearTimeout(diskTimer);
  timer = diskTimer = null;
  await Promise.all([running, rechecking]);
}
