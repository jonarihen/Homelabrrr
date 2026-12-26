import { and, eq, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '../../db/client.ts';
import { userVlans, vmAssignments } from '../../db/schema/index.ts';
import { requirePermission } from '../../middleware/auth.ts';
import { decodeNodeRef } from '../../utils/nodeRef.ts';
import { userHasPermission } from '../../utils/permissions.ts';

// Permission middleware shortcuts
export const pUsers       = requirePermission('can_manage_users');
export const pAssignments = requirePermission('can_manage_assignments', 'can_manage_users');
export const pHosts       = requirePermission('can_manage_hosts');
export const pFirewalls   = requirePermission('can_manage_firewalls');
export const pPortForwards = requirePermission('can_manage_firewalls', 'can_manage_port_forwards');
export const pVlans       = requirePermission('can_manage_vlans');
export const pPolicies    = requirePermission('can_manage_policies');
export const pAudit       = requirePermission('can_view_audit_log');
export const ALLOW_INSECURE_UPSTREAM_TLS = process.env.ALLOW_INSECURE_UPSTREAM_TLS === 'true';

// Delegated assignment managers (can_manage_assignments / can_manage_users) hand
// VMs and VLANs to other people. Granting them to their own account would make
// the permission a way to take ownership of any guest or join any network, so
// only an administrator may do that. Answers 403 and returns true when refused.
export function refusedSelfGrant(req, res, targetUserId) {
  if (req.session.isAdmin || Number(targetUserId) !== Number(req.session.userId)) return false;
  res.status(403).json({ error: 'You cannot grant yourself VMs or VLANs — ask an administrator' });
  return true;
}

// VLANs can be assigned to several users, and membership is not ownership: a
// member may not rename, delete or unsync one that others are also on.
export async function refusedSharedVlan(req, res, vlanId) {
  if (req.session.isAdmin) return false;
  const holders = await db.select({ userId: userVlans.user_id }).from(userVlans).where(eq(userVlans.vlan_id, Number(vlanId)));
  if (!holders.some((h) => h.userId !== Number(req.session.userId))) return false;
  res.status(403).json({ error: 'This VLAN is shared with other users — ask an administrator to change it' });
  return true;
}

// True when an existing row already stands for the same guest, under this node
// ref or the other spelling of it (bare legacy name vs "<hostId>~<node>").
export async function assignedUnderAnyAlias(executor: DbOrTx, nodeRef: string, vmid: number) {
  const requested = decodeNodeRef(nodeRef);
  const rows = await executor.select({ node: vmAssignments.node }).from(vmAssignments).where(eq(vmAssignments.vmid, vmid));
  return rows.some((row) => {
    const existing = decodeNodeRef(row.node);
    if (row.node === nodeRef) return true;
    return existing.nodeName === requested.nodeName && (existing.hostId === null || requested.hostId === null);
  });
}

// Check if a non-admin user has access to a VLAN via user_vlans
export async function userOwnsVlan(userId, vlanId) {
  const [row] = await db.select({ one: sql`1` }).from(userVlans)
    .where(and(eq(userVlans.user_id, userId), eq(userVlans.vlan_id, vlanId))).limit(1);
  return !!row;
}

export function serializeNodeIdentity(nodeValue) {
  const { nodeName, nodeRef } = decodeNodeRef(nodeValue);
  return {
    node: nodeName || String(nodeValue || ''),
    nodeRef: nodeRef || String(nodeValue || ''),
  };
}

// Effective check — a role that grants can_manage_firewalls counts, so never
// read the legacy users.can_manage_firewalls column here.
export async function canManageAllPortForwards(req) {
  return !!req.session.isAdmin || await userHasPermission(req.session.userId, 'can_manage_firewalls');
}
