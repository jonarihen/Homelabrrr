// Giving a member something, one change at a time. The admin routes and the answer to
// a request (services/memberRequests.ts) go through the same functions; who may call
// them is decided before.
import { eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { userVlans, users, vmAssignments } from '../db/schema/index.ts';
import { isForeignKeyViolation, isUniqueViolation } from '../db/errors.ts';
import { assignedUnderAnyAlias } from '../routes/admin/shared.ts';
import { logAudit } from '../utils/audit.ts';
import { httpError } from '../utils/httpError.ts';
import { decodeNodeRef, isValidNodeName } from '../utils/nodeRef.ts';
import { validateVmid, ValidationError } from '../utils/validation.ts';
import { syncVmTagsSafe } from '../utils/vmTags.ts';

async function member(userId: number) {
  const [user] = Number.isInteger(userId) ? await db.select().from(users).where(eq(users.id, userId)).limit(1) : [];
  if (!user) throw httpError(404, 'User not found');
  return user;
}

/** Set the given limits (null: none) and leave the others as they are. */
export async function setUserQuotas(req, userId: number, limits: { max_cores?: number | null; max_memory_gb?: number | null; max_storage_gb?: number | null }) {
  const user = await member(userId);
  const [now] = await db.update(users).set(limits).where(eq(users.id, user.id)).returning();
  await logAudit(req, 'admin_set_quotas', user.username,
    `cores=${now.max_cores ?? '∞'} memory=${now.max_memory_gb ?? '∞'}GB storage=${now.max_storage_gb ?? '∞'}GB`);
}

/** `permission` is a column of users that the caller has checked against a list. */
export async function setUserPermission(req, userId: number, permission: string, enabled: boolean) {
  const user = await member(userId);
  await db.update(users).set({ [permission]: enabled } as any).where(eq(users.id, user.id));
  await logAudit(req, 'admin_toggle_permission', String(user.id), `${permission}=${enabled ? 1 : 0}`);
}

export async function assignVm(req, userId: number, node: unknown, vmid: unknown) {
  const guestVmid = validateVmid(vmid);
  const nodeRef = typeof node === 'string' ? node.trim() : '';
  if (!isValidNodeName(decodeNodeRef(nodeRef).nodeName)) throw new ValidationError('Invalid node', { field: 'node' });
  const user = await member(userId);
  if (await assignedUnderAnyAlias(db, nodeRef, guestVmid)) throw httpError(400, 'VM already assigned to a user');
  let row;
  try {
    [row] = await db.insert(vmAssignments).values({ user_id: user.id, node: nodeRef, vmid: guestVmid }).returning({ id: vmAssignments.id });
  } catch (err) {
    if (isUniqueViolation(err)) throw httpError(400, 'VM already assigned to a user');
    throw err;
  }
  await logAudit(req, 'admin_assign_vm', user.username, `${nodeRef}/${guestVmid}`);
  await syncVmTagsSafe(nodeRef, guestVmid);
  return row.id;
}

export async function assignVlan(req, userId: number, vlanId: number) {
  const user = await member(userId);
  try {
    await db.insert(userVlans).values({ user_id: user.id, vlan_id: vlanId });
  } catch (err) {
    if (isUniqueViolation(err)) throw httpError(400, 'VLAN already assigned to this user');
    if (isForeignKeyViolation(err)) throw httpError(404, 'This VLAN no longer exists');
    throw err;
  }
  await logAudit(req, 'admin_assign_vlan', String(user.id), String(vlanId));
}
