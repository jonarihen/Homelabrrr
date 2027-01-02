import { and, eq, inArray, sql } from 'drizzle-orm';
import { nodeLookupCandidates } from './nodeRef.ts';
import { db, type DbOrTx } from '../db/client.ts';
import { users, roles, vmAssignments, provisionedVms } from '../db/schema/index.ts';
import { provisionAllocation } from './provisionIntent.ts';
import { getAllVMs } from '../proxmox.ts';
import { httpError } from './httpError.ts';

const GB = 1024 ** 3;

// `needs` is what the limits would have to be, so that the page can offer to ask for it.
const quotaError = (message: string, needs: Record<string, number>) => Object.assign(httpError(403, message), { needs });

export interface ResourceUsage {
  cores: number;
  memoryGb: number;
  diskGb: number;
  vmCount: number;
}

export interface UserQuota {
  isAdmin: boolean;
  maxCores: number | null;
  maxMemoryGb: number | null;
  maxStorageGb: number | null;
}

/**
 * Allocated resources of every VM assigned to the user, summed from the
 * cluster resource list (maxcpu / maxmem / maxdisk). VMIDs are globally
 * unique across connected clusters, so matching by vmid is safe. Note:
 * maxdisk covers the boot disk for qemu guests — an approximation that
 * mirrors what the PVE UI itself reports. Hosts that can't be reached are
 * skipped by getAllVMs (their VMs simply don't count until they're back).
 */
export async function getUserResourceUsage(
  userId: number, database: DbOrTx = db, liveVms?: any[],
  diskFloor?: { vmid: number; diskGb: number },
): Promise<ResourceUsage> {
  const usage: ResourceUsage = { cores: 0, memoryGb: 0, diskGb: 0, vmCount: 0 };
  for (const resource of (await usageByVm(userId, database, liveVms, diskFloor)).values()) {
    usage.cores += resource.cores;
    usage.memoryGb += resource.memoryGb;
    usage.diskGb += resource.diskGb;
    usage.vmCount += resource.vmCount;
  }
  return usage;
}

/** The same total broken down by VM id, so an edit can be measured against what is counted. */
export async function usageByVm(
  userId: number, database: DbOrTx = db, liveVms?: any[],
  diskFloor?: { vmid: number; diskGb: number },
): Promise<Map<number, ResourceUsage>> {
  const assignments = await database.select({ vmid: vmAssignments.vmid, resource_allocation: vmAssignments.resource_allocation })
    .from(vmAssignments).where(eq(vmAssignments.user_id, userId));
  const jobs = await database.select({ id: provisionedVms.id, vmid: provisionedVms.vmid, steps: provisionedVms.steps, status: provisionedVms.status })
    .from(provisionedVms).where(inArray(provisionedVms.status, ['submitting', 'creating', 'cloning', 'configuring', 'needs_review', 'timeout', 'ready', 'warning']));
  const vmids = new Set(assignments.map(a => Number(a.vmid)));
  const allocated = new Map<number, ResourceUsage>();
  const vms = vmids.size > 0 ? (liveVms ?? await getAllVMs()) : [];
  for (const vm of vms) {
    if (!vmids.has(Number(vm.vmid))) continue;
    allocated.set(Number(vm.vmid), {
      cores: vm.maxcpu || 0, memoryGb: (vm.maxmem || 0) / GB,
      diskGb: (vm.maxdisk || 0) / GB, vmCount: 1,
    });
  }
  for (const assignment of assignments) {
    const floor = assignment.resource_allocation;
    if (!floor) continue;
    const current = allocated.get(assignment.vmid);
    allocated.set(assignment.vmid, {
      cores: Math.max(floor.cores, current?.cores || 0),
      memoryGb: Math.max(floor.memoryMb / 1024, current?.memoryGb || 0),
      diskGb: Math.max(floor.diskGb, current?.diskGb || 0), vmCount: 1,
    });
  }
  for (const job of jobs) {
    const intent = provisionAllocation(job.steps);
    if (!intent || intent.userId !== userId || intent.state === 'released') continue;
    if (intent.state === 'owned' && !vmids.has(job.vmid)) continue;
    if (intent.state === 'owned' && assignments.some(a => a.vmid === job.vmid && a.resource_allocation)) continue;
    const current = allocated.get(job.vmid);
    allocated.set(job.vmid || -job.id, {
      cores: Math.max(intent.cores, current?.cores || 0),
      memoryGb: Math.max(intent.memoryMb / 1024, current?.memoryGb || 0),
      diskGb: Math.max(intent.diskGb, current?.diskGb || 0), vmCount: 1,
    });
  }
  // A VM's config-measured disks (all of them, not just maxdisk's boot disk) when the caller has them.
  if (diskFloor && vmids.has(diskFloor.vmid)) {
    const current = allocated.get(diskFloor.vmid);
    allocated.set(diskFloor.vmid, {
      cores: current?.cores || 0, memoryGb: current?.memoryGb || 0,
      diskGb: Math.max(diskFloor.diskGb, current?.diskGb || 0), vmCount: 1,
    });
  }
  return allocated;
}

/**
 * The user's effective quota limits (null = unlimited), or null when the
 * user doesn't exist. Per metric: an explicit per-user value overrides the
 * role's default; otherwise the role's value applies (if any role is set).
 */
export async function refreshHardwareAllocation(
  node: string, vmid: number,
  updates: { cores?: number; memoryMb?: number; addDiskGb?: number; removeDiskGb?: number; config?: Record<string, any> },
) {
  const candidates = nodeLookupCandidates(node);
  if (!candidates.length) return;
  const addDiskGb = updates.addDiskGb && updates.addDiskGb > 0 ? updates.addDiskGb : 0;
  // PVE maxdisk only reflects the boot disk, so growth of any disk is kept in
  // the allocation floor instead; it is measured against every disk in config.
  const measuredDiskGb = addDiskGb && updates.config ? configDiskGb(updates.config).diskGb : 0;
  // Removal only lowers an existing floor: freeing a disk must never raise the measured usage.
  const removeDiskGb = updates.removeDiskGb && updates.removeDiskGb > 0 ? updates.removeDiskGb : 0;
  await db.transaction(async tx => {
    const owners = await tx.select({ user_id: vmAssignments.user_id }).from(vmAssignments)
      .where(and(eq(vmAssignments.vmid, vmid), inArray(vmAssignments.node, candidates)));
    for (const owner of owners) await tx.execute(sql`SELECT pg_advisory_xact_lock(208, ${owner.user_id})`);
    const rows = await tx.select().from(vmAssignments)
      .where(and(eq(vmAssignments.vmid, vmid), inArray(vmAssignments.node, candidates))).for('update');
    // Conflicting owner aliases: charge nobody rather than both (routes 409 via vmQuotaUserId first).
    if (new Set(rows.map(row => row.user_id)).size > 1) return;
    for (const row of rows) {
      const prev = row.resource_allocation;
      // VMs assigned without an allocation get one seeded from their config,
      // for CPU and memory growth as much as for disk growth.
      if (!prev && !addDiskGb && !updates.config) continue;
      const base = prev ?? {
        cores: (Number(updates.config?.sockets) || 1) * (Number(updates.config?.cores) || 1),
        memoryMb: parseInt(String(updates.config?.memory ?? ''), 10) || 0,
        diskGb: 0,
      };
      await tx.update(vmAssignments).set({ resource_allocation: { ...base,
        ...(updates.cores !== undefined ? { cores: updates.cores } : {}),
        ...(updates.memoryMb !== undefined ? { memoryMb: updates.memoryMb } : {}),
        ...(addDiskGb ? { diskGb: Math.max(base.diskGb, measuredDiskGb) + addDiskGb } : {}),
        ...(removeDiskGb ? { diskGb: Math.max(0, base.diskGb - removeDiskGb) } : {}),
      } }).where(eq(vmAssignments.id, row.id));
    }
  });
}

/**
 * The user a VM's resources are charged to: its assigned owner, else the
 * fallback (the caller). Qualified and legacy bare-name rows that disagree on
 * the owner fail closed, as in recordProvisionOwnership.
 */
export async function vmQuotaUserId(node: string, vmid: number, fallbackUserId: number): Promise<number> {
  const candidates = nodeLookupCandidates(node);
  if (!candidates.length) return fallbackUserId;
  const rows = await db.select({ user_id: vmAssignments.user_id }).from(vmAssignments)
    .where(and(eq(vmAssignments.vmid, vmid), inArray(vmAssignments.node, candidates)));
  const owners = new Set(rows.map(row => row.user_id));
  if (owners.size > 1) throw httpError(409, 'This VM has conflicting owner assignments; an administrator must resolve them');
  return rows[0]?.user_id ?? fallbackUserId;
}

export async function getUserQuota(userId: number, database: DbOrTx = db): Promise<UserQuota | null> {
  const [user] = await database
    .select({
      is_admin: users.is_admin,
      max_cores: users.max_cores,
      max_memory_gb: users.max_memory_gb,
      max_storage_gb: users.max_storage_gb,
      role_max_cores: roles.max_cores,
      role_max_memory_gb: roles.max_memory_gb,
      role_max_storage_gb: roles.max_storage_gb,
    })
    .from(users)
    .leftJoin(roles, eq(roles.id, users.role_id))
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return null;
  return {
    isAdmin: !!user.is_admin,
    maxCores: user.max_cores ?? user.role_max_cores,
    maxMemoryGb: user.max_memory_gb ?? user.role_max_memory_gb,
    maxStorageGb: user.max_storage_gb ?? user.role_max_storage_gb,
  };
}

/**
 * Quota check for resizing an existing VM (hardware edit, restore, rollback).
 * The increase is measured against what the quota already counts for it, which
 * covers pending changes and a running guest still at its larger size. A VM not
 * counted against this user is measured from `current`, its configuration.
 * An omitted size in `next` is unchanged. A null disk size means the
 * replacement disk set could not be measured.
 */
export async function assertResizeQuota(
  userId: number, vmid: number,
  current: { cores: number; memoryMb: number }, next: { cores?: number; memoryMb?: number; diskGb?: number | null },
): Promise<void> {
  if (next.diskGb === null && (await getUserQuota(userId))?.maxStorageGb != null) {
    throw httpError(409, 'Cannot verify disk usage for that version — ask an administrator to restore it');
  }
  const liveVms = await getAllVMs();
  const counted = (await usageByVm(userId, db, liveVms)).get(vmid);
  const cores = counted?.cores || current.cores;
  const memoryMb = (counted?.memoryGb || 0) * 1024 || current.memoryMb;
  const addCores = Math.max(0, (next.cores || 0) - cores);
  const addMemoryMb = Math.max(0, (next.memoryMb || 0) - memoryMb);
  // Charge the full replacement disk set less any allocation already in
  // usageByVm, including the floor for secondary disks that PVE omits.
  const addDiskGb = Math.max(0, (next.diskGb ?? 0) - (counted?.diskGb ?? 0));
  if (addCores || addMemoryMb || addDiskGb) await assertUserQuota(userId, { addCores, addMemoryMb, addDiskGb }, db, liveVms);
}

/**
 * Throws a 403-tagged error (utils/httpError.ts) when the requested additional
 * allocation would push the user over any of their quotas. Admins and users with no quotas
 * set pass straight through. Deltas are what the request ADDS on top of the
 * user's current allocation — pass only positive deltas for edits.
 */
export async function assertUserQuota(
  userId: number,
  { addCores = 0, addMemoryMb = 0, addDiskGb = 0 }: { addCores?: number; addMemoryMb?: number; addDiskGb?: number } = {},
  database: DbOrTx = db,
  liveVms?: any[],
  diskFloor?: { vmid: number; diskGb: number },
): Promise<void> {
  const quota = await getUserQuota(userId, database);
  if (!quota || quota.isAdmin) return;
  if (quota.maxCores == null && quota.maxMemoryGb == null && quota.maxStorageGb == null) return;

  const usage = await getUserResourceUsage(userId, database, liveVms, diskFloor);
  const addMemoryGb = addMemoryMb / 1024;
  const needs: Record<string, number> = { userId };
  const over = (key: string, limit: number | null, total: number) => { if (limit != null && total > limit) needs[key] = Math.ceil(total); };
  over('cores', quota.maxCores, usage.cores + addCores);
  over('memoryGb', quota.maxMemoryGb, usage.memoryGb + addMemoryGb);
  over('storageGb', quota.maxStorageGb, usage.diskGb + addDiskGb);

  if (quota.maxCores != null && usage.cores + addCores > quota.maxCores) {
    throw quotaError(
      `CPU quota exceeded: ${usage.cores}/${quota.maxCores} cores allocated, request needs ${addCores} more`, needs,
    );
  }
  if (quota.maxMemoryGb != null && usage.memoryGb + addMemoryGb > quota.maxMemoryGb) {
    throw quotaError(
      `Memory quota exceeded: ${usage.memoryGb}/${quota.maxMemoryGb} GB allocated, request needs ${Math.round(addMemoryGb * 10) / 10} GB more`, needs,
    );
  }
  if (quota.maxStorageGb != null && usage.diskGb + addDiskGb > quota.maxStorageGb) {
    throw quotaError(
      `Storage quota exceeded: ${usage.diskGb}/${quota.maxStorageGb} GB allocated, request needs ${addDiskGb} GB more`, needs,
    );
  }
}

export function cloneDiskAllocation(config: Record<string, unknown>, requestedGb: number) {
  if (!Number.isFinite(requestedGb) || requestedGb <= 0) throw httpError(400, 'Invalid clone disk size');
  const { disks, unmeasured } = measureConfigDisks(config);
  if (unmeasured > 0) throw httpError(503, 'Cannot determine the template disk size safely');
  if (disks.size === 0) throw httpError(503, 'The template has no measurable clone disks');
  const primary = disks.has('scsi0') ? 'scsi0' : disks.has('virtio0') ? 'virtio0' : null;
  const total = [...disks.values()].reduce((sum, size) => sum + size, 0);
  const growthGb = primary ? Math.max(0, requestedGb - disks.get(primary)!) : 0;
  return { diskGb: total + growthGb, resizeDisk: growthGb > 0 ? primary : null };
}

/** GB from a PVE disk config value ("local:vm-1-disk-0,size=32G"), or null. */
export function diskSizeGb(value: unknown): number | null {
  return sizeToGb(String(value ?? '').match(/(?:^|,)size=(\d+(?:\.\d+)?[KMGT])(?:,|$)/i)?.[1]);
}

/** Whether a drive in a VM config holds data: no CD-ROM, cloud-init drive or empty slot. */
export function isDataDisk(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const [volume, ...options] = value.split(',');
  // A storage pool can itself have "cloudinit" in its name.
  return volume !== 'none' && !/(?:^|[:/])(?:vm-\d+-)?cloudinit(?:\.\w+)?$/.test(volume) && !options.includes('media=cdrom');
}

/** Sizes of a VM's real disks, plus how many lack a usable size. */
function measureConfigDisks(config: Record<string, unknown>) {
  const disks = new Map<string, number>();
  let unmeasured = 0;
  for (const [key, value] of Object.entries(config)) {
    // QEMU buses and LXC root and mount-point volumes.
    if (!/^(?:rootfs|(?:scsi|virtio|sata|ide|efidisk|tpmstate|mp)\d+)$/.test(key)) continue;
    if (typeof value !== 'string') {
      unmeasured += 1;
      continue;
    }
    if (!isDataDisk(value)) continue;
    const gb = diskSizeGb(value);
    if (gb === null || gb <= 0) unmeasured += 1;
    else disks.set(key, gb);
  }
  return { disks, unmeasured };
}

/** Total GB of every measurable disk in a VM config; `complete` is false when some real disk has no usable size. */
export function configDiskGb(config: Record<string, unknown>): { diskGb: number; complete: boolean } {
  const { disks, unmeasured } = measureConfigDisks(config);
  return { diskGb: [...disks.values()].reduce((sum, size) => sum + size, 0), complete: unmeasured === 0 };
}

/** Parse a PVE disk size string ("32G", "512M", "1T") to GB. Imported disks often have odd sizes in K. */
export function sizeToGb(value: unknown): number | null {
  const m = String(value ?? '').match(/^(\d+(?:\.\d+)?)([KMGT])$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  if (unit === 'K') return n / 1024 / 1024;
  if (unit === 'M') return n / 1024;
  if (unit === 'T') return n * 1024;
  return n;
}
