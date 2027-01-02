import { Router } from 'express';
import { setTimeout as delay } from 'node:timers/promises';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.ts';
import {
  vmMigrations, vmAssignments, vmSshConfigs, vmSshUserConfigs, vmTemplates, provisionedVms,
  memberRequests, vmAlarms, vmBackupSchedules, vmBackupWaivers, vmLeases, vmReboots, vmSchedules, publicIpAssignments, vmDetectedIps,
} from '../db/schema/index.ts';
import {
  getAllVMs, getHost, getHosts, remoteMigrateVm, getTaskStatus, getTaskLog,
  getVMConfig, getVMConfigCurrent, getLXCConfig, updateVMConfig, createVM, getSnapshots,
  getStorageDefs, getStorageContent, moveVmDisk, waitForTask, getVMStatus,
} from '../proxmox.ts';
import { readTaskProgress } from '../utils/taskProgress.ts';
import { hostHasSsh, runNodeCommands } from '../utils/pveSsh.ts';
import { sharedStorageKey } from '../utils/sharedStorage.ts';
import { requireAdmin } from '../middleware/auth.ts';
import { sanitizeError } from '../utils/sanitize.ts';
import { httpError, sendError } from '../utils/httpError.ts';
import { logAudit } from '../utils/audit.ts';
import { diskSizeGb } from '../utils/quota.ts';
import { decodeNodeRef, nodeLookupCandidates, isValidNodeName } from '../utils/nodeRef.ts';
import { assertNodeCapacity } from '../utils/capacity.ts';
import { lockVmMigration, vmMigrationPending } from '../utils/vmMigrationLock.ts';
import { planCdromDetach, checkStorageCompatibility } from '../utils/migrationPreflight.ts';
import {
  normalizeDiskStorages, resolveDiskTargets, planStorageMapping, sizeByTargetStorage,
} from '../utils/diskTargets.ts';

// Cross-host migration: move a guest between separate (non-clustered) Proxmox
// hosts. Two modes, decided per VM:
//
//  - remote_migrate: PVE's cross-cluster migration — copies every disk over
//    the network. Used for fully-local VMs (and always for LXC).
//  - adopt: for VMs with disks on storage BOTH hosts mount (same NFS export /
//    CIFS share, e.g. a TrueNAS share). Those disks are never copied — local
//    boot disks are first moved onto the shared storage, then a VM with the
//    same VMID is created on the target referencing the same volumes, then the
//    boot disks optionally move onto the target's local storage. Offline only.
//    PVE has no API to make the source cluster forget a VM without destroying
//    its disks. When the source host has SSH configured, the leftover config
//    file is archived off /etc/pve automatically (forgetSourceConfig);
//    otherwise it is kept behind (protection=1) and its removal is a one-line
//    manual step shown after the migration.
//
// Admin-only — this rewrites which host the portal considers authoritative.
const router = Router();
router.use(requireAdmin);

const GB = 1024 ** 3;

const DISK_KEY_RE = /^(?:scsi|virtio|sata|ide)\d+$|^(?:efidisk|tpmstate)\d+$/;
const IDENT_RE = /^[a-zA-Z0-9._-]+$/;

export async function repointVmRows(sourceNode, vmid, targetNode, database: DbOrTx = db) {
  await database.transaction(async (tx) => {
    await lockVmMigration(tx, Number(vmid));
    await repointVmRowsInTransaction(sourceNode, vmid, targetNode, tx);
  });
}

async function repointVmRowsInTransaction(sourceNode, vmid, targetNode, tx: DbOrTx) {
  const candidates = nodeLookupCandidates(sourceNode);
  if (candidates.length === 0) return;
  const policyCandidates = [...new Set([...candidates, ...nodeLookupCandidates(targetNode)])];
  for (const table of [vmLeases, vmSchedules, vmBackupSchedules, vmBackupWaivers, vmAssignments, vmSshConfigs, vmSshUserConfigs, vmTemplates]) {
    const rows = await tx.select().from(table)
      .where(and(eq(table.vmid, Number(vmid)), inArray(table.node, policyCandidates)))
      .orderBy(table.id).for('update');
    const groups = table === vmSshUserConfigs
      ? [...new Set(rows.filter((row) => candidates.includes(row.node)).map((row) => row.user_id))]
      : [null];
    for (const userId of groups) {
      const matches = rows.filter((row) => userId === null || row.user_id === userId);
      const source = candidates.map((node) => matches.find((row) => row.node === node)).find(Boolean);
      if (!source) continue;
      const duplicates = matches.filter((row) => row.id !== source.id).map((row) => row.id);
      if (duplicates.length > 0) {
        if (table === vmTemplates) {
          await tx.update(provisionedVms).set({ template_id: source.id })
            .where(inArray(provisionedVms.template_id, duplicates));
        }
        await tx.delete(table).where(inArray(table.id, duplicates));
      }
      await tx.update(table).set({ node: targetNode }).where(eq(table.id, source.id));
    }
  }
  await tx.update(provisionedVms).set({ node: targetNode })
    .where(and(eq(provisionedVms.vmid, Number(vmid)), inArray(provisionedVms.node, candidates)));
  // Several per VM, so there are no duplicates to settle.
  for (const table of [vmReboots, vmAlarms, memberRequests]) {
    await tx.update(table).set({ node: targetNode })
      .where(and(eq(table.vmid, Number(vmid)), inArray(table.node, candidates)));
  }
  // The detected-IP cache is re-filled on the next VM page visit at the new location.
  await tx.delete(vmDetectedIps).where(and(eq(vmDetectedIps.vmid, Number(vmid)), inArray(vmDetectedIps.node, policyCandidates)));
  const sourceRef = decodeNodeRef(sourceNode);
  const targetHostId = decodeNodeRef(targetNode).hostId;
  const sourceIpRows = sourceRef.hostId === null ? inArray(publicIpAssignments.node, candidates)
    : or(eq(publicIpAssignments.node, sourceRef.nodeRef), and(eq(publicIpAssignments.node, sourceRef.nodeName),
      or(eq(publicIpAssignments.proxmox_host_id, sourceRef.hostId), isNull(publicIpAssignments.proxmox_host_id))));
  await tx.update(publicIpAssignments).set({ node: targetNode, ...(targetHostId === null ? {} : { proxmox_host_id: targetHostId }) })
    .where(and(eq(publicIpAssignments.vmid, Number(vmid)), sourceIpRows));
}

export async function finalizeMigrationSuccess(
  database: DbOrTx,
  id: number,
  detail = '',
  { expectedStatus = 'running', keptSource }: { expectedStatus?: 'running' | 'needs_review'; keptSource?: boolean } = {},
): Promise<boolean> {
  const row = await database.transaction(async (tx) => {
    const [snapshot] = await tx.select({ vmid: vmMigrations.vmid }).from(vmMigrations).where(eq(vmMigrations.id, id));
    if (!snapshot) return;
    await lockVmMigration(tx, snapshot.vmid);
    const [claimed] = await tx.update(vmMigrations)
      .set({ status: 'ok', status_detail: detail, finished_at: new Date(), ...(keptSource === undefined ? {} : { kept_source: keptSource }) })
      .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, expectedStatus)))
      .returning();
    if (!claimed) return;
    if (expectedStatus === 'needs_review' && claimed.upid) {
      const task = await getTaskStatus(claimed.source_node, claimed.upid, tx);
      if (task?.status !== 'stopped' || task.exitstatus !== 'OK') {
        throw httpError(409, 'Upstream migration task must be stopped with an OK result before successful verification');
      }
    }
    if (claimed.mode !== 'adopt') await closeSteps(id, true, detail, tx);
    await repointVmRowsInTransaction(claimed.source_node, claimed.vmid, claimed.target_node, tx);
    return claimed;
  });
  if (!row) return false;
  console.log(`[migrate] VM ${row.vmid} migrated ${row.source_node} → ${row.target_node} (${row.mode})`);
  return true;
}

export async function finalizeMigrationFailure(database: DbOrTx, id: number, detail: string): Promise<boolean> {
  return database.transaction(async (tx) => {
    const [snapshot] = await tx.select({ vmid: vmMigrations.vmid }).from(vmMigrations).where(eq(vmMigrations.id, id));
    if (!snapshot) return false;
    await lockVmMigration(tx, snapshot.vmid);
    const [claimed] = await tx.update(vmMigrations).set({ status: 'error', status_detail: detail, finished_at: new Date() })
      .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'needs_review'))).returning();
    if (!claimed) return false;
    if (claimed.upid) {
      const task = await getTaskStatus(claimed.source_node, claimed.upid, tx);
      if (task?.status !== 'stopped' || !task.exitstatus || task.exitstatus === 'OK') {
        throw httpError(409, 'Upstream migration task must be stopped with a failed result before failure verification');
      }
    }
    return true;
  });
}

export async function recordMigrationStartFailure(id: number, uncertain: boolean) {
  if (!uncertain) return finalizeMigration(id, false, 'Upstream migration could not be started');
  await db.update(vmMigrations).set({
    status: 'needs_review', status_detail: 'Migration submission outcome is unknown; verify source, target and upstream tasks before resolving',
    upstream_status: 'submission:unknown',
  }).where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running')));
}

export async function finalizeMigration(id, ok, detail = '', { keptSource = false, contentionAttempts = 5, contentionDelayMs = 100 } = {}) {
  if (ok) {
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await finalizeMigrationSuccess(db, id, detail, { keptSource });
        } catch (err) {
          if (err.statusCode !== 409 || attempt + 1 >= contentionAttempts) throw err;
          await delay(contentionDelayMs);
        }
      }
    } catch (err) {
      console.error(`[migrate] portal finalization ${id} failed:`, err.message);
      try {
        await db.update(vmMigrations).set({
          status: 'needs_review',
          status_detail: `Upstream migration completed, but portal bookkeeping failed. Review and retry verification. ${detail}`.trim(),
          upstream_status: 'stopped:OK', kept_source: keptSource, finished_at: new Date(),
        }).where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running')));
      } catch (reviewError) {
        console.error(`[migrate] could not persist portal review state for ${id}:`, reviewError.message);
      }
      return false;
    }
  }
  const claimed = await db.update(vmMigrations)
    .set({ status: 'error', status_detail: detail, kept_source: keptSource, finished_at: new Date() })
    .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running')));
  if (claimed.rowCount === 0) return;
  const [row] = await db.select().from(vmMigrations).where(eq(vmMigrations.id, id)).limit(1);
  if (row.mode !== 'adopt') await closeSteps(id, false, detail);
}

// ─── Step tracking (same shape as provisioned_vms.steps) ─────────────────────

async function seedSteps(id, steps) {
  // steps is a jsonb column — store the array object directly, no JSON.stringify.
  await db.update(vmMigrations)
    .set({ steps: steps.map((s) => ({ key: s.key, label: s.label, status: s.status || 'pending', note: s.note || '' })) })
    .where(eq(vmMigrations.id, id));
}

async function readSteps(id, database: DbOrTx = db) {
  const [row] = await database.select({ steps: vmMigrations.steps }).from(vmMigrations).where(eq(vmMigrations.id, id)).limit(1);
  return Array.isArray(row?.steps) ? row.steps : [];
}

async function setStep(id, key, status, note) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ steps: vmMigrations.steps }).from(vmMigrations)
      .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running'))).for('update');
    if (!row) return;
    const steps = Array.isArray(row.steps) ? row.steps : [];
    const step = steps.find((s) => s.key === key);
    if (!step) return;
    step.status = status;
    if (note !== undefined) step.note = note;
    await tx.update(vmMigrations).set({ steps })
      .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running')));
  });
}

// Resolve every unfinished step when a migration ends: all done on success, the
// step that was running marked failed otherwise.
async function closeSteps(id, ok, detail, database: DbOrTx = db) {
  const steps = await readSteps(id, database);
  if (steps.length === 0) return;
  for (const step of steps) {
    if (step.status === 'done' || step.status === 'skipped' || step.status === 'error') continue;
    if (ok) { step.status = 'done'; continue; }
    if (step.status === 'active') {
      step.status = 'error';
      if (detail) step.note = detail;
    }
  }
  await database.update(vmMigrations).set({ steps }).where(eq(vmMigrations.id, id));
}

// ─── Transfer progress ───────────────────────────────────────────────────────

// PVE only exposes the disk-copy percentage in the task log, so progress is
// scraped from it: read the lines added since last time, keep the newest
// percentage, and store it on the row. Persisting it (rather than holding it in
// memory) is what makes the bar survive a page reload and a backend restart —
// refreshRunningMigrations resumes reading at the stored offset.
const LOG_BATCH = 512;
const LOG_MAX_BATCHES = 20; // bounds the catch-up read of a long-running task

async function clearProgress(id) {
  await db.update(vmMigrations).set({ progress: null, progress_detail: '' })
    .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running')));
}

// Returns a function that pulls the task log once and updates the row. Set
// `persistOffset` for the single task of a remote_migrate; adopt's per-disk
// moves are separate tasks whose line numbers each start over, so they keep
// their offset in the closure instead.
export async function recordMigrationProgress(id, values, step = null) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ steps: vmMigrations.steps }).from(vmMigrations)
      .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running'))).for('update');
    if (!row) return;
    const steps = Array.isArray(row.steps) ? row.steps : [];
    const active = step && steps.find((entry) => entry.key === step.key);
    if (active) { active.status = 'active'; active.note = step.note; }
    if (Object.keys(values).length === 0 && !active) return;
    await tx.update(vmMigrations).set({ ...values, ...(active ? { steps } : {}) })
      .where(and(eq(vmMigrations.id, id), eq(vmMigrations.status, 'running')));
  });
}

function progressReader(id, node, upid, { persistOffset = false, step = null, note = '' } = {}) {
  // Lazily resolved on first read so the factory itself stays synchronous — it
  // is handed to waitForTask as an onPoll callback, which expects a function.
  let offset: number | null = null;

  return async function readProgress() {
    if (!upid) return;
    if (offset === null) {
      if (persistOffset) {
        const [row] = await db.select({ log_offset: vmMigrations.log_offset })
          .from(vmMigrations).where(eq(vmMigrations.id, id)).limit(1);
        offset = Number(row?.log_offset) || 0;
      } else {
        offset = 0;
      }
    }
    const read = await readTaskProgress(
      (opts) => getTaskLog(node, upid, opts),
      { start: offset, batch: LOG_BATCH, maxBatches: LOG_MAX_BATCHES },
    );
    offset = read.offset;
    const latest = read.progress;
    await recordMigrationProgress(id, {
      ...(persistOffset ? { log_offset: offset } : {}),
      ...(latest ? { progress: latest.percent, progress_detail: latest.detail } : {}),
    }, latest && step ? { key: step, note: note ? `${note} · ${latest.detail}` : latest.detail } : null);
  };
}

// ─── Shared storage detection ────────────────────────────────────────────────

function buildSharedMap(srcDefs, tgtDefs) {
  const tgtByKey = new Map();
  for (const def of tgtDefs || []) {
    const key = sharedStorageKey(def);
    if (key) tgtByKey.set(key, def);
  }
  const map = new Map(); // source storage id → { targetId, content }
  for (const def of srcDefs || []) {
    const key = sharedStorageKey(def);
    if (!key) continue;
    const tgt = tgtByKey.get(key);
    if (tgt) map.set(def.storage, { targetId: tgt.storage, content: String(def.content || '') });
  }
  return map;
}

const storageTypeMap = (defs) => new Map((defs || []).map((d) => [d.storage, d.type]));

// The volumes a full copy actually streams to the target, tagged with their
// source storage's plugin type — that pair is what decides whether the target
// storage can import them at all (see utils/migrationPreflight.js). CD-ROM and
// cloud-init references carry no data and are excluded.
function dataVolumes(disks, srcDefs) {
  const types = storageTypeMap(srcDefs);
  return disks
    .filter((d) => d.action === 'copy' || d.action === 'remount')
    .map((d) => ({ key: d.key, volid: d.volid, storage: d.storage, storageType: types.get(d.storage) || null }));
}

// ─── Disk plan ───────────────────────────────────────────────────────────────

// qemu config → per-disk migration plan. LXC never plans (always full copy).
function buildDiskPlan(config, sharedMap) {
  const disks = [];
  for (const [key, value] of Object.entries(config)) {
    if (!DISK_KEY_RE.test(key) || typeof value !== 'string') continue;
    const volid = value.split(',')[0];
    const isCloudInit = volid.includes('cloudinit');
    const isCdrom = value.includes('media=cdrom') && !isCloudInit;
    if (volid === 'none') continue;
    const storage = volid.includes(':') ? volid.split(':')[0] : '';
    const shared = sharedMap.has(storage);
    disks.push({
      key,
      volid,
      storage,
      sizeGb: diskSizeGb(value),
      shared,
      action: isCloudInit ? 'recreate' : isCdrom ? 'detach' : shared ? 'remount' : 'copy',
      targetStorageId: shared ? sharedMap.get(storage).targetId : null,
    });
  }
  return disks;
}

async function resolveVm(requestedRef, vmid) {
  const requestedName = decodeNodeRef(requestedRef).nodeName || requestedRef;
  const vms = await getAllVMs();
  return vms.find((v) =>
    Number(v.vmid) === Number(vmid)
    && (v.nodeRef === requestedRef || (v.node === requestedName && decodeNodeRef(requestedRef).hostId === null))
  );
}

async function computePlan(vm, sourceHost, targetHost) {
  if (vm.type === 'lxc') {
    // Storage definitions are best effort on this path: they only feed the
    // target-storage compatibility check, which degrades to a warning when it
    // has nothing to go on rather than blocking a migration.
    let srcDefs = [];
    let tgtDefs = [];
    try {
      [srcDefs, tgtDefs] = await Promise.all([getStorageDefs(sourceHost), getStorageDefs(targetHost)]);
    } catch (err) {
      console.warn(`[migrate] could not read storage definitions for CT ${vm.vmid}: ${err.message}`);
    }
    let disks = [];
    try {
      const cfg = await getLXCConfig(vm.nodeRef, vm.vmid);
      disks = Object.entries(cfg)
        .filter(([k, v]) => (/^(?:rootfs|mp\d+)$/.test(k)) && typeof v === 'string')
        .map(([k, v]) => ({ key: k, volid: v.split(',')[0], storage: v.split(':')[0], sizeGb: diskSizeGb(v), shared: false, action: 'copy' }));
    } catch { /* config unreadable — plan without disks */ }
    return {
      mode: 'remote_migrate',
      disks,
      sharedMap: new Map(),
      targetStorageDefs: tgtDefs || [],
      sourceVolumes: dataVolumes(disks, srcDefs),
      warnings: ['Containers always do a full copy — shared-storage adoption is QEMU-only.'],
    };
  }

  const [srcDefs, tgtDefs] = await Promise.all([getStorageDefs(sourceHost), getStorageDefs(targetHost)]);
  const sharedMap = buildSharedMap(srcDefs, tgtDefs);
  const config = await getVMConfig(vm.nodeRef, vm.vmid);
  const disks = buildDiskPlan(config, sharedMap);
  const sharedDisks = disks.filter((d) => d.action === 'remount');
  const warnings = [];
  let mode = 'remote_migrate';
  let transferStorage = null;

  if (sharedDisks.length > 0) {
    mode = 'adopt';
    // Local boot disks travel via a shared storage the VM already uses
    transferStorage = sharedDisks[0].storage;
  }
  // Adopt builds the target config itself and empties every CD-ROM drive on the
  // way. remote_migrate cannot: Proxmox ships the source's own config and its
  // volume scan aborts phase 1 on an attached local ISO, so the drive has to be
  // emptied on the SOURCE before the migration starts — a user-visible change,
  // hence spelled out here rather than promised as a target-side detach.
  const cdrom = planCdromDetach(config, { sharedStorages: [...sharedMap.keys()] });
  if (cdrom.detach.length > 0) {
    const list = cdrom.detach.map((d) => `${d.key} (${d.volid})`).join(', ');
    warnings.push(mode === 'adopt'
      ? `CD-ROM ISO references are detached on the target (ISO files are not migrated): ${list}. Forcing a full copy instead ejects them on the source host first.`
      : `Proxmox refuses to migrate a guest with a local ISO attached, so ${list} ${cdrom.detach.length === 1 ? 'is' : 'are'} ejected from the VM on the source host before the migration starts. Re-attach the ISO afterwards if you still need it.`);
  }
  if (mode !== 'adopt' && cdrom.kept.length > 0) {
    warnings.push(`Left attached because the target host mounts the same storage: ${cdrom.kept.map((k) => `${k.key} (${k.volid})`).join(', ')}. If Proxmox still refuses with "local cdrom image", eject it manually and retry.`);
  }
  if (mode === 'adopt' && config.cipassword) {
    warnings.push('Cloud-init password cannot be carried over (Proxmox masks it) — set it again on the target if you used one.');
  }
  return {
    mode, disks, sharedMap, transferStorage, config, warnings,
    targetStorageDefs: tgtDefs || [],
    sourceVolumes: dataVolumes(disks, srcDefs),
  };
}

// ─── Adopt-mode background job ───────────────────────────────────────────────

// Config keys never copied to the target VM: node-/runtime-specific state,
// snapshot bookkeeping, and cipassword (the API only ever returns it masked).
const ADOPT_EXCLUDE_KEYS = new Set([
  'digest', 'parent', 'pending', 'snapshots', 'snaptime', 'vmstate', 'vmgenid',
  'meta', 'protection', 'lock', 'runningmachine', 'runningcpu', 'cipassword',
]);

function rewriteBridge(netValue, targetBridge) {
  return netValue.replace(/(^|,)bridge=[^,]*/, `$1bridge=${targetBridge}`);
}

// A VM's boot order can list devices that no longer exist — e.g. a disk was
// removed or moved to a different bus (sata0 → scsi0) but the boot list kept
// the stale key. A running source node tolerates the dangling entry (it just
// boots the next valid device), but applying the config on the target host
// validates the boot order strictly and aborts with "invalid bootorder:
// device 'X' does not exist". Drop boot entries whose device key is absent
// from the config. Returns the corrected `order=...` string, or null when
// nothing needs changing (or no valid device would be left to boot from).
function sanitizeBootOrder(config) {
  if (typeof config.boot !== 'string') return null;
  const m = config.boot.match(/^order=(.*)$/);
  if (!m) return null; // legacy (c/d/n) format — Proxmox handles it on its own
  const tokens = m[1].split(';').filter(Boolean);
  const kept = tokens.filter((dev) => Object.prototype.hasOwnProperty.call(config, dev));
  if (kept.length === 0 || kept.length === tokens.length) return null;
  return `order=${kept.join(';')}`;
}

// Remove the leftover source config over SSH after a successful adopt
// migration. Never touches volumes: the .conf is archived under /root/ on the
// node — the only way PVE can forget a VM while its disks live on (qm destroy
// would erase the shared volumes the migrated VM now uses). Every failure is
// non-fatal; the caller falls back to showing the manual one-liner.
async function forgetSourceConfig({ id, vmid, sourceNode }) {
  const { hostId, nodeName } = decodeNodeRef(sourceNode);
  const host = hostId != null ? await getHost(hostId) : null;
  if (!hostHasSsh(host)) {
    await setStep(id, 'cleanup', 'skipped', 'no SSH configured for the source host');
    return { ok: false, reason: 'Configure SSH on the source host (Admin → Proxmox hosts) to remove it automatically next time.' };
  }
  await setStep(id, 'cleanup', 'active');
  try {
    if (!isValidNodeName(nodeName)) throw new Error(`invalid source node name "${nodeName}"`);
    const status = await getVMStatus(sourceNode, vmid);
    if (status?.status !== 'stopped') throw new Error(`source VM is ${status?.status || 'unknown'}, expected stopped`);
    const confPath = `/etc/pve/nodes/${nodeName}/qemu-server/${Number(vmid)}.conf`;
    const backupPath = `/root/homelabrrr-migrated-${Number(vmid)}-${Date.now()}.conf`;
    const results = await runNodeCommands(host, [
      `test -f '${confPath}'`,
      `mv '${confPath}' '${backupPath}'`,
    ]);
    const failed = results.find((r) => r.code !== 0);
    if (failed) {
      throw new Error(results[0].code !== 0
        ? `${confPath} not found on the node`
        : (failed.output || `mv exited with code ${failed.code}`));
    }
    await setStep(id, 'cleanup', 'done', `archived at ${backupPath}`);
    return { ok: true, backupPath };
  } catch (err) {
    await setStep(id, 'cleanup', 'error', err.message);
    return { ok: false, reason: `Automatic removal failed: ${err.message}.` };
  }
}

async function runAdoptMigration(ctx) {
  const {
    id, vmid, sourceNode, targetNode, targetBridge, targetStorage,
    sharedMap, transferStorage, sourceHostName, targetHostName,
    diskStorages = {},
  } = ctx;
  try {
    // 1. Move local disks (incl. EFI/TPM) onto the shared transfer storage
    const plan = buildDiskPlan(await getVMConfig(sourceNode, vmid), sharedMap);
    const movedKeys = [];
    await setStep(id, 'move-local', 'active');
    for (const disk of plan.filter((d) => d.action === 'copy')) {
      const note = `${disk.key} → ${transferStorage}`;
      await setStep(id, 'move-local', 'active', note);
      const upid = await moveVmDisk(sourceNode, vmid, disk.key, { storage: transferStorage, delete: 1 });
      await waitForTask(sourceNode, upid, {
        onPoll: progressReader(id, sourceNode, upid, { step: 'move-local', note }),
      });
      await clearProgress(id);
      movedKeys.push(disk.key);
    }
    await setStep(id, 'move-local', movedKeys.length ? 'done' : 'skipped', movedKeys.length ? `${movedKeys.length} disk(s) moved` : 'all disks already on shared storage');

    // 2. Build the target config — every disk now lives on shared storage
    await setStep(id, 'create', 'active');
    const config = await getVMConfig(sourceNode, vmid);
    const targetCfg = {};
    for (const [key, value] of Object.entries(config)) {
      if (ADOPT_EXCLUDE_KEYS.has(key) || /^unused\d+$/.test(key)) continue;
      if (/^net\d+$/.test(key) && typeof value === 'string') {
        targetCfg[key] = rewriteBridge(value, targetBridge);
        continue;
      }
      if (DISK_KEY_RE.test(key) && typeof value === 'string') {
        const volid = value.split(',')[0];
        if (volid === 'none') { targetCfg[key] = value; continue; }
        if (volid.includes('cloudinit')) {
          targetCfg[key] = `${sharedMap.get(transferStorage)?.targetId || transferStorage}:cloudinit,media=cdrom`;
          continue;
        }
        if (value.includes('media=cdrom')) { targetCfg[key] = 'none,media=cdrom'; continue; }
        const storage = volid.split(':')[0];
        const mapping = sharedMap.get(storage);
        if (!mapping) throw new Error(`Disk ${key} is still on non-shared storage "${storage}" after the move step`);
        // Same volume, addressed through the target host's storage id
        targetCfg[key] = mapping.targetId === storage ? value : `${mapping.targetId}:${value.slice(storage.length + 1)}`;
      } else {
        targetCfg[key] = value;
      }
    }
    // Drop boot-order entries for devices that don't exist — the target host
    // validates the boot order on create and would otherwise abort.
    const fixedBoot = sanitizeBootOrder(targetCfg);
    if (fixedBoot) {
      await setStep(id, 'create', 'active', `fixed boot order (was "${targetCfg.boot}")`);
      targetCfg.boot = fixedBoot;
    }
    const createUpid = await createVM(targetNode, vmid, targetCfg);
    if (createUpid) await waitForTask(targetNode, createUpid);
    await setStep(id, 'create', 'done');

    // 3. Verify every adopted volume is actually visible on the target
    await setStep(id, 'verify', 'active');
    const toVerify = Object.entries(targetCfg)
      .filter(([k, v]) => DISK_KEY_RE.test(k) && typeof v === 'string' && !v.startsWith('none') && !v.includes('cloudinit'))
      .map(([, v]) => v.split(',')[0]);
    const contentCache = new Map();
    for (const volid of toVerify) {
      const storage = volid.split(':')[0];
      if (!contentCache.has(storage)) {
        contentCache.set(storage, await getStorageContent(targetNode, storage, 'images'));
      }
      if (!contentCache.get(storage).some((c) => c.volid === volid)) {
        throw new Error(`Volume ${volid} is not visible on the target host — is the shared storage mounted there?`);
      }
    }
    await setStep(id, 'verify', 'done');

    // 4. Optionally land the previously-local disks on target-local storage.
    //    Each disk follows its own pick (falling back to the single target
    //    storage); one that is already sitting where it was asked to go — i.e.
    //    on the shared storage it was adopted onto — has nothing to move.
    const adoptedStorageId = sharedMap.get(transferStorage)?.targetId || transferStorage;
    const moves = movedKeys
      // `??`, not `||`: an empty entry is the explicit "leave this one on the
      // shared storage" answer and must not fall through to targetStorage.
      .map((key) => ({ key, storage: diskStorages[key] ?? targetStorage ?? '' }))
      .filter((m) => m.storage && m.storage !== adoptedStorageId);
    if (moves.length > 0) {
      await setStep(id, 'move-back', 'active');
      for (const move of moves) {
        const note = `${move.key} → ${move.storage}`;
        await setStep(id, 'move-back', 'active', note);
        const upid = await moveVmDisk(targetNode, vmid, move.key, { storage: move.storage, delete: 1 });
        await waitForTask(targetNode, upid, {
          onPoll: progressReader(id, targetNode, upid, { step: 'move-back', note }),
        });
        await clearProgress(id);
      }
      await setStep(id, 'move-back', 'done', moves.map((m) => `${m.key} → ${m.storage}`).join(', '));
    } else {
      await setStep(id, 'move-back', 'skipped');
    }

    // 5. Protect the leftover source config so nothing can destroy the shared
    // volumes through it (PVE refuses destroy while protection is set)
    await setStep(id, 'protect', 'active');
    let protectWarning = '';
    try {
      const marker = `[Migrated to ${targetHostName} by Homelabrrr — this config is kept only because its disks moved with the VM. Remove it on the source host shell with: rm /etc/pve/qemu-server/${vmid}.conf]`;
      await updateVMConfig(sourceNode, vmid, {
        protection: 1,
        description: `${marker}\n\n${config.description || ''}`.trim(),
      });
      await setStep(id, 'protect', 'done');
    } catch (err) {
      protectWarning = ` (could not set the protection flag on the source: ${err.message})`;
      await setStep(id, 'protect', 'error', err.message);
    }

    // 6. If the source host has SSH configured, remove the leftover config for
    // real. The API cannot do this (qm destroy erases the referenced disks —
    // which the migrated VM now uses), but moving the .conf out of /etc/pve
    // makes the node forget the VM without touching a single volume. The file
    // is archived under /root/ rather than deleted, so it stays recoverable.
    const removed = await forgetSourceConfig(ctx);
    if (removed.ok) {
      await finalizeMigration(id, true,
        `Source config removed from ${sourceHostName} automatically (archived at ${removed.backupPath})${protectWarning}`,
        { keptSource: false });
      return;
    }

    await finalizeMigration(id, true,
      `Source VM config kept on ${sourceHostName} — its disks moved with the VM. ${removed.reason} Remove the leftover with: rm /etc/pve/qemu-server/${vmid}.conf${protectWarning}`,
      { keptSource: true });
  } catch (err) {
    console.error(`[migrate] adopt migration ${id} failed:`, err.message);
    await finalizeMigration(id, false, err.message || 'Migration failed');
  }
}

// ─── Post-copy disk relocation ───────────────────────────────────────────────

// PVE's `target-storage` maps a source STORAGE to a target storage, so two
// disks that share a source storage always land in the same pool no matter what
// the admin picked for each. The odd ones out are moved on the target once the
// copy has finished — see utils/diskTargets.js for which disks those are.
//
// Held in memory only, deliberately: an orchestration interrupted by a restart
// is moved to 'needs_review' at startup (db.js) for an operator to reconcile,
// rather than resumed against a cluster whose state nobody has re-checked.
const pendingRelocations = new Map(); // migration id → [{ key, storage }]
const relocationsInFlight = new Set();

async function relocateDisks(id, moves) {
  const [row] = await db.select().from(vmMigrations).where(eq(vmMigrations.id, id)).limit(1);
  if (!row) return;
  const done = [];
  try {
    await setStep(id, 'relocate', 'active');
    for (const move of moves) {
      const note = `${move.key} → ${move.storage}`;
      await setStep(id, 'relocate', 'active', note);
      const upid = await moveVmDisk(row.target_node, row.vmid, move.key, { storage: move.storage, delete: 1 });
      await waitForTask(row.target_node, upid, {
        onPoll: progressReader(id, row.target_node, upid, { step: 'relocate', note }),
      });
      await clearProgress(id);
      done.push(note);
    }
    await setStep(id, 'relocate', 'done', done.join(', '));
    await finalizeMigration(id, true);
  } catch (err) {
    // The guest itself is migrated and running on the target — only the
    // follow-up move failed. Calling that "migration failed" would be wrong, so
    // it finishes successfully with the leftover spelled out.
    const left = moves.slice(done.length).map((m) => `${m.key} → ${m.storage}`).join(', ');
    await setStep(id, 'relocate', 'error', err.message);
    await finalizeMigration(id, true,
      `Migrated, but the follow-up disk move on the target failed (${left}): ${err.message}. `
      + 'The VM is running on the target host — move those disks from Proxmox.');
  }
}

// Single funnel for "the copy task has finished": both the in-process poller and
// the lazy status check reach it, and only one of them may act on a migration.
async function completeRemoteMigrate(id, ok, detail = '') {
  const moves = pendingRelocations.get(id) || [];
  if (!ok || moves.length === 0) {
    pendingRelocations.delete(id);
    await finalizeMigration(id, ok, detail);
    return;
  }
  if (relocationsInFlight.has(id)) return; // already moving; the row stays 'running'
  relocationsInFlight.add(id);
  // Deliberately not awaited: the follow-up disk moves can take a long time and
  // the row stays 'running' while they do — callers gate on relocationsInFlight.
  relocateDisks(id, moves)
    .catch(async (err) => {
      console.error(`[migrate] disk relocation for migration ${id} crashed:`, err.message);
      await finalizeMigration(id, true, `Migrated, but the follow-up disk move on the target crashed: ${err.message}`);
    })
    .finally(() => {
      relocationsInFlight.delete(id);
      pendingRelocations.delete(id);
    });
}

// ─── remote_migrate background polling ───────────────────────────────────────

// Migrations with a live in-process poller. Status requests skip their own task
// log read for these — the poller already keeps the row's progress current.
const polledInProcess = new Set();

// Long-running: cross-host disk copies can take hours. Interval 5s, capped at
// ~6h; after that the lazy status check still finalizes whenever it sees the
// task finished.
async function pollMigration(id, sourceNode, upid, { maxAttempts = 4320 } = {}) {
  const readProgress = progressReader(id, sourceNode, upid, { persistOffset: true, step: 'transfer' });
  polledInProcess.add(id);
  try {
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const [row] = await db.select({ status: vmMigrations.status }).from(vmMigrations).where(eq(vmMigrations.id, id)).limit(1);
      if (!row || row.status !== 'running') return;
      try {
        const task = await getTaskStatus(sourceNode, upid);
        if (task.status === 'stopped') {
          await completeRemoteMigrate(id, task.exitstatus === 'OK', task.exitstatus === 'OK' ? '' : task.exitstatus || 'Migration task failed');
          // Disks still to be moved on the target keep the row 'running'; the
          // next tick sees the finished task again and hits the in-flight guard.
          if (!relocationsInFlight.has(id)) return;
        } else {
          await readProgress();
        }
      } catch { /* source unreachable — keep polling */ }
    }
  } finally {
    polledInProcess.delete(id);
  }
  // A relocation still running owns the outcome — the copy itself did finish.
  if (relocationsInFlight.has(id)) return;
  await completeRemoteMigrate(id, false, 'Timed out while waiting for the migration task — check the task log in Proxmox');
}

// Re-check still-'running' remote_migrate rows against the source task.
// Survives backend restarts (the PVE task keeps running server-side while our
// poller is gone). Adopt rows are driven in-process and are marked interrupted
// at startup instead (see db.js).
async function refreshRunningMigrations(rows) {
  for (const row of rows) {
    if (row.status !== 'running' || !row.upid || row.mode === 'adopt') continue;
    try {
      const task = await getTaskStatus(row.source_node, row.upid);
      if (task.status === 'stopped') {
        // Kicks off any post-copy disk move in the background and leaves the
        // row 'running' — this is a request path, it must not wait for it.
        await completeRemoteMigrate(row.id, task.exitstatus === 'OK', task.exitstatus === 'OK' ? '' : task.exitstatus || 'Migration task failed');
        const [fresh] = await db.select().from(vmMigrations).where(eq(vmMigrations.id, row.id)).limit(1);
        if (fresh) Object.assign(row, fresh);
        continue;
      }
      // Nothing polls in-process after a restart — re-derive the bar from the
      // task log so a reopened modal picks it back up mid-transfer.
      if (!polledInProcess.has(row.id)) {
        await progressReader(row.id, row.source_node, row.upid, { persistOffset: true, step: 'transfer' })();
        const [fresh] = await db.select().from(vmMigrations).where(eq(vmMigrations.id, row.id)).limit(1);
        if (fresh) Object.assign(row, fresh);
      }
    } catch { /* source unreachable — leave as running */ }
  }
}

function serializeMigration(row, hostNames) {
  const src = decodeNodeRef(row.source_node);
  const tgt = decodeNodeRef(row.target_node);
  // steps is a jsonb column now — already an array (or null), no JSON.parse.
  const steps = Array.isArray(row.steps) ? row.steps : [];
  const { log_offset, ...rest } = row; // internal bookkeeping, not for the UI
  return {
    ...rest,
    steps,
    // null whenever the task log carries no percentage yet (LXC rsync, early
    // phase) — the UI falls back to the plain running indicator.
    progress: Number.isFinite(row.progress) ? row.progress : null,
    progress_detail: row.progress_detail || '',
    sourceNodeName: src.nodeName || row.source_node,
    targetNodeName: tgt.nodeName || row.target_node,
    sourceHostName: (src.hostId && hostNames.get(src.hostId)) || '',
    targetHostName: (tgt.hostId && hostNames.get(tgt.hostId)) || '',
  };
}

async function hostNameMap() {
  const hosts = await getHosts();
  return new Map(hosts.map((h) => [h.id, h.name]));
}

// ─── Status ──────────────────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  const rows = await db.select().from(vmMigrations).orderBy(desc(vmMigrations.id)).limit(20);
  await refreshRunningMigrations(rows);
  const hostNames = await hostNameMap();
  res.json(rows.map((row) => serializeMigration(row, hostNames)));
});

// ─── Migration plan (dry inspection for the modal) ───────────────────────────

router.get('/plan/:node/:vmid', async (req, res) => {
  try {
    const target = decodeNodeRef(req.query.target);
    if (!target.hostId || !target.nodeName || !isValidNodeName(target.nodeName)) {
      return res.status(400).json({ error: 'target must be a host-qualified node reference' });
    }
    const targetHost = await getHost(target.hostId);
    if (!targetHost) return res.status(404).json({ error: 'Target Proxmox host not found' });

    const vm = await resolveVm(req.params.node, req.params.vmid);
    if (!vm) return res.status(404).json({ error: 'VM not found on the requested node' });
    const sourceHost = await getHost(vm.hostId);
    if (!sourceHost) return res.status(404).json({ error: 'Source Proxmox host not found' });
    if (vm.hostId === target.hostId) {
      return res.status(400).json({ error: 'Target host must be different from the source host' });
    }

    const plan = await computePlan(vm, sourceHost, targetHost);
    const guestType = vm.type === 'lxc' ? 'lxc' : 'qemu';
    res.json({
      vmtype: guestType,
      running: vm.status === 'running',
      mode: plan.mode,
      requiresStop: plan.mode === 'adopt',
      transferStorage: plan.transferStorage || null,
      disks: plan.disks.map(({ key, volid, storage, sizeGb, shared, action, targetStorageId }) =>
        ({ key, volid, storage, sizeGb, shared, action, targetStorageId })),
      sharedStorages: [...plan.sharedMap.entries()].map(([sourceId, m]) => ({ sourceId, targetId: m.targetId })),
      // Per-candidate verdict so the modal can refuse a target storage that
      // cannot import this guest's volumes *before* anything is stopped. Only
      // meaningful for a full copy — adopt moves disks host-locally.
      storageCompatibility: (plan.targetStorageDefs || [])
        .filter((d) => d && d.storage && !d.disable)
        .map((d) => ({
          storage: d.storage,
          ...checkStorageCompatibility({ sourceVolumes: plan.sourceVolumes, targetStorageDef: d, guestType }),
        })),
      warnings: plan.warnings,
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

router.get('/:id', async (req, res) => {
  const [row] = await db.select().from(vmMigrations).where(eq(vmMigrations.id, Number(req.params.id))).limit(1);
  if (!row) return res.status(404).json({ error: 'Migration not found' });
  await refreshRunningMigrations([row]);
  res.json(serializeMigration(row, await hostNameMap()));
});

// Retroactive leftover removal: a finished adopt migration whose source config
// was kept (no SSH configured at the time, or the cleanup failed) can be
// cleaned up later, once the source host has SSH set up.
router.post('/:id/cleanup-source', async (req, res) => {
  const [row] = await db.select().from(vmMigrations).where(eq(vmMigrations.id, Number(req.params.id))).limit(1);
  if (!row) return res.status(404).json({ error: 'Migration not found' });
  if (row.status !== 'ok' || row.mode !== 'adopt' || !row.kept_source) {
    return res.status(400).json({ error: 'This migration has no leftover source config to remove' });
  }
  const { hostId } = decodeNodeRef(row.source_node);
  const host = hostId != null ? await getHost(hostId) : null;
  if (!hostHasSsh(host)) {
    return res.status(400).json({ error: 'Configure SSH for the source host first (Admin → Proxmox hosts)' });
  }
  try {
    const removed = await forgetSourceConfig({ id: row.id, vmid: row.vmid, sourceNode: row.source_node });
    if (!removed.ok) return res.status(500).json({ error: sanitizeError(removed.reason) });
    await db.update(vmMigrations)
      .set({ kept_source: false, status_detail: `Source config removed (archived at ${removed.backupPath})` })
      .where(eq(vmMigrations.id, row.id));
    await logAudit(req, 'vm_migrate_cleanup_source', `${row.source_node}/${row.vmid}`, `archived at ${removed.backupPath}`);
    res.json({ ok: true, backupPath: removed.backupPath });
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

// ─── Start a migration ───────────────────────────────────────────────────────

router.post('/:node/:vmid', async (req, res) => {
  const vmid = Number.parseInt(req.params.vmid, 10);
  if (!Number.isInteger(vmid) || vmid < 100) {
    return res.status(400).json({ error: 'Invalid VMID' });
  }

  const {
    targetNode, targetStorage, targetBridge, diskStorages,
    online = false, deleteSource = true, fullCopy = false,
  } = req.body;
  if (!targetNode || !targetBridge) {
    return res.status(400).json({ error: 'targetNode and targetBridge are required' });
  }
  // These land in PVE parameters (`target-storage` / `target-bridge` are
  // mapping lists, so a stray comma would smuggle extra mappings in). The
  // storage-pair list this route builds for a per-disk migration is assembled
  // from ids validated here and in normalizeDiskStorages — never from raw input.
  if (targetStorage && !IDENT_RE.test(String(targetStorage))) {
    return res.status(400).json({ error: 'Invalid target storage' });
  }
  // Per-disk overrides: { scsi0: 'ssdpool', scsi1: 'hddpool' }. Anything absent
  // falls back to targetStorage.
  let perDiskStorage;
  try {
    perDiskStorage = normalizeDiskStorages(diskStorages);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  if (!IDENT_RE.test(String(targetBridge))) {
    return res.status(400).json({ error: 'Invalid target bridge' });
  }

  const target = decodeNodeRef(targetNode);
  if (!target.hostId || !target.nodeName || !isValidNodeName(target.nodeName)) {
    return res.status(400).json({ error: 'Target node must be a host-qualified node reference' });
  }
  const targetHost = await getHost(target.hostId);
  if (!targetHost) return res.status(404).json({ error: 'Target Proxmox host not found' });

  try {
    const vm = await resolveVm(req.params.node, vmid);
    if (!vm) return res.status(404).json({ error: 'VM not found on the requested node' });
    if (vm.hostId === target.hostId) {
      return res.status(400).json({ error: 'Target host must be different from the source host' });
    }
    const sourceHost = await getHost(vm.hostId);
    if (!sourceHost) return res.status(404).json({ error: 'Source Proxmox host not found' });

    const [active] = await db.select({ id: vmMigrations.id }).from(vmMigrations)
      .where(and(eq(vmMigrations.vmid, vmid), eq(vmMigrations.status, 'running'))).limit(1);
    if (active) return res.status(409).json({ error: 'A migration for this VM is already running' });

    const running = vm.status === 'running';
    const vmtype = vm.type === 'lxc' ? 'lxc' : 'qemu';
    const plan = await computePlan(vm, sourceHost, targetHost);
    const mode = fullCopy ? 'remote_migrate' : plan.mode;
    const sourceRef = vm.nodeRef || req.params.node;

    // Where each disk ends up. Both modes honour a per-disk pick, but they
    // deliver it differently: adopt moves every disk itself and can simply obey,
    // while a full copy has to express the choice through PVE's storage-pair
    // list and move whatever that list cannot say afterwards.
    let adoptDiskStorages = {};
    let migrateStorage = targetStorage;
    let relocate = [];

    if (mode === 'adopt') {
      if (running) {
        return res.status(400).json({ error: 'Shared-storage migration is offline only — stop the VM first' });
      }
      const snapshots = (await getSnapshots(sourceRef, vmid, 'qemu').catch(() => []))
        .filter((s) => s.name !== 'current');
      if (snapshots.length > 0) {
        return res.status(400).json({ error: 'This VM has snapshots — remove them before a shared-storage migration' });
      }
      // Only the previously-local disks land on target-local storage; the
      // adopted ones never move, so they cost the target nothing.
      const localDisks = plan.disks.filter((d) => d.action === 'copy');
      const diskTargets = resolveDiskTargets(localDisks, {
        defaultStorage: targetStorage || '',
        diskStorages: perDiskStorage,
      });
      // Resolved for every local disk, including the ones deliberately left on
      // shared storage (empty target) — the job must not fall back to the
      // single target storage for those.
      const resolvedByKey = new Map(diskTargets.map((t) => [t.key, t.target]));
      adoptDiskStorages = Object.fromEntries(localDisks.map((d) => [d.key, resolvedByKey.get(d.key) || '']));
      for (const [storage, diskGb] of sizeByTargetStorage(diskTargets)) {
        await assertNodeCapacity(targetNode, {
          memoryMb: 0, // offline — memory is only needed at next start
          diskGb,
          storage,
        });
      }
    } else {
      if (vmtype === 'qemu' && running && !online) {
        return res.status(400).json({ error: 'VM is running — enable live migration or stop it first' });
      }
      if (!targetStorage) {
        return res.status(400).json({ error: 'targetStorage is required for a full-copy migration' });
      }
      const diskTargets = resolveDiskTargets(
        plan.disks.filter((d) => d.action === 'copy' || d.action === 'remount'),
        { defaultStorage: targetStorage, diskStorages: perDiskStorage },
      );
      const mapping = planStorageMapping(diskTargets, {
        defaultStorage: targetStorage,
        sourceStorages: (plan.sourceVolumes || []).map((v) => v.storage),
      });
      // A container's volumes cannot be re-homed after the copy: `pct
      // move-volume` needs the container stopped, and a running rootfs cannot
      // move at all. A split the pair list can't express has to be refused here
      // rather than half-applied.
      if (vmtype === 'lxc' && mapping.relocate.length > 0) {
        return res.status(400).json({
          code: 'unsplittable_storage',
          error: `Container volumes that share a source storage must go to the same target storage — ${mapping.relocate.map((m) => m.key).join(', ')} would need a second move, which Proxmox cannot do for a container. Send them to the same storage.`,
        });
      }
      migrateStorage = mapping.targetStorage;
      relocate = mapping.relocate;

      // Pre-flight: a target storage that cannot import the source volume's
      // stream format fails deep inside the transfer — by then Proxmox has
      // already stopped the guest, so the shutdown happens for nothing. This is
      // knowable from the storage definitions, so refuse up front. Only a
      // provable incompatibility blocks; anything undeterminable is a warning.
      // Every storage the disks are spread across is checked against the
      // volumes actually going there, not just the default one.
      const targetByKey = new Map(diskTargets.map((t) => [t.key, t.target]));
      const storageDefs = plan.targetStorageDefs || [];
      for (const storage of new Set([targetStorage, ...diskTargets.map((t) => t.target)])) {
        const compat = checkStorageCompatibility({
          sourceVolumes: (plan.sourceVolumes || []).filter((v) => (targetByKey.get(v.key) || targetStorage) === storage),
          targetStorageDef: storageDefs.find((d) => d.storage === storage) || null,
          guestType: vmtype,
        });
        if (!compat.ok) {
          return res.status(400).json({ code: 'incompatible_target_storage', error: compat.reason });
        }
        if (compat.severity === 'warn') {
          console.warn(`[migrate] ${vmtype} ${vmid} → ${storage}: ${compat.reason}`);
        }
      }

      // Pre-flight: skip silently if the target can't be queried (same policy
      // as provisioning), but refuse when it clearly doesn't fit. Each pool is
      // asked for what actually lands on it; the node's memory is one budget,
      // so it is only counted against the first.
      const perStorageGb = sizeByTargetStorage(diskTargets);
      if (perStorageGb.size === 0) perStorageGb.set(targetStorage, vm.maxdisk ? vm.maxdisk / GB : 0);
      let memoryMb = vm.maxmem ? Math.round(vm.maxmem / (1024 * 1024)) : 0;
      for (const [storage, diskGb] of perStorageGb) {
        await assertNodeCapacity(targetNode, { memoryMb, diskGb, storage });
        memoryMb = 0;
      }
    }

    const claimMigration = () => db.transaction(async (tx) => {
      await lockVmMigration(tx, vmid);
      if (await vmMigrationPending(tx, vmid)) throw httpError(409, 'A migration for this VM is already running or awaiting review');
      const [inserted] = await tx.insert(vmMigrations).values({
        user_id: req.session.userId, vmid, name: vm.name || '', vmtype,
        source_node: sourceRef, target_node: targetNode,
        target_storage: migrateStorage || '', target_bridge: targetBridge,
        online: mode === 'remote_migrate' && vmtype === 'qemu' && running && !!online,
        delete_source: mode === 'adopt' ? false : !!deleteSource, status: 'running', mode,
        request_id: req.requestId || '',
      }).returning({ id: vmMigrations.id });
      return inserted;
    });
    let upid = '';
    let bootFix = '';
    let ejected = [];
    let inserted;
    if (mode === 'remote_migrate') {
      inserted = await claimMigration();
      let submitted = false;
      try {
      // Proxmox ships the ACTIVE (on-disk) source config for a cross-host
      // migration, so a stale boot-order entry (device removed/rebused but
      // still listed) makes the target reject the config. Validate against the
      // active config — NOT the default endpoint, which merges pending changes
      // and would hide a fix that has only been staged. Only qemu has an
      // `order=` boot list; LXC has none.
      if (vmtype === 'qemu') {
        const activeCfg = await getVMConfigCurrent(sourceRef, vmid);
        const fixedBoot = sanitizeBootOrder(activeCfg);
        if (fixedBoot) {
          // A boot-order change on a RUNNING VM is deferred to pending by
          // Proxmox — it never reaches the active config the migration ships,
          // so the migration would still fail. Refuse early with guidance
          // instead of letting Proxmox abort three seconds in.
          if (running) {
            await recordMigrationStartFailure(inserted.id, false);
            return res.status(409).json({
              code: 'stale_boot_order',
              boot: activeCfg.boot,
              fixedBoot,
              error: `VM ${vmid} has a stale boot-order entry (${activeCfg.boot}) naming a device that no longer exists, which the target host rejects. It can't be corrected while the VM is running — Proxmox defers boot-order changes until the next start. Reboot the VM once to apply the fix, then migrate live; or stop it and migrate offline.`,
            });
          }
          // Stopped: the change lands in the active config immediately.
          await updateVMConfig(sourceRef, vmid, { boot: fixedBoot });
          bootFix = ` (corrected stale boot order "${activeCfg.boot}" → "${fixedBoot}")`;
          console.log(`[migrate] VM ${vmid}: ${bootFix.trim()}`);
        }

        // Proxmox scans every referenced volume before phase 1 and aborts the
        // whole migration on an attached local ISO ("can't migrate local disk
        // ...: local cdrom image"). remote_migrate has no way to rewrite the
        // drive list for the target — the source ships its own config — so the
        // drives are emptied here, on the source, and reported back.
        const sharedStorages = [...plan.sharedMap.keys()];
        const cdrom = planCdromDetach(activeCfg, { sharedStorages });
        if (cdrom.keys.length > 0) {
          const patch = {};
          for (const entry of cdrom.detach) patch[entry.key] = 'none,media=cdrom';
          await updateVMConfig(sourceRef, vmid, patch);
          // Verify it landed in the ACTIVE config: anything Proxmox deferred to
          // pending would still be shipped with the ISO attached, and the
          // migration would abort exactly as before.
          const afterCfg = await getVMConfigCurrent(sourceRef, vmid);
          const stillAttached = planCdromDetach(afterCfg, { sharedStorages });
          if (stillAttached.keys.length > 0) {
            await recordMigrationStartFailure(inserted.id, false);
            return res.status(409).json({
              code: 'cdrom_eject_pending',
              error: `Could not eject the CD-ROM ISO from ${stillAttached.keys.join(', ')} — Proxmox deferred the change instead of applying it. Eject the ISO in Proxmox (or stop the VM) and start the migration again; a guest with a local ISO attached cannot be migrated.`,
            });
          }
          ejected = cdrom.detach;
          console.log(`[migrate] VM ${vmid}: ejected local CD-ROM ${ejected.map((e) => `${e.key}=${e.volid}`).join(', ')}`);
        }
      }
        upid = await remoteMigrateVm(sourceRef, vmid, vmtype, targetHost, {
          // A bare storage id when everything lands in one pool, otherwise the
          // `src:tgt,…` pair list that spreads the disks.
          targetStorage: migrateStorage,
          targetBridge,
          online: vmtype === 'qemu' && running && !!online,
          restart: vmtype === 'lxc' && running,
          deleteSource: !!deleteSource,
          onSubmit: () => { submitted = true; },
        });
      } catch (err) {
        const uncertain = submitted && ![400, 401, 403, 404, 405, 409, 422].includes(err.upstreamStatus);
        if (!uncertain && ejected.length > 0) {
          try {
            await updateVMConfig(sourceRef, vmid, Object.fromEntries(ejected.map((e) => [e.key, e.value])));
            ejected = [];
          } catch (restoreErr) {
            console.warn(`[migrate] VM ${vmid}: could not re-attach ejected CD-ROM ISOs: ${restoreErr.message}`);
          }
        }
        if (inserted) await recordMigrationStartFailure(inserted.id, uncertain);
        throw err;
      }
    } else {
      inserted = await claimMigration();
      try {
        if ((await getVMStatus(sourceRef, vmid))?.status !== 'stopped') {
          throw httpError(409, 'VM is no longer stopped; stop it before retrying shared-storage migration');
        }
      } catch (err) {
        await finalizeMigration(inserted.id, false, 'Source stopped-state revalidation failed before migration');
        throw err;
      }
    }
    const migrationId = inserted.id;
    try {
      await db.update(vmMigrations).set({ upid: upid || '' }).where(eq(vmMigrations.id, migrationId));
    } catch (err) {
      await db.update(vmMigrations).set({ status: 'needs_review', status_detail: 'Migration started but its task identifier could not be saved; review upstream state' })
        .where(and(eq(vmMigrations.id, migrationId), eq(vmMigrations.status, 'running')));
      throw err;
    }

    if (mode === 'adopt') {
      await seedSteps(migrationId, [
        { key: 'move-local', label: 'Moving local disks to shared storage' },
        { key: 'create', label: 'Creating VM on target (adopting shared disks)' },
        { key: 'verify', label: 'Verifying volumes on target' },
        { key: 'move-back', label: 'Moving boot disks to target storage' },
        { key: 'protect', label: 'Protecting leftover source config' },
        { key: 'cleanup', label: 'Removing leftover source config' },
      ]);
      runAdoptMigration({
        id: migrationId, vmid,
        sourceNode: sourceRef, targetNode, targetBridge,
        targetStorage: targetStorage || '',
        sharedMap: plan.sharedMap, transferStorage: plan.transferStorage,
        diskStorages: adoptDiskStorages,
        sourceHostName: sourceHost.name, targetHostName: targetHost.name,
      }).catch(async (err) => {
        console.error(`[migrate] adopt job crashed for VM ${vmid}:`, err.message);
        await finalizeMigration(migrationId, false, err.message || 'Migration failed');
      });
    } else {
      // The API call already returned a UPID, so the source-side preparation is
      // behind us — seeding gives the transfer a step to hang its progress bar
      // on instead of leaving this path a blank panel.
      await seedSteps(migrationId, [
        {
          key: 'prepare',
          label: 'Preparing migration on the source host',
          status: 'done',
          // The ejection is permanent and not something the user asked for
          // explicitly, so it stays visible for the life of the migration row.
          note: ejected.length > 0 ? `ejected CD-ROM ${ejected.map((e) => `${e.key} (${e.volid})`).join(', ')}` : '',
        },
        { key: 'transfer', label: `Transferring ${vmtype === 'lxc' ? 'the container' : 'disks'} to ${targetHost.name}`, status: 'active' },
        // Only present when the copy could not put every disk where it was
        // asked to — disks sharing a source storage travel together.
        ...(relocate.length > 0
          ? [{ key: 'relocate', label: `Moving ${relocate.map((m) => m.key).join(', ')} to the requested storage` }]
          : []),
        { key: 'finalize', label: 'Finalizing on the target host' },
      ]);
      if (relocate.length > 0) pendingRelocations.set(migrationId, relocate);
      pollMigration(migrationId, sourceRef, upid)
        .catch((err) => console.error(`[migrate] polling failed for VM ${vmid}:`, err.message));
    }

    const cdromNote = ejected.length > 0 ? ` (ejected CD-ROM ${ejected.map((e) => `${e.key}=${e.volid}`).join(', ')})` : '';
    const perDiskNote = Object.keys(perDiskStorage).length > 0
      ? ` disks=${Object.entries(perDiskStorage).map(([k, s]) => `${k}→${s}`).join(',')}`
      : '';
    await logAudit(req, 'vm_remote_migrate', `${vm.node}/${vmid}`,
      `mode=${mode} → ${targetHost.name}/${target.nodeName}${migrateStorage ? ` storage=${migrateStorage}` : ''}${perDiskNote} bridge=${targetBridge}${online ? ' online' : ''}${mode === 'adopt' || !deleteSource ? ' keep-source' : ''}${bootFix}${cdromNote}`);
    res.json({
      id: migrationId, vmid, upid, mode, status: 'running',
      bootFix: bootFix.trim() || undefined,
      cdromDetached: ejected.length > 0 ? ejected.map((e) => ({ key: e.key, volid: e.volid })) : undefined,
    });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
