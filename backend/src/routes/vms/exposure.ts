import { Router } from 'express';
import { and, asc, count, eq, inArray, not, or, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { db } from '../../db/client.ts';
import {
  caddySites, firewalls, managedVips, publicIpAssignments, publicIps, pveHosts, users, vmDetectedIps, vmSshConfigs,
} from '../../db/schema/index.ts';
import { explicitlyAssignedAddresses } from '../../services/sshTargetPolicy.ts';
import { sendError } from '../../utils/httpError.ts';
import { nodeLookupCandidates } from '../../utils/nodeRef.ts';
import { userHasPermission } from '../../utils/permissions.ts';
import { userOwnsVm } from '../../utils/vmAccess.ts';
import { confirmedAddresses } from '../../utils/vmExposure.ts';
import { userVlanCidrs } from '../../utils/vlanSubnets.ts';
import { allowOp } from './shared.ts';

const router = Router();

// ─── What reaches this VM from outside ───────────────────────────────────────
// Port forwards and published sites are recorded by target address, so they are
// matched on the addresses the portal knows for the VM. Those can be wrong: a guest
// can report any address, a member chooses the one saved for their VM, and a freed
// one goes to the next VM. So besides their own entries
//  - people who manage that area see everything;
//  - whoever the VM is assigned to sees what leads to an address that is surely this
//    VM's (utils/vmExposure.ts), except what another member made: that was meant for
//    another VM, and is theirs.
// `complete` is false when something may be missing from the answer, so that the page
// does not call the VM unreachable.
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
    const everything = allForwards && allSites && allPublicIps;
    const nodes = nodeLookupCandidates(node);
    const id = Number(vmid);
    const isThisVm = (table: { vmid: PgColumn; node: PgColumn }) => and(eq(table.vmid, id), inArray(table.node, nodes)) as SQL;

    const assigned = await db.select({
      id: publicIpAssignments.id, address: publicIps.address, privateIp: publicIpAssignments.private_ip, status: publicIpAssignments.status, userId: publicIpAssignments.user_id,
    }).from(publicIpAssignments).innerJoin(publicIps, eq(publicIps.id, publicIpAssignments.public_ip_id))
      .where(isThisVm(publicIpAssignments))
      .orderBy(asc(publicIps.address));
    const recorded = await db.select({ node: vmSshConfigs.node, ip: vmSshConfigs.host }).from(vmSshConfigs).where(isThisVm(vmSshConfigs));
    const detected = await db.select({ node: vmDetectedIps.node, ip: vmDetectedIps.ip, source: vmDetectedIps.source }).from(vmDetectedIps).where(isThisVm(vmDetectedIps));
    const addresses = [...new Set([...recorded.map((r) => r.ip), ...detected.map((r) => r.ip), ...assigned.map((r) => r.privateIp)].filter(Boolean))];

    let confirmed: string[] = [];
    if (!everything && addresses.length && await userOwnsVm(userId, node, vmid)) {
      const others = await Promise.all([
        db.select({ ip: vmSshConfigs.host }).from(vmSshConfigs).where(and(inArray(vmSshConfigs.host, addresses), not(isThisVm(vmSshConfigs)))),
        db.select({ ip: vmDetectedIps.ip }).from(vmDetectedIps).where(and(inArray(vmDetectedIps.ip, addresses), not(isThisVm(vmDetectedIps)))),
        db.select({ ip: publicIpAssignments.private_ip }).from(publicIpAssignments).where(and(inArray(publicIpAssignments.private_ip, addresses), not(isThisVm(publicIpAssignments)))),
      ]);
      // An old row without a host may be about a VM on another host with that node name.
      const [hosts] = await db.select({ count: count() }).from(pveHosts);
      const surely = (row: { node: string }) => hosts.count === 1 || row.node === nodes[0];
      confirmed = confirmedAddresses({
        recorded: recorded.filter(surely).map((r) => r.ip).filter(Boolean), detected: detected.filter(surely),
        granted: await explicitlyAssignedAddresses(userId, node, vmid),
        networks: await userVlanCidrs(db, userId),
        elsewhere: new Set(others.flat().map((r) => r.ip)),
      });
    }

    // What to fetch: everything for a manager, else one's own and what leads to a confirmed address.
    const visible = (all: boolean, target: PgColumn, maker: PgColumn) => and(
      inArray(target, addresses), all ? undefined : or(eq(maker, userId), confirmed.length ? inArray(target, confirmed) : undefined),
    );
    const forwards = addresses.length ? await db.select({
      firewallId: managedVips.firewall_id, name: managedVips.vip_name, protocol: managedVips.protocol, externalPort: managedVips.ext_port,
      targetIp: managedVips.mapped_ip, targetPort: managedVips.mapped_port, maker: managedVips.created_by_user_id,
      firewallIp: firewalls.external_ip, publicIp: publicIps.address,
    }).from(managedVips)
      .innerJoin(firewalls, eq(firewalls.id, managedVips.firewall_id))
      .leftJoin(publicIps, eq(publicIps.id, managedVips.public_ip_id))
      .where(visible(allForwards, managedVips.mapped_ip, managedVips.created_by_user_id))
      .orderBy(asc(managedVips.ext_port)) : [];
    const sites = addresses.length ? await db.select({
      id: caddySites.id, domain: caddySites.domain, status: caddySites.status, targetIp: caddySites.upstream_host, targetPort: caddySites.upstream_port, maker: caddySites.owner_user_id,
    }).from(caddySites)
      .where(visible(allSites, caddySites.upstream_host, caddySites.owner_user_id))
      .orderBy(asc(caddySites.domain)) : [];

    // Members who have nothing to do with this VM, among those who made these entries.
    const strangers = async (rows: { maker: number | null }[], permission: string) => {
      const makers = [...new Set(rows.map((row) => row.maker))].filter((maker) => maker !== null && maker !== userId) as number[];
      // One whose account is gone has nothing left to keep to themselves.
      const existing = makers.length ? await db.select({ id: users.id }).from(users).where(inArray(users.id, makers)) : [];
      const managers = await Promise.all(existing.map((maker) => userHasPermission(maker.id, permission)));
      return new Set<number | null>(existing.filter((_maker, i) => !managers[i]).map((maker) => maker.id));
    };
    const forwardStrangers = allForwards ? new Set() : await strangers(forwards, 'can_manage_firewalls');
    const siteStrangers = allSites ? new Set() : await strangers(sites, 'can_manage_websites');
    const mayShowIp = (row: { userId: number; privateIp: string }) => allPublicIps || row.userId === userId || confirmed.includes(row.privateIp);

    res.json({
      addresses,
      portForwards: forwards.filter((row) => !forwardStrangers.has(row.maker))
        .map(({ firewallIp, publicIp, maker: _maker, ...forward }) => ({ ...forward, externalIp: publicIp || firewallIp || '' })),
      websites: sites.filter((row) => !siteStrangers.has(row.maker)).map(({ maker: _maker, ...site }) => site),
      publicIps: assigned.filter(mayShowIp).map(({ userId: _owner, ...row }) => row),
      // Never depends on what an unconfirmed address leads to, or asking would tell.
      complete: addresses.length > 0 && (everything || (confirmed.length === addresses.length && !forwardStrangers.size && !siteStrangers.size)),
    });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
