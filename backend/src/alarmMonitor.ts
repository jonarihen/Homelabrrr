// Watches the VMs that have alarms (vm_alarms) and tells people. When an alarm
// goes off is decided in utils/vmAlarms.ts; this loop only looks and passes on.

import { and, eq, inArray } from 'drizzle-orm';
import { db } from './db/client.ts';
import { vmAlarms } from './db/schema/index.ts';
import { getAllVMs, getVMAgentData } from './proxmox.ts';
import { normalizeFilesystems } from './utils/guestAgent.ts';
import { decodeNodeRef, nodeLookupCandidates } from './utils/nodeRef.ts';
import { portalLink, sendAlarm } from './utils/notify.ts';
import { userCanPerformVmOp } from './utils/vmAccess.ts';
import {
  diskLevel, isLevel, levelMessage, powerMessage, stepLevel, stepPower, type AlarmKind, type Level, type LevelState, type PowerState,
} from './utils/vmAlarms.ts';

const TICK_MS = 60_000;
// The guest agent answers one question at a time, so disks are asked for less often.
const DISK_EVERY_MS = 5 * 60_000;
const PARALLEL = 4;

type Alarm = typeof vmAlarms.$inferSelect;

let timer: ReturnType<typeof setInterval> | null = null;
let running: Promise<void> | null = null;
let stopping = false;
const disksAsked = new Map<string, number>();

// A VM keeps its id when it moves to another node of the same cluster.
export function findLive(vms: any[], node: string, vmid: number) {
  const ref = decodeNodeRef(node);
  return vms.find((vm) => Number(vm.vmid) === vmid && (ref.hostId === null ? vm.node === ref.nodeName : vm.hostId === ref.hostId));
}

const nameOf = (vm: any) => String(vm.name || `VM ${vm.vmid}`);
const linkTo = (vm: any) => portalLink(`/vm/${vm.nodeRef}/${vm.vmid}/alarms`);

export async function vmName(node: string, vmid: number) {
  return nameOf(findLive(await getAllVMs().catch(() => []), node, vmid) ?? { vmid });
}

async function save(alarm: Alarm, state: object, note = '') {
  if (JSON.stringify(state) === JSON.stringify(alarm.state) && note === alarm.note) return true;
  const saved = await db.update(vmAlarms).set({ state, note }).where(and(eq(vmAlarms.id, alarm.id), eq(vmAlarms.updated_at, alarm.updated_at)));
  return saved.rowCount === 1; // no longer there, or changed meanwhile
}

async function checkPower(alarms: Alarm[], vm: any, now: number) {
  for (const alarm of alarms) {
    const { state, event } = stepPower(alarm.state as PowerState, { status: vm.status, uptime: vm.uptime }, now);
    if (!await save(alarm, state) || event !== alarm.kind) continue;
    await sendAlarm(alarm, nameOf(vm), { ...powerMessage(nameOf(vm), event), url: linkTo(vm), tone: event === 'stopped' ? 'warning' : 'info' });
  }
}

async function checkLevel(alarm: Alarm, vm: any, level: Level, now: number) {
  const settings = { kind: alarm.kind as AlarmKind, threshold: alarm.threshold, minutes: alarm.minutes };
  const { state, event } = stepLevel(settings, alarm.state as LevelState, level, now);
  if (!await save(alarm, state) || !event) return;
  await sendAlarm(alarm, nameOf(vm), { ...levelMessage(nameOf(vm), settings, level, event), url: linkTo(vm), tone: event === 'fired' ? 'warning' : 'success' });
}

export async function filesystemsOf(vm: any) {
  if (vm.type === 'lxc') return [{ mountpoint: '/', usedBytes: Number(vm.disk) || 0, totalBytes: Number(vm.maxdisk) || 0 }];
  return normalizeFilesystems(await getVMAgentData(vm.nodeRef, vm.vmid, 'get-fsinfo'));
}

async function checkVm(vm: any, alarms: Alarm[], now: number) {
  await checkPower(alarms.filter((alarm) => !isLevel(alarm.kind)), vm, now);
  const levels = alarms.filter((alarm) => isLevel(alarm.kind));
  if (vm.status !== 'running') {
    // Off: nothing to measure. A processor that was busy before does not count on.
    for (const alarm of levels) if (alarm.kind !== 'disk') await save(alarm, { lastSent: (alarm.state as LevelState).lastSent });
    return;
  }
  for (const alarm of levels) {
    if (alarm.kind === 'cpu' && vm.cpu !== undefined) await checkLevel(alarm, vm, { percent: vm.cpu * 100 }, now);
    if (alarm.kind === 'memory' && vm.maxmem) await checkLevel(alarm, vm, { percent: vm.mem / vm.maxmem * 100 }, now);
  }

  const disks = levels.filter((alarm) => alarm.kind === 'disk');
  const key = `${vm.hostId}/${vm.vmid}`;
  const fresh = disks.some((alarm) => (alarm.state as LevelState).percent === undefined && !alarm.note); // just set
  if (!disks.length || (!fresh && now - (disksAsked.get(key) ?? 0) < DISK_EVERY_MS)) return;
  disksAsked.set(key, now);
  let filesystems;
  try { filesystems = await filesystemsOf(vm); }
  catch {
    for (const alarm of disks) await save(alarm, alarm.state as object, 'agent');
    return;
  }
  for (const alarm of disks) {
    const level = diskLevel(filesystems, alarm.mountpoint);
    if (level) await checkLevel(alarm, vm, level, now);
    else await save(alarm, alarm.state as object, 'missing');
  }
}

// Somebody who lost the VM keeps their settings but hears nothing about it.
const mayWatch = (alarm: Alarm) => userCanPerformVmOp(alarm.user_id, alarm.node, alarm.vmid, false, 'vm.alarms.write');

async function tick() {
  const alarms = await db.select().from(vmAlarms);
  if (!alarms.length) return;
  const vms = await getAllVMs();
  const now = Date.now();
  const byVm = Map.groupBy(alarms, (alarm) => `${alarm.node}/${alarm.vmid}`);
  const queue = [...byVm.values()];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let group = queue.shift(); group && !stopping; group = queue.shift()) {
      const { node, vmid } = group[0]!;
      const vm = findLive(vms, node, vmid);
      if (!vm) continue; // host not reachable: that has its own message
      try {
        const allowed = [];
        for (const alarm of group) if (await mayWatch(alarm)) allowed.push(alarm);
        await checkVm(vm, allowed, now);
      } catch (err: any) { console.warn(`[alarms] ${node}/${vmid}: ${err.message}`); }
    }
  }));
}

/** One round over all alarms. Never overlaps with itself. */
export function runAlarmTick(): Promise<void> {
  running ??= tick().catch((err) => { console.error(`[alarms] tick failed: ${err.message}`); }).finally(() => { running = null; });
  return running;
}

/** A planned reboot that did not happen, for those who want to hear of reboots. */
export async function reportRebootProblem(node: string, vmid: number, result: 'failed' | 'missed', error: string) {
  try {
    const alarms = await db.select().from(vmAlarms)
      .where(and(eq(vmAlarms.kind, 'rebooted'), eq(vmAlarms.vmid, vmid), inArray(vmAlarms.node, nodeLookupCandidates(node))));
    if (!alarms.length) return;
    const vm = findLive(await getAllVMs().catch(() => []), node, vmid) ?? { vmid, nodeRef: node };
    const body = result === 'missed' ? 'It was more than 15 minutes late, so it was skipped.' : error;
    for (const alarm of alarms) {
      if (await mayWatch(alarm)) await sendAlarm(alarm, nameOf(vm), { title: `${nameOf(vm)}: the planned reboot ${result === 'missed' ? 'was skipped' : 'failed'}`, body, url: portalLink(`/vm/${vm.nodeRef}/${vmid}/power`), tone: 'warning' });
    }
  } catch (err: any) { console.warn(`[alarms] could not report a reboot: ${err.message}`); }
}

export function startAlarmMonitor() {
  stopping = false;
  timer = setInterval(() => { void runAlarmTick(); }, TICK_MS);
  timer.unref?.();
}

export async function stopAlarmMonitor() {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = null;
  await running;
}
