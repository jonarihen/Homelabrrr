import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { pveHosts, users, vmAssignments } from '../db/schema/index.ts';
import { decodeNodeRef, nodeLookupCandidates } from './nodeRef.ts';
import { hostForNode } from '../proxmox.ts';
import { userHasPermission, effectivePermissions } from './permissions.ts';
import { canPerformVmOp } from './vmOps.ts';
import { canonicalVmid } from './validation.ts';
import { isUniqueViolation } from '../db/errors.ts';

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
    .select({ node: vmAssignments.node })
    .from(vmAssignments)
    .where(and(
      eq(vmAssignments.user_id, userId),
      eq(vmAssignments.vmid, parsedVmid),
      inArray(vmAssignments.node, candidates),
    ));
  if (rows.length === 0) return bareNameOwnsPinnedRow(userId, node, parsedVmid);
  if (rows.some((row) => row.node === String(node).trim())) return true;
  // Only a legacy bare-node row is left, and the request names a specific
  // host. Such a row must not stand for the same VM id on every registered
  // host: standalone hosts often share a node name, and the action follows the
  // host id in the request. (VM deletion does its own, stricter verification of
  // legacy rows under the VM lock, and says so.)
  return hostVerifiedByCaller || legacyRowBelongsToHost(node, parsedVmid);
}

// A request naming only the node (bookmarks, API scripts) still has to match a
// host-qualified row, on the host the action itself will resolve to.
async function bareNameOwnsPinnedRow(userId: number, node: string, vmid: number): Promise<boolean> {
  const { hostId, nodeName } = decodeNodeRef(node);
  if (hostId !== null) return false;
  const rows = await db.select({ node: vmAssignments.node }).from(vmAssignments)
    .where(and(eq(vmAssignments.user_id, userId), eq(vmAssignments.vmid, vmid)));
  if (!rows.some((row) => decodeNodeRef(row.node).nodeName === nodeName)) return false;
  try {
    const host = await hostForNode(nodeName, { vmid, strict: true });
    return rows.some((row) => row.node === `${host.id}~${nodeName}`);
  } catch {
    return false;
  }
}

// Whether a bare-node assignment row means the VM on the host this node ref
// names. Unambiguous with a single registered host; otherwise the bare name has
// to resolve to exactly that host, with every host answering. Fails closed.
async function legacyRowBelongsToHost(node: string, vmid: number): Promise<boolean> {
  const { hostId, nodeName } = decodeNodeRef(node);
  if (hostId === null) return true;
  const hosts = await db.select({ id: pveHosts.id }).from(pveHosts);
  if (hosts.length <= 1) return true;
  return (await pinLegacyAssignment(nodeName, vmid)) === hostId;
}

// Resolve which host a bare row means and, only when that answer is definite,
// record it on the row. From then on the check needs no upstream call, so one
// unreachable host no longer affects access to VMs on the others.
async function pinLegacyAssignment(nodeName: string, vmid: number): Promise<number | null> {
  let hostId: number;
  try {
    hostId = (await hostForNode(nodeName, { vmid, strict: true })).id;
  } catch {
    return null;
  }
  try {
    await db.update(vmAssignments)
      .set({ node: `${hostId}~${nodeName}` })
      .where(and(eq(vmAssignments.node, nodeName), eq(vmAssignments.vmid, vmid)));
  } catch (err) {
    // A row under the host-qualified name already exists; leave both as they are.
    if (!isUniqueViolation(err)) throw err;
  }
  return hostId;
}

// Run once after startup, while every host is most likely reachable.
export async function pinLegacyAssignments(): Promise<void> {
  if ((await db.select({ id: pveHosts.id }).from(pveHosts)).length <= 1) return;
  const rows = await db.select({ node: vmAssignments.node, vmid: vmAssignments.vmid }).from(vmAssignments);
  for (const row of rows) {
    if (decodeNodeRef(row.node).hostId === null) await pinLegacyAssignment(row.node, row.vmid);
  }
}

// Every user an assignment for this guest belongs to, under either spelling of
// its node ref (bare legacy name or "<hostId>~<node>").
export async function vmAssignees(node: string, vmid: number): Promise<{ userId: number; isAdmin: boolean }[]> {
  const { hostId, nodeName } = decodeNodeRef(node);
  const rows = await db
    .select({ userId: users.id, isAdmin: users.is_admin, node: vmAssignments.node })
    .from(vmAssignments)
    .innerJoin(users, eq(users.id, vmAssignments.user_id))
    .where(eq(vmAssignments.vmid, vmid));
  return rows
    .filter((row) => {
      const existing = decodeNodeRef(row.node);
      return existing.nodeName === nodeName && (existing.hostId === null || hostId === null || existing.hostId === hostId);
    })
    .map((row) => ({ userId: row.userId, isAdmin: row.isAdmin === true }));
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
  return canPerformVmOp(op, await vmOpContext(userId, node, vmid, isAdmin, options));
}

// True when the user sees the whole fleet inventory rather than just their
// assignments (drives the "all VMs" listing).
export async function userSeesAllVms(userId: number, isAdmin: boolean): Promise<boolean> {
  if (isAdmin) return true;
  return userHasPermission(userId, 'see_all_vms', 'can_operate_all_vms');
}
