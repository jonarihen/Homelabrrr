import { and, desc, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.ts';
import { provisionedVms, publicIpAssignments, users, vmAssignments } from '../db/schema/index.ts';
import { decodeNodeRef, encodeNodeRef, isValidNodeName, nodeLookupCandidates } from './nodeRef.ts';
import { getHosts, getProvisionVMConfig, hostGet } from '../proxmox.ts';
import { userHasPermission, effectivePermissions } from './permissions.ts';
import { canPerformVmOp, VM_OP_TIERS } from './vmOps.ts';
import { canonicalVmid } from './validation.ts';
import { isUniqueViolation } from '../db/errors.ts';
import { provisionAllocation } from './provisionIntent.ts';

// The facts canPerformVmOp (utils/vmOps.ts) decides on. `isAdmin: true`
// short-circuits; the remaining flags are only resolved for non-admins.
interface VmOpContext {
  isAdmin: boolean;
  isAssigned?: boolean;
  seeAllVms?: boolean;
  operateAllVms?: boolean;
  canEditHardware?: boolean;
}

// Read access to a VM: an assignment, the read-only fleet flag `see_all_vms`,
// or the operator flag `can_operate_all_vms` (operating implies seeing).
// Mutating/console routes must NOT use this — call userCanPerformVmOp instead.
export async function userCanAccessVm(
  userId: number,
  node: string,
  vmid: number | string,
  isAdmin: boolean,
): Promise<boolean> {
  // A malformed id names no VM, so nobody has access to it (see userCanPerformVmOp).
  if (canonicalVmid(vmid) === null) return false;
  if (isAdmin) return true;

  // Effective check: per-user column OR role grant
  if (await userHasPermission(userId, 'see_all_vms', 'can_operate_all_vms')) return true;

  return userOwnsVm(userId, node, vmid);
}

// Strict ownership: only an actual assignment counts (no see_all_vms /
// can_operate_all_vms bypass). Used for destructive operations like VM
// deletion, restore, and snapshot rollback.
export async function userOwnsVm(
  userId: number,
  node: string,
  vmid: number | string,
  { hostVerifiedByCaller = false }: { hostVerifiedByCaller?: boolean } = {},
): Promise<boolean> {
  // Canonical ids only. A lenient parse here (parseInt reads "100/../105" as
  // 100) would authorize one VM while the raw value addressed another.
  const parsedVmid = canonicalVmid(vmid);
  if (parsedVmid === null) return false;
  const candidates = nodeLookupCandidates(node);
  if (candidates.length === 0) return false;
  const rows = await db
    .select(assignmentFields)
    .from(vmAssignments)
    .where(and(
      eq(vmAssignments.user_id, userId),
      eq(vmAssignments.vmid, parsedVmid),
      inArray(vmAssignments.node, candidates),
    ));
  if (rows.length === 0) return false;
  // Deletion verifies the live location and owner under its own migration lock.
  if (hostVerifiedByCaller) return true;
  const { hostId, nodeRef } = decodeNodeRef(node);
  if (hostId !== null && rows.some((row) => row.node === nodeRef)) return true;

  // A bare request would resolve the host again after authorization, possibly
  // with a different set of hosts answering. Only the qualified URL is safe on
  // multi-host installations, even while the stored assignment is still bare.
  const hosts = await getHosts();
  if (hosts.length <= 1) return hostId === null || !hosts.length || hosts[0].id === hostId;
  if (hostId === null) return false;
  const [resolved] = await resolveAssignments(rows, hosts);
  return resolved?.node === nodeRef;
}

const assignmentFields = {
  id: vmAssignments.id, user_id: vmAssignments.user_id, node: vmAssignments.node, vmid: vmAssignments.vmid,
};
type Assignment = Pick<typeof vmAssignments.$inferSelect, 'id' | 'user_id' | 'node' | 'vmid'>;

type Hosts = Awaited<ReturnType<typeof getHosts>>;

// Consult each cluster once per batch. getAllVMs() skips unreachable hosts and
// caches partial results, so it cannot establish unique ownership here.
async function verifiedLocations(hosts: Hosts): Promise<Map<string, number | null>> {
  const locations = new Map<string, number | null>();
  try {
    const inventories = await Promise.all(hosts.map((host) => hostGet(host, '/cluster/resources?type=vm')));
    for (const [index, guests] of inventories.entries()) {
      if (!Array.isArray(guests)) return new Map();
      for (const guest of guests) {
        const vmid = canonicalVmid(guest?.vmid);
        if (!vmid || !isValidNodeName(guest.node)) return new Map();
        const key = `${guest.node}/${vmid}`;
        locations.set(key, locations.has(key) ? null : hosts[index].id);
      }
    }
  } catch {
    // One missing inventory makes every legacy match uncertain.
    return new Map();
  }
  return locations;
}

async function pinLegacyAssignment(row: Assignment, hostId: number): Promise<string | null> {
  const { node, vmid, user_id, id } = row;
  const qualified = encodeNodeRef(hostId, node);
  const sameAssignment = and(eq(vmAssignments.id, id), eq(vmAssignments.user_id, user_id), eq(vmAssignments.vmid, vmid));
  try {
    return await db.transaction(async (tx) => {
      const updated = await tx.update(vmAssignments).set({ node: qualified })
        .where(and(sameAssignment, eq(vmAssignments.node, node)));
      if (!updated.rowCount) {
        // Startup and the dashboard may pin concurrently. Never rely on an
        // assignment revoked or replaced while the host lookup was in flight.
        const [pinned] = await tx.select({ node: vmAssignments.node }).from(vmAssignments)
          .where(and(sameAssignment, eq(vmAssignments.node, qualified)));
        return pinned?.node ?? null;
      }
      // A stale grant can outlive a guest. Do not copy one that predates a
      // newer provisioning on this node or records another host.
      const [job] = await tx.select({ createdAt: provisionedVms.created_at }).from(provisionedVms)
        .where(and(eq(provisionedVms.vmid, vmid), inArray(provisionedVms.node, [node, qualified])))
        .orderBy(desc(provisionedVms.id)).limit(1);
      await tx.update(publicIpAssignments).set({ node: qualified, proxmox_host_id: hostId })
        .where(and(
          eq(publicIpAssignments.user_id, user_id),
          eq(publicIpAssignments.node, node),
          eq(publicIpAssignments.vmid, vmid),
          job?.createdAt ? gte(publicIpAssignments.created_at, job.createdAt) : undefined,
          or(isNull(publicIpAssignments.proxmox_host_id), eq(publicIpAssignments.proxmox_host_id, hostId)),
        ));
      return qualified;
    });
  } catch (err) {
    // A conflicting qualified assignment already exists. Neither owner nor IP
    // grant may be inferred from the legacy row.
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

// Retry unresolved assignments when the member reloads the dashboard. Never
// fetch guest data, leases or cached IPs for an unresolved multi-host row.
async function resolveAssignments(rows: Assignment[], hosts?: Hosts): Promise<Assignment[]> {
  if (!rows.some((row) => decodeNodeRef(row.node).hostId === null)) return rows;
  hosts ??= await getHosts();
  if (hosts.length <= 1) return rows;
  const locations = await verifiedLocations(hosts);
  const resolved: Assignment[] = [];
  for (const row of rows) {
    if (decodeNodeRef(row.node).hostId !== null) {
      resolved.push(row);
      continue;
    }
    const hostId = locations.get(`${row.node}/${row.vmid}`);
    if (!hostId) continue;
    const node = await pinLegacyAssignment(row, hostId);
    if (node) resolved.push({ ...row, node });
  }
  return resolved;
}

export async function assignedVmNodes(userId: number): Promise<Assignment[]> {
  const rows = await db.select(assignmentFields).from(vmAssignments).where(eq(vmAssignments.user_id, userId));
  return resolveAssignments(rows);
}

// An older startup pass may have pinned just the assignment. An IP grant
// survives unassignment, so owner + VMID alone cannot distinguish a replacement
// guest. Recover only a legacy provisioning record whose original marker is
// still on the live VM and whose ownership predates the grant.
async function repairPinnedGrants(rows: Assignment[], hosts: Hosts): Promise<void> {
  const grants = await db.select({
    userId: publicIpAssignments.user_id, vmid: publicIpAssignments.vmid, node: publicIpAssignments.node,
  }).from(publicIpAssignments).where(isNull(publicIpAssignments.proxmox_host_id));
  const candidates = rows.filter((row) => {
    const { hostId, nodeName } = decodeNodeRef(row.node);
    return hostId !== null && grants.some((grant) =>
      grant.userId === row.user_id && grant.vmid === row.vmid && grant.node === nodeName);
  });
  if (!candidates.length) return;
  const locations = await verifiedLocations(hosts);
  for (const row of candidates) {
    const { hostId, nodeName } = decodeNodeRef(row.node);
    if (!hostId || locations.get(`${nodeName}/${row.vmid}`) !== hostId) continue;
    const [job] = await db.select({ node: provisionedVms.node, steps: provisionedVms.steps })
      .from(provisionedVms).where(eq(provisionedVms.vmid, row.vmid)).orderBy(desc(provisionedVms.id)).limit(1);
    if (!job || job.node !== nodeName) continue;
    const allocation = provisionAllocation(job.steps);
    if (allocation?.state !== 'owned' || allocation.userId !== row.user_id ||
        !allocation.marker || !allocation.ownedAt || !Number.isSafeInteger(allocation.ownedAt)) continue;
    const config = await getProvisionVMConfig(row.node, row.vmid).catch(() => null);
    if (!config || typeof config !== 'object' || ('lock' in config && config.lock)) continue;
    if (!('description' in config) || !String(config.description).split('\n').includes(allocation.marker)) continue;

    const earliest = new Date(allocation.ownedAt);
    await db.transaction(async (tx) => {
      const current = await tx.select(assignmentFields).from(vmAssignments)
        .where(eq(vmAssignments.vmid, row.vmid)).for('update');
      const aliases = current.filter((a) => decodeNodeRef(a.node).nodeName === nodeName);
      if (aliases.length !== 1 || aliases[0].id !== row.id || aliases[0].node !== row.node || aliases[0].user_id !== row.user_id) return;
      await tx.update(publicIpAssignments).set({ node: row.node, proxmox_host_id: hostId })
        .where(and(
          eq(publicIpAssignments.user_id, row.user_id), eq(publicIpAssignments.vmid, row.vmid),
          eq(publicIpAssignments.node, nodeName), isNull(publicIpAssignments.proxmox_host_id),
          gte(publicIpAssignments.created_at, earliest),
        ));
    });
  }
}

export async function pinLegacyAssignments(): Promise<void> {
  const hosts = await getHosts();
  if (hosts.length <= 1) return;
  const rows = await db.select(assignmentFields).from(vmAssignments);
  await resolveAssignments(rows, hosts);
  await repairPinnedGrants(rows, hosts);
}

// Every user an assignment for this guest belongs to, under either spelling of
// its node ref (bare legacy name or "<hostId>~<node>").
export async function vmAssignees(node: string, vmid: number): Promise<{ userId: number; username: string; isAdmin: boolean }[]> {
  const { hostId, nodeName } = decodeNodeRef(node);
  const rows = await db
    .select({ userId: users.id, username: users.username, isAdmin: users.is_admin, node: vmAssignments.node })
    .from(vmAssignments)
    .innerJoin(users, eq(users.id, vmAssignments.user_id))
    .where(eq(vmAssignments.vmid, vmid));
  return rows
    .filter((row) => {
      const existing = decodeNodeRef(row.node);
      return existing.nodeName === nodeName && (existing.hostId === null || hostId === null || existing.hostId === hostId);
    })
    .map((row) => ({ userId: row.userId, username: row.username, isAdmin: row.isAdmin === true }));
}

// True when an existing row already stands for the same guest, under this node
// ref or the other spelling of it (bare legacy name vs "<hostId>~<node>").
export async function assignedUnderAnyAlias(executor: DbOrTx, nodeRef: string, vmid: number) {
  const rows = await executor.select({ node: vmAssignments.node }).from(vmAssignments).where(eq(vmAssignments.vmid, vmid));
  return rows.some((row) => sameNode(row.node, nodeRef));
}

/** Whether two spellings of a node can mean the same one. */
export function sameNode(a: string, b: string) {
  const [one, other] = [decodeNodeRef(a), decodeNodeRef(b)];
  return a === b || (one.nodeName === other.nodeName && (one.hostId === null || other.hostId === null));
}

// Resolve the facts canPerformVmOp needs, with one user lookup rather than one
// per flag. Session admins short-circuit; a DB row flagged is_admin bypasses
// too, matching userHasPermission / requirePermission.
export async function vmOpContext(
  userId: number,
  node: string,
  vmid: number | string,
  isAdmin: boolean,
  options: { hostVerifiedByCaller?: boolean } = {},
): Promise<VmOpContext> {
  if (isAdmin) return { isAdmin: true };

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return { isAdmin: false };
  if (user.is_admin) return { isAdmin: true };

  const perms = await effectivePermissions(user);
  return {
    isAdmin: false,
    isAssigned: await userOwnsVm(userId, node, vmid, options),
    seeAllVms: perms.see_all_vms,
    operateAllVms: perms.can_operate_all_vms,
    canEditHardware: perms.can_edit_vm_hardware,
  };
}

/**
 * The gate every VM route runs on. `op` is a key of VM_OP_TIERS (utils/vmOps.ts)
 * — the tier table there, not the call site, decides which permission applies.
 */
export async function userCanPerformVmOp(
  userId: number,
  node: string,
  vmid: number | string,
  isAdmin: boolean,
  op: string,
  options: { hostVerifiedByCaller?: boolean } = {},
): Promise<boolean> {
  // Refused for everyone, admins included: the decision below is only
  // meaningful for the exact VM the caller goes on to address, and a value
  // that is not a canonical VM id does not identify one. Without this, an
  // assignment check on a leniently parsed id could pass while the raw value
  // steered the upstream request somewhere else.
  if (canonicalVmid(vmid) === null) return false;
  // vmOpContext deliberately skips assignment lookup for admins. Personal
  // workspaces need the actual assignment on every connect and revalidation.
  if (VM_OP_TIERS[op] === 'assigned') {
    return canPerformVmOp(op, { isAssigned: await userOwnsVm(userId, node, vmid, options) });
  }
  return canPerformVmOp(op, await vmOpContext(userId, node, vmid, isAdmin, options));
}

// True when the user sees the whole fleet inventory rather than just their
// assignments (drives the "all VMs" listing).
export async function userSeesAllVms(userId: number, isAdmin: boolean): Promise<boolean> {
  if (isAdmin) return true;
  return userHasPermission(userId, 'see_all_vms', 'can_operate_all_vms');
}
