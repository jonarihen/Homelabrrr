// Answering what members ask for: who may, what they need to know to decide, and
// making the change. The routes are in routes/requests.ts.
import { asc, eq, inArray } from 'drizzle-orm';
import { vmName } from '../alarmMonitor.ts';
import { db } from '../db/client.ts';
import { firewalls, memberRequests, roles, userVlans, users, vlans, vmAssignments } from '../db/schema/index.ts';
import { getAllVMs } from '../proxmox.ts';
import { createPortForward, freeExternalPort } from '../routes/admin/portForwardCreate.ts';
import { getScopedPortForwardTargets } from '../routes/admin/portForwardHelpers.ts';
import { httpError } from '../utils/httpError.ts';
import { LIMITS, limitsText, parseLimits, REQUESTABLE_RIGHTS } from '../utils/memberRequests.ts';
import { nodeLookupCandidates } from '../utils/nodeRef.ts';
import { effectivePermissions, userHasPermission } from '../utils/permissions.ts';
import { blockedErrorText } from '../utils/portForwardTargets.ts';
import { getUserQuota, getUserResourceUsage } from '../utils/quota.ts';
import { boundedInteger, validateObject, validatePort, validateVmid } from '../utils/validation.ts';
import { userCanAccessVm, userOwnsVm } from '../utils/vmAccess.ts';
import { assignVlan, assignVm, setUserPermission, setUserQuotas } from './memberGrants.ts';

export type MemberRequest = typeof memberRequests.$inferSelect;

/**
 * Whether this person may answer a request: whoever could make the change by hand,
 * and nobody their own. Limits and permissions are for administrators only, as on the
 * Users page. Somebody who makes port forwards for their own VMs answers only for
 * those VMs; what they may publish is checked again when it is made.
 */
export async function decider(req): Promise<(row: MemberRequest) => Promise<boolean>> {
  const { userId, isAdmin } = req.session;
  const may = async (...permissions: string[]) => isAdmin || await userHasPermission(userId, ...permissions);
  const [assignments, allForwards, ownForwards] = await Promise.all([
    may('can_manage_assignments', 'can_manage_users'), may('can_manage_firewalls'), may('can_manage_port_forwards'),
  ]);
  return async (row) => {
    if (row.user_id === userId) return false;
    if (row.kind === 'access') return assignments;
    if (row.kind === 'port_forward') return allForwards || (ownForwards && userCanAccessVm(userId, row.node!, row.vmid!, false));
    return !!isAdmin;
  };
}

async function requester(row: MemberRequest) {
  const [user] = await db.select().from(users).where(eq(users.id, row.user_id)).limit(1);
  if (!user) throw httpError(404, 'This request no longer exists');
  return user;
}

const isGuest = (vm) => (vm.type === 'qemu' || vm.type === 'lxc') && !vm.template;

/** What there is to choose from, and what the person has now. */
export async function choices(req, row: MemberRequest) {
  const user = await requester(row);
  if (row.kind === 'quota') {
    const [quota, usage] = await Promise.all([getUserQuota(user.id), getUserResourceUsage(user.id)]);
    return { limits: LIMITS.filter(({ key }) => row.wanted[key] !== undefined).map(({ key, limit }) => ({
      key, now: quota?.[limit] ?? null, used: Math.round((key === 'cores' ? usage.cores : key === 'memoryGb' ? usage.memoryGb : usage.diskGb) * 10) / 10,
    })) };
  }
  if (row.kind === 'port_forward') {
    const rows = await db.select().from(firewalls).orderBy(asc(firewalls.id));
    return { firewalls: await Promise.all(rows.map(async (fw) => {
      const target = (await getScopedPortForwardTargets(req, fw)).find((vm) => vm.nodeRef === row.node && Number(vm.vmid) === row.vmid);
      return {
        id: fw.id, name: fw.name, externalIp: fw.external_ip || '', ip: target?.ip || '', ready: !!target?.eligible,
        problem: target ? blockedErrorText(target.blocked) : 'This VM cannot be found right now.',
        port: target?.eligible ? await freeExternalPort(fw, row.wanted.protocol, row.wanted.externalPort || row.wanted.port) : null,
      };
    })) };
  }
  if (row.kind === 'access' && row.wanted.what === 'network') {
    const has = new Set((await db.select({ id: userVlans.vlan_id }).from(userVlans).where(eq(userVlans.user_id, user.id))).map((vlan) => vlan.id));
    const rows = await db.select({ id: vlans.id, name: vlans.name, tag: vlans.tag }).from(vlans).orderBy(asc(vlans.tag));
    return { networks: rows.filter((vlan) => !has.has(vlan.id)) };
  }
  if (row.kind === 'access') {
    const assigned = await db.select({ node: vmAssignments.node, vmid: vmAssignments.vmid }).from(vmAssignments);
    const taken = (vm) => assigned.some((a) => a.vmid === Number(vm.vmid) && nodeLookupCandidates(vm.nodeRef || vm.node).includes(a.node));
    // A VM has one owner, so only those without one can be given away.
    return { vms: (await getAllVMs()).filter((vm) => isGuest(vm) && !taken(vm))
      .map((vm) => ({ node: vm.nodeRef || vm.node, vmid: Number(vm.vmid), name: vm.name || `VM ${vm.vmid}` }))
      .sort((a, b) => a.name.localeCompare(b.name)) };
  }
  if (row.kind === 'right') return { role: await roleName(user) };
  return {};
}

async function roleName(user: typeof users.$inferSelect) {
  if (!user.role_id) return null;
  const [role] = await db.select({ name: roles.name }).from(roles).where(eq(roles.id, user.role_id)).limit(1);
  return role?.name ?? null;
}

/**
 * Make the change, with the values the person who answers has settled on. Returns what
 * was given and the page where the member finds it. Throws when it did not work.
 */
export async function grant(req, row: MemberRequest, values: unknown): Promise<{ granted: Record<string, any> | null; path: string }> {
  const user = await requester(row);
  switch (row.kind) {
    case 'quota': {
      const limits = parseLimits(values);
      const quota = await getUserQuota(user.id);
      const columns: Record<string, number> = {};
      for (const { key, column, limit, text } of LIMITS) {
        if (limits[key] === undefined) continue;
        if (row.wanted[key] === undefined) throw httpError(400, 'Only change the limits that were asked for');
        const now = quota?.[limit] ?? null;
        if (now === null) throw httpError(409, `${user.username} has no such limit any more (${limitsText({ [key]: limits[key] })})`);
        if (limits[key]! <= now) throw httpError(400, `${user.username} already has ${text(now)}. Enter more, or decline the request.`);
        columns[column] = limits[key]!;
      }
      await setUserQuotas(req, user.id, columns);
      return { granted: limits, path: '/provision' };
    }
    case 'port_forward': {
      const input = validateObject<Record<string, unknown>>(values, { fields: ['firewallId', 'port', 'protocol', 'externalPort'], required: ['firewallId', 'externalPort'] });
      if (!await userOwnsVm(user.id, row.node!, row.vmid!)) throw httpError(409, `${user.username} no longer has this VM`);
      const port = validatePort(input.port ?? row.wanted.port);
      const externalPort = validatePort(input.externalPort, 'externalPort');
      const protocol = input.protocol ?? row.wanted.protocol;
      const made = await createPortForward(req, boundedInteger(input.firewallId, { field: 'firewallId', min: 1, max: 2147483647 }), {
        name: `${row.wanted.vm} ${row.vmid} - Custom`, protocol, extPort: externalPort, mappedPort: port, node: row.node, vmid: row.vmid,
      }, { onBehalfOf: user.id });
      return { granted: { address: made.externalIp, externalPort, port, protocol }, path: `/vm/${row.node}/${row.vmid}/networking` };
    }
    case 'access': {
      if (row.wanted.what === 'network') {
        const { vlanId } = validateObject<Record<string, unknown>>(values, { fields: ['vlanId'], required: ['vlanId'] });
        const id = boundedInteger(vlanId, { field: 'vlanId', min: 1, max: 2147483647 });
        const [vlan] = await db.select({ name: vlans.name }).from(vlans).where(eq(vlans.id, id)).limit(1);
        if (!vlan) throw httpError(404, 'This network no longer exists');
        const has = (await db.select({ id: userVlans.vlan_id }).from(userVlans).where(eq(userVlans.user_id, user.id))).some((entry) => entry.id === id);
        if (!has) await assignVlan(req, user.id, id);
        return { granted: { name: `the network ${vlan.name}` }, path: '/provision' };
      }
      const input = validateObject<Record<string, unknown>>(values, { fields: ['node', 'vmid'], required: ['node', 'vmid'] });
      const vmid = validateVmid(input.vmid);
      const node = String(input.node);
      if (!await userOwnsVm(user.id, node, vmid)) await assignVm(req, user.id, node, vmid);
      return { granted: { name: `the VM ${await vmName(node, vmid)}` }, path: `/vm/${node}/${vmid}` };
    }
    case 'right': {
      const right = row.wanted.right as string;
      if (!Object.hasOwn(REQUESTABLE_RIGHTS, right)) throw httpError(400, 'This permission cannot be given here');
      // With a role, the switches on the person do nothing.
      if (!(await effectivePermissions(user))[right]) {
        const role = await roleName(user);
        if (role) throw httpError(409, `${user.username} has the role "${role}", and the role decides what they may do. Change the role on the Members or Roles page, then approve this.`);
        await setUserPermission(req, user.id, right, true);
      }
      return { granted: { right }, path: right === 'can_provision' || right === 'can_create_vms' ? '/provision' : '/dashboard' };
    }
    default: return { granted: null, path: '/requests' };
  }
}

/** Names of the people in these rows. */
export async function usernames(ids: (number | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))] as number[];
  const rows = wanted.length ? await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, wanted)) : [];
  return new Map<number | null, string>(rows.map((row) => [row.id, row.username]));
}
