// Tells people when somebody else changes what they have: VMs, networks, role,
// limits and permissions. The routes call watchAccess before a change; a little
// later the state from before is compared with the one now, so that everything
// done in one go is one message, and what was undone at once is none.
import { asc, eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { roles, userVlans, users, vlans, vmAssignments } from '../db/schema/index.ts';
import { getAllVMs } from '../proxmox.ts';
import { describeChanges, type Access } from '../utils/accessChanges.ts';
import { decodeNodeRef } from '../utils/nodeRef.ts';
import { tellMember } from '../utils/notify.ts';
import { effectivePermissions } from '../utils/permissions.ts';
import { getUserQuota } from '../utils/quota.ts';

const WAIT_MS = 15_000;
// What is set up together with an account is no news to its owner.
const NEW_ACCOUNT_MS = 10 * 60_000;

const before = new Map<number, Access>();
let timer: ReturnType<typeof setTimeout> | null = null;

// The same VM wherever it runs in its cluster, and not its namesake in another one.
function keyOf({ node, vmid }: { node: string; vmid: number }) {
  const { hostId, nodeName } = decodeNodeRef(node);
  return `${hostId ?? nodeName}/${vmid}`;
}

async function accessOf(userId: number): Promise<(Access & { createdAt: Date | null }) | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null;
  const [role] = user.role_id ? await db.select({ id: roles.id, name: roles.name }).from(roles).where(eq(roles.id, user.role_id)) : [];
  const quota = await getUserQuota(userId);
  const vms = await db.select({ node: vmAssignments.node, vmid: vmAssignments.vmid }).from(vmAssignments).where(eq(vmAssignments.user_id, userId)).orderBy(asc(vmAssignments.vmid));
  const networks = await db.select({ id: vlans.id, name: vlans.name }).from(vlans)
    .innerJoin(userVlans, eq(userVlans.vlan_id, vlans.id)).where(eq(userVlans.user_id, userId)).orderBy(asc(vlans.tag));
  return {
    isAdmin: user.is_admin === true, role: role ?? null, rights: await effectivePermissions(user),
    limits: { cores: quota?.maxCores ?? null, memoryGb: quota?.maxMemoryGb ?? null, storageGb: quota?.maxStorageGb ?? null },
    vms: [...new Set(vms.map(keyOf))], networks, createdAt: user.created_at,
  };
}

/** Call before changing what these people have. Never throws, and never about oneself. */
export async function watchAccess(req, userIds: unknown[]) {
  try {
    for (const userId of new Set(userIds.map(Number))) {
      if (!Number.isInteger(userId) || userId === req.session.userId || before.has(userId)) continue;
      const access = await accessOf(userId);
      if (!access || (access.createdAt && Date.now() - access.createdAt.getTime() < NEW_ACCOUNT_MS)) continue;
      if (!before.has(userId)) before.set(userId, access);
    }
    if (before.size && !timer) {
      timer = setTimeout(() => { void tellAccessChanges(); }, WAIT_MS);
      timer.unref();
    }
  } catch (err) { console.warn(`[access-news] could not look up who is affected: ${(err as Error).message}`); }
}

/** Tell everybody watched so far what has changed. Also called on shutdown. */
export async function tellAccessChanges() {
  if (timer) clearTimeout(timer);
  timer = null;
  const waiting = [...before];
  before.clear();
  for (const [userId, old] of waiting) {
    try {
      const now = await accessOf(userId);
      if (!now) continue;
      const names = new Map<string, string>();
      if (old.vms.join() !== now.vms.join()) for (const vm of await getAllVMs().catch(() => [])) names.set(keyOf({ node: vm.nodeRef, vmid: vm.vmid }), vm.name);
      const lines = describeChanges(old, now, (vm) => names.get(vm) || `VM ${vm.split('/')[1]}`);
      if (lines.length) await tellMember(userId, { title: 'Your access has changed', body: lines.join('\n'), path: now.vms.some((vm) => !old.vms.includes(vm)) ? '/dashboard' : '' });
    } catch (err) { console.warn(`[access-news] could not tell user ${userId}: ${(err as Error).message}`); }
  }
}
