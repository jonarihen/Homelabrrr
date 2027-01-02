import { Router } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import {
  caddySites, firewalls, firewallVlanSync, managedVips, publicIps, pveHosts, roles, userVlans, users, vmAssignments,
} from '../db/schema/index.ts';
import { requireAuth, requireInteractiveSession } from '../middleware/auth.ts';
import { effectivePermissions, PERMISSION_KEYS } from '../utils/permissions.ts';
import { visibleVms } from '../utils/vmDirectory.ts';
import { managedNetworks } from './admin/vlanHelpers.ts';

const router = Router();

// ─── What the search in the portal can find ──────────────────────────────────
// One answer with everything this person may open; the browser does the matching,
// so results appear while typing. Each list follows the rule of the page it leads
// to, and is missing altogether for people who cannot open that page. User names
// are in it, so like /admin/users it is not for API tokens.
router.get('/', requireAuth, requireInteractiveSession, async (req, res) => {
  const { userId } = req.session;
  const isAdmin = !!req.session.isAdmin;
  const [me] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const permissions = isAdmin ? Object.fromEntries(PERMISSION_KEYS.map((key) => [key, true])) : await effectivePermissions(me);
  const viewer = { userId, isAdmin };

  const [vms, people, networks, forwards, websites, hosts] = await Promise.all([
    visibleVms(viewer),
    permissions.can_manage_users && db.select({
      id: users.id, name: users.username, isAdmin: users.is_admin, role: roles.name,
      vmCount: sql<number>`(SELECT COUNT(*) FROM ${vmAssignments} WHERE ${vmAssignments.user_id} = ${users.id})`.mapWith(Number),
    }).from(users).leftJoin(roles, eq(roles.id, users.role_id)).orderBy(users.username),
    permissions.can_manage_vlans && managedNetworks(viewer),
    (permissions.can_manage_firewalls || permissions.can_manage_port_forwards) && findableForwards(userId, permissions.can_manage_firewalls),
    db.select({ id: caddySites.id, domain: caddySites.domain, status: caddySites.status, owner: users.username })
      .from(caddySites).leftJoin(users, eq(users.id, caddySites.owner_user_id))
      .where(permissions.can_manage_websites ? undefined : eq(caddySites.owner_user_id, userId)).orderBy(caddySites.domain),
    permissions.can_manage_hosts && db.select({ id: pveHosts.id, name: pveHosts.name, address: pveHosts.host }).from(pveHosts).orderBy(pveHosts.name),
  ]);

  res.json({
    vms: vms.map(({ tags: _tags, ...vm }) => ({ ...vm, canOperate: vm.mine || permissions.can_operate_all_vms })),
    websites,
    ...(people ? { users: people } : {}),
    ...(networks ? { networks } : {}),
    ...(forwards ? { forwards } : {}),
    ...(hosts ? { hosts } : {}),
  });
});

// The portal's own forwards: all of them for whoever manages firewalls, otherwise
// those into a network this person is on, as on the Port forwarding page.
async function findableForwards(userId: number, all: boolean) {
  const rows = await db.select({
    firewallId: managedVips.firewall_id, firewall: firewalls.name, name: managedVips.vip_name, protocol: managedVips.protocol,
    externalPort: managedVips.ext_port, targetIp: managedVips.mapped_ip, targetPort: managedVips.mapped_port,
    firewallIp: firewalls.external_ip, publicIp: publicIps.address, network: managedVips.vlan_interface,
  }).from(managedVips)
    .innerJoin(firewalls, eq(firewalls.id, managedVips.firewall_id))
    .leftJoin(publicIps, eq(publicIps.id, managedVips.public_ip_id))
    .orderBy(managedVips.ext_port);
  const mine = all ? null : await db.select({ firewallId: firewallVlanSync.firewall_id, network: firewallVlanSync.interface_name })
    .from(firewallVlanSync).innerJoin(userVlans, and(eq(userVlans.vlan_id, firewallVlanSync.vlan_id), eq(userVlans.user_id, userId)));
  return rows
    .filter((row) => !mine || mine.some((sync) => sync.firewallId === row.firewallId && sync.network === row.network))
    .map(({ firewallIp, publicIp, network: _network, ...row }) => ({ ...row, externalIp: publicIp || firewallIp || '' }));
}

export default router;
