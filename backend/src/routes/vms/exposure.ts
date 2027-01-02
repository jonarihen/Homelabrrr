import { Router } from 'express';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import { db } from '../../db/client.ts';
import {
  caddySites, firewalls, managedVips, publicIpAssignments, publicIps, vmDetectedIps, vmSshConfigs,
} from '../../db/schema/index.ts';
import { sendError } from '../../utils/httpError.ts';
import { nodeLookupCandidates } from '../../utils/nodeRef.ts';
import { userHasPermission } from '../../utils/permissions.ts';
import { allowOp } from './shared.ts';

const router = Router();

// ─── What reaches this VM from outside ───────────────────────────────────────
// Port forwards and published sites are recorded by target address, so they are
// matched on the addresses the portal knows for the VM. A guest can report any
// address through its agent, so a match alone must not reveal somebody else's
// entries: unless they manage that area, users only see what they created.
router.get('/:node/:vmid/exposure', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.ipManagement.read'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  try {
    const { userId, isAdmin } = req.session;
    const may = async (permission: string) => isAdmin || await userHasPermission(userId, permission);
    const [allForwards, allSites, allPublicIps] = await Promise.all([
      may('can_manage_firewalls'), may('can_manage_websites'), may('can_manage_public_ips'),
    ]);
    const nodes = nodeLookupCandidates(node);
    const id = Number(vmid);
    const mine = (all: boolean, condition: SQL | undefined, owned: SQL) => (all ? condition : and(condition, owned));

    const assigned = await db.select({
      id: publicIpAssignments.id, address: publicIps.address, privateIp: publicIpAssignments.private_ip, status: publicIpAssignments.status, userId: publicIpAssignments.user_id,
    }).from(publicIpAssignments).innerJoin(publicIps, eq(publicIps.id, publicIpAssignments.public_ip_id))
      .where(and(eq(publicIpAssignments.vmid, id), inArray(publicIpAssignments.node, nodes)))
      .orderBy(asc(publicIps.address));
    const recorded = await db.select({ ip: vmSshConfigs.host }).from(vmSshConfigs)
      .where(and(eq(vmSshConfigs.vmid, id), inArray(vmSshConfigs.node, nodes)));
    const detected = await db.select({ ip: vmDetectedIps.ip }).from(vmDetectedIps)
      .where(and(eq(vmDetectedIps.vmid, id), inArray(vmDetectedIps.node, nodes)));
    const addresses = [...new Set([...recorded.map((r) => r.ip), ...detected.map((r) => r.ip), ...assigned.map((r) => r.privateIp)].filter(Boolean))];

    const portForwards = addresses.length ? await db.select({
      firewallId: managedVips.firewall_id, name: managedVips.vip_name, protocol: managedVips.protocol, externalPort: managedVips.ext_port,
      targetIp: managedVips.mapped_ip, targetPort: managedVips.mapped_port,
      firewallIp: firewalls.external_ip, publicIp: publicIps.address,
    }).from(managedVips)
      .innerJoin(firewalls, eq(firewalls.id, managedVips.firewall_id))
      .leftJoin(publicIps, eq(publicIps.id, managedVips.public_ip_id))
      .where(mine(allForwards, inArray(managedVips.mapped_ip, addresses), eq(managedVips.created_by_user_id, userId)))
      .orderBy(asc(managedVips.ext_port)) : [];
    const websites = addresses.length ? await db.select({
      id: caddySites.id, domain: caddySites.domain, status: caddySites.status, targetIp: caddySites.upstream_host, targetPort: caddySites.upstream_port,
    }).from(caddySites)
      .where(mine(allSites, inArray(caddySites.upstream_host, addresses), eq(caddySites.owner_user_id, userId)))
      .orderBy(asc(caddySites.domain)) : [];

    res.json({
      addresses,
      portForwards: portForwards.map(({ firewallIp, publicIp, ...forward }) => ({ ...forward, externalIp: publicIp || firewallIp || '' })),
      websites,
      publicIps: assigned.filter((row) => allPublicIps || row.userId === userId).map(({ userId: _owner, ...row }) => row),
    });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
