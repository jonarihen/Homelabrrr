import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.ts';
import { vlans, firewalls, firewallVlanSync, managedVips, userVlans } from '../../db/schema/index.ts';
import { createClient } from '../../fortigate.ts';
import { sanitizeError } from '../../utils/sanitize.ts';
import { logAudit } from '../../utils/audit.ts';
import { sendError } from '../../utils/httpError.ts';
import { buildManagedVipAddressName } from '../../utils/vipName.ts';
import { teardownArtifacts } from '../../workflows/runner.ts';
import { visibleVms } from '../../utils/vmDirectory.ts';
import { isArtifactGone } from '../../workflows/engine.ts';
import { deriveSubnet } from '../../workflows/subnet.ts';
import { createPortForward, freeExternalPort } from './portForwardCreate.ts';
import {
  getRootClient,
  getScopedFirewallSyncs,
  getScopedPortForwardTargets,
  normalizePortForwardProtocol,
  parsePortForwardPort,
  portForwardGroupLabel,
  regroupAdjacent,
} from './portForwardHelpers.ts';
import { canManageAllPortForwards, pFirewalls, pPortForwards, pVlans } from './shared.ts';
import { previewSyncSubnet } from './vlanHelpers.ts';

const router = Router();

// One-shot cleanup to the current grouping scheme, then make each group
// contiguous. Root VDOM: only portal-managed port-forward policies, grouped
// per owning user. Lab VDOM: EVERY policy whose source is a synced VLAN
// interface joins that VLAN's group (manual ones included — grouping by
// source interface is the whole point); port-forward legs (srcintf = the
// inter-VDOM link) group per destination VLAN. Relative order WITHIN a group
// is preserved; a policy outside any group can end up crossed by group
// members consolidating past it — review custom deny rules after running.
router.post('/firewalls/:id/regroup-policies', pFirewalls, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });

  try {
    const client = createClient(fw);
    const rootVdom = fw.root_vdom || 'root';
    const labVdom = fw.vdom || 'lab';
    const summary = { rootRelabeled: 0, rootMoved: 0, labRelabeled: 0, labMoved: 0, warnings: [] };

    // ── Root VDOM: port forwards grouped per owning user ─────────────────────
    const managed = await db.select().from(managedVips).where(eq(managedVips.firewall_id, fw.id));
    const desiredRootLabels = new Map(); // policyid → label
    for (const vip of managed) {
      if (!vip.policy_id) continue;
      desiredRootLabels.set(String(vip.policy_id), await portForwardGroupLabel(null, vip.mapped_ip));
    }
    const rootLabelFor = (p) => desiredRootLabels.get(String(p.policyid)) || null;

    const rootResult = await regroupAdjacent(client, rootVdom, rootLabelFor, summary.warnings);
    summary.rootRelabeled = rootResult.relabeled;
    summary.rootMoved = rootResult.moved;

    // ── Lab VDOM: VLAN policies grouped per source interface ─────────────────
    const syncs = await db.select({
      interface_name: firewallVlanSync.interface_name, vlan_name: vlans.name,
    }).from(firewallVlanSync)
      .innerJoin(vlans, eq(vlans.id, firewallVlanSync.vlan_id))
      .where(eq(firewallVlanSync.firewall_id, fw.id));
    const ifaceLabels = new Map(syncs.map((s) => [s.interface_name, `${s.vlan_name} (${s.interface_name})`]));
    const labLabelFor = (p) => {
      const src = (p.srcintf || [])[0]?.name || '';
      const dst = (p.dstintf || [])[0]?.name || '';
      if (ifaceLabels.has(src)) return ifaceLabels.get(src);
      // Port-forward legs enter through the inter-VDOM link — group per target VLAN
      if (ifaceLabels.has(dst) && String(p.name || '').startsWith('PF: ')) return `Port Forwarding (${dst})`;
      return null;
    };

    const labResult = await regroupAdjacent(client, labVdom, labLabelFor, summary.warnings);
    summary.labRelabeled = labResult.relabeled;
    summary.labMoved = labResult.moved;

    await logAudit(req, 'admin_regroup_policies', fw.name,
      `root: ${summary.rootRelabeled} relabeled/${summary.rootMoved} moved; lab: ${summary.labRelabeled} relabeled/${summary.labMoved} moved${summary.warnings.length ? `; ${summary.warnings.length} warnings` : ''}`);
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

// Update WAN config (external IP + WAN zone) from the port forwarding page
router.put('/firewalls/:id/wan-config', pFirewalls, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });
  const { externalIp, rootWanZone } = req.body;
  await db.update(firewalls).set({
    external_ip: externalIp ?? fw.external_ip ?? '', root_wan_zone: rootWanZone ?? fw.root_wan_zone ?? 'underlay',
  }).where(eq(firewalls.id, Number(req.params.id)));
  await logAudit(req, 'admin_update_wan_config', fw.name, `extIp=${externalIp} wanZone=${rootWanZone}`);
  res.json({ ok: true });
});

// List all VIPs from root VDOM with managed/unmanaged status
router.get('/firewalls/:id/vips', pPortForwards, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });
  try {
    const { client, rootVdom } = getRootClient(fw);
    const allVips = await client.getVips(rootVdom);
    const unrestricted = await canManageAllPortForwards(req);
    const managedRows = await db.select({ vip_name: managedVips.vip_name, vlan_interface: managedVips.vlan_interface })
      .from(managedVips).where(eq(managedVips.firewall_id, fw.id));
    const managedMap = new Map(managedRows.map(row => [row.vip_name, row]));
    const allowedInterfaces = unrestricted
      ? null
      : new Set((await getScopedFirewallSyncs(req.session.userId, fw.id, false)).map(sync => sync.interface_name));

    // Where a forward leads, for those who may open that VM. A member chooses the
    // address saved for their own VM, so several can claim the same one: show all.
    const reachable = await visibleVms({ userId: req.session.userId, isAdmin: !!req.session.isAdmin });

    const vips = allVips
      .filter(v => {
        if (v.portforward !== 'enable') return false;
        if (unrestricted) return true;
        const managed = managedMap.get(v.name);
        return !!(managed?.vlan_interface && allowedInterfaces.has(managed.vlan_interface));
      })
      .map(v => {
        const managed = managedMap.get(v.name);
        const mappedIp = (v.mappedip || []).map(m => {
          const r = m.range || '';
          return r.includes('-') ? r.split('-')[0] : r;
        }).join(', ');
        return {
          name: v.name,
          extip: v.extip || '',
          extport: v.extport || '',
          mappedip: mappedIp,
          mappedport: v.mappedport || '',
          protocol: v.protocol || 'tcp',
          extintf: v.extintf || 'any',
          managed: !!managed,
          vms: reachable.filter((vm) => vm.addresses.includes(mappedIp))
            .map(({ node, vmid, name, mine, owners }) => ({ node, vmid, name, mine, owners })),
        };
      });
    res.json(vips);
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

// Root VDOM interfaces for destination zone dropdown
router.get('/firewalls/:id/root-interfaces', pFirewalls, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });
  try {
    const { client, rootVdom } = getRootClient(fw);
    const interfaces = await client.getInterfaces(rootVdom);
    const wanZone = fw.root_wan_zone || 'underlay';
    const skipTypes = ['tunnel', 'loopback'];
    const skipNames = ['npu', 'ha', 'mgmt', 'modem', 'ssl.', 'fortilink'];

    const filtered = interfaces
      .filter(i => {
        if (i.name === wanZone) return false; // exclude the WAN interface itself
        if (skipTypes.some(t => (i.type || '').includes(t))) return false;
        if (skipNames.some(s => (i.name || '').toLowerCase().startsWith(s))) return false;
        return true;
      })
      .map(i => ({
        name: i.name,
        type: i.type || '',
        ip: i.ip || '',
        vdom: i.vdom || '',
        description: i.description || i.alias || '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json(filtered);
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

// Root VDOM address objects + groups for source restriction dropdown
router.get('/firewalls/:id/root-addresses', pFirewalls, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });
  try {
    const { client, rootVdom } = getRootClient(fw);
    const [addresses, groups] = await Promise.all([
      client.getAddressObjects(rootVdom),
      client.getAddressGroups(rootVdom),
    ]);
    res.json({
      addresses: addresses.map(a => ({ name: a.name, type: a.type, subnet: a.subnet || '' })),
      groups: groups.map(g => ({ name: g.name, members: (g.member || []).map(m => m.name) })),
    });
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

// VM targets for port forwarding — returns VMs with their SSH IPs, VLAN tags, and resolved interfaces
router.get('/firewalls/:id/vm-targets', pPortForwards, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });
  try {
    const targets = await getScopedPortForwardTargets(req, fw);
    res.json({ targets });
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

// Membership of a VLAN does not make another member's forward yours. On a
// shared VLAN only its creator may remove it: the target address cannot decide,
// because a member chooses the address saved for their own VM.
async function mayRemoveForwardOnVlan(userId: number, firewallId: number, forward: { vlan_interface: string | null; created_by_user_id: number | null }) {
  const holders = await db.select({ userId: userVlans.user_id }).from(userVlans)
    .innerJoin(firewallVlanSync, eq(firewallVlanSync.vlan_id, userVlans.vlan_id))
    .where(and(eq(firewallVlanSync.firewall_id, firewallId), eq(firewallVlanSync.interface_name, forward.vlan_interface || '')));
  return !holders.some((h) => h.userId !== userId) || forward.created_by_user_id === userId;
}

// Create a new port forward (VIP + firewall policy in root VDOM)
router.post('/firewalls/:id/vips', pPortForwards, async (req, res) => {
  try {
    res.json(await createPortForward(req, Number(req.params.id), req.body));
  } catch (err) {
    if (err.blocked) return res.status(err.status).json({ error: err.message, blocked: err.blocked });
    sendError(res, err);
  }
});

// A free outside port for a service on the shared address.
router.get('/firewalls/:id/free-port', pPortForwards, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });
  const protocol = normalizePortForwardProtocol(req.query.protocol);
  const port = parsePortForwardPort(req.query.port);
  if (!protocol || !port) return res.status(400).json({ error: 'port and protocol are required' });
  res.json({ port: await freeExternalPort(fw, protocol, port) });
});

// Delete a managed port forward (VIP + policy)
router.delete('/firewalls/:id/vips/:name', pPortForwards, async (req, res) => {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, Number(req.params.id))).limit(1))[0];
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });

  const vipName = req.params.name;
  const [managed] = await db.select().from(managedVips)
    .where(and(eq(managedVips.firewall_id, fw.id), eq(managedVips.vip_name, vipName))).limit(1);
  if (!managed) {
    return res.status(403).json({ error: 'Cannot delete unmanaged VIPs. This was not created through Homelabrrr.' });
  }
  if (!await canManageAllPortForwards(req)) {
    const allowedInterfaces = new Set((await getScopedFirewallSyncs(req.session.userId, fw.id, false)).map(sync => sync.interface_name));
    if (!managed.vlan_interface || !allowedInterfaces.has(managed.vlan_interface)) {
      return res.status(403).json({ error: 'You do not have access to this port forward' });
    }
    if (!await mayRemoveForwardOnVlan(req.session.userId, fw.id, managed)) {
      return res.status(403).json({ error: 'This forward is on a shared VLAN and someone else created it — ask an administrator' });
    }
  }

  try {
    const { client, rootVdom } = getRootClient(fw);

    if (managed.artifacts) {
      const teardownRes = await teardownArtifacts(client, managed.artifacts);
      if (teardownRes.errors && teardownRes.errors.length > 0) {
        console.warn(`[vip-delete] Teardown incomplete for VIP ${vipName} on ${fw.name}:`, teardownRes.errors);
        await logAudit(
          req,
          'admin_delete_port_forward_failed',
          vipName,
          `Firewall ${fw.name} teardown failed: ${teardownRes.errors.join('; ')}`
        );
        return res.status(502).json({
          error: `Failed to remove port forward from firewall: ${teardownRes.errors.map(sanitizeError).join('; ')}`,
          errors: teardownRes.errors.map(sanitizeError),
          details: teardownRes.errors.map(sanitizeError),
        });
      }
    } else {
      // Legacy row (created before the workflow engine) — original delete path.
      // Delete lab VDOM policy first
      if (managed.lab_policy_id) {
        const labVdom = fw.vdom || 'lab';
        try { await client.deletePolicy(managed.lab_policy_id, labVdom); }
        catch (e) { console.warn(`[vip-delete] Lab policy ${managed.lab_policy_id} delete warning:`, e.message); }
      }

      // Delete root VDOM policy (VIP can't be deleted while referenced by a policy)
      if (managed.policy_id) {
        try { await client.deletePolicy(managed.policy_id, rootVdom); }
        catch (e) { console.warn(`[vip-delete] Policy ${managed.policy_id} delete warning:`, e.message); }
      }

      // Also search for any other policies referencing this VIP (stale ID safety)
      try {
        const policies = await client.getPolicies(rootVdom);
        const refs = policies.filter(p =>
          (p.dstaddr || []).some(a => a.name === vipName) &&
          String(p.policyid) !== String(managed.policy_id)
        );
        for (const p of refs) {
          try { await client.deletePolicy(p.policyid, rootVdom); }
          catch (e) { console.warn(`[vip-delete] Extra policy ${p.policyid} warning:`, e.message); }
        }
      } catch (e) { console.warn(`[vip-delete] Policy search warning:`, e.message); }

      // Delete VIP — already gone upstream counts as deleted, so a stale record can be cleared.
      try { await client.deleteVip(vipName, rootVdom); }
      catch (e) { if (!isArtifactGone(e)) throw e; }

      if (managed.service_name) {
        try {
          await client.deleteServiceObject(managed.service_name, rootVdom);
        } catch (e) {
          console.warn(`[vip-delete] Service ${managed.service_name} warning:`, e.message);
        }
        if (managed.vlan_interface) {
          const labVdom = fw.vdom || 'lab';
          try {
            await client.deleteServiceObject(managed.service_name, labVdom);
          } catch (e) {
            console.warn(`[vip-delete] Lab service ${managed.service_name} warning:`, e.message);
          }
        }
      }

      if (managed.vlan_interface) {
        const labVdom = fw.vdom || 'lab';
        const labAddressName = buildManagedVipAddressName(managed.vip_name, managed.mapped_ip);
        try {
          await client.deleteAddressObject(labAddressName, labVdom);
        } catch (e) {
          console.warn(`[vip-delete] Lab address ${labAddressName} warning:`, e.message);
        }
      }
    }

    // Remove from DB
    await db.delete(managedVips).where(and(eq(managedVips.firewall_id, fw.id), eq(managedVips.vip_name, vipName)));

    await logAudit(req, 'admin_delete_port_forward', vipName, `Firewall: ${fw.name}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

// Helper: compute subnet for a VLAN tag (optionally on a given firewall's scheme)
router.get('/vlans/subnet/:tag', pVlans, async (req, res) => {
  const tag = parseInt(req.params.tag);
  if (!deriveSubnet(tag, {})) return res.status(400).json({ error: 'Invalid tag for auto IP scheme' });
  if (req.query.firewallId === undefined) return res.json(deriveSubnet(tag, {}));
  // With ?firewallId=: what a sync to that firewall would provision and record.
  const firewallId = Number(req.query.firewallId);
  if (!Number.isInteger(firewallId) || firewallId <= 0) return res.status(400).json({ error: 'Invalid firewallId' });
  const [fw] = await db.select().from(firewalls).where(eq(firewalls.id, firewallId)).limit(1);
  if (!fw) return res.status(404).json({ error: 'Firewall not found' });
  try {
    const subnet = await previewSyncSubnet(fw, tag);
    if (!subnet) return res.status(400).json({ error: 'Invalid tag for this firewall\'s IP scheme' });
    res.json(subnet);
  } catch (err) {
    res.status(500).json({ error: sanitizeError(err.message) });
  }
});

export default router;
