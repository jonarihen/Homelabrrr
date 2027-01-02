// Making a port forward, used by the Port forwarding page and when a member's
// request for one is approved.
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.ts';
import { firewalls, managedVips, publicIpAssignments, publicIpPools, publicIps } from '../../db/schema/index.ts';
import { explicitlyAssignedAddresses } from '../../services/sshTargetPolicy.ts';
import { logAudit } from '../../utils/audit.ts';
import { httpError } from '../../utils/httpError.ts';
import { findPortConflict, portConflictMessage, suggestExternalPort } from '../../utils/portEndpoints.ts';
import { blockedErrorText, blockedStatus } from '../../utils/portForwardTargets.ts';
import { checkPublicIpUsage, describeAssignmentProvisioning } from '../../utils/publicIpAccess.ts';
import { normalizeIpv4 } from '../../utils/publicIpPools.ts';
import { sanitizeError } from '../../utils/sanitize.ts';
import { sshAddressAllowed } from '../../utils/sshTargetAuthorization.ts';
import { buildManagedVipAddressName, buildManagedVipServiceName, PORT_FORWARD_NAME_MAX, shortenVipName } from '../../utils/vipName.ts';
import { userVlanCidrs } from '../../utils/vlanSubnets.ts';
import { buildFirewallContext, ProvisioningTargetGoneError, runBundle } from '../../workflows/runner.ts';
import { getWorkflowBundle } from '../../workflows/store.ts';
import {
  buildPortSpecificCustomVipName,
  getRootClient,
  getScopedPortForwardTargets,
  joinSequenceGroup,
  managedVipAddressMatches,
  managedVipServiceMatches,
  normalizePortForwardProtocol,
  parsePortForwardPort,
  portForwardGroupLabel,
} from './portForwardHelpers.ts';
import { canManageAllPortForwards } from './shared.ts';
import { insertForwardIfVlanSynced, trackProvisioned } from './vlanHelpers.ts';

const DEFAULT_RESERVED_PORTS = '22,23,25,53,80,161,443,500,541,3389,4443,4500,8006,8010,8181,8443,10443';
function reservedExternalPorts(): Set<number> {
  return new Set(String(process.env.PORT_FORWARD_RESERVED_PORTS || DEFAULT_RESERVED_PORTS)
    .split(',').map((p) => Number.parseInt(p.trim(), 10)).filter(Number.isInteger));
}

// The outside ports in use, as the portal recorded them.
async function managedEndpoints(fw) {
  return (await db.select({
    vip_name: managedVips.vip_name, protocol: managedVips.protocol, ext_port: managedVips.ext_port,
    public_ip_id: managedVips.public_ip_id, public_address: publicIps.address,
  }).from(managedVips)
    .leftJoin(publicIps, eq(publicIps.id, managedVips.public_ip_id))
    .where(eq(managedVips.firewall_id, fw.id))).map(row => ({
    firewallId: fw.id,
    publicIpId: row.public_ip_id,
    // A NULL public_ip_id still means the default WAN endpoint.
    address: row.public_address || (row.public_ip_id ? '' : (fw.external_ip || '')),
    protocol: row.protocol,
    port: row.ext_port,
    label: row.vip_name,
  }));
}

// And as the firewall has them. A VIP whose extip cannot be read as an address (or
// is the catch-all 0.0.0.0) is attributed to the default WAN endpoint, which is where
// such a rule actually listens — that keeps the legacy check as strict as it was.
async function liveEndpoints(fw, client, rootVdom) {
  return (await client.getVips(rootVdom))
    .filter(v => v.portforward === 'enable')
    .map(v => {
      const extip = normalizeIpv4(v.extip);
      return {
        firewallId: fw.id,
        address: !extip || extip === '0.0.0.0' ? (fw.external_ip || '') : extip,
        protocol: v.protocol || 'tcp',
        port: v.extport,
        label: v.name,
      };
    });
}

/** A free port on the firewall's shared address, as close to the service's own as possible. */
export async function freeExternalPort(fw, protocol: string, port: number): Promise<number | null> {
  const { client, rootVdom } = getRootClient(fw);
  // Creating checks again, so a firewall that does not answer only makes this a guess.
  const inUse = [...await managedEndpoints(fw), ...await liveEndpoints(fw, client, rootVdom).catch(() => [])];
  const isTaken = (candidate: number) => !!findPortConflict(inUse, { firewallId: fw.id, address: fw.external_ip || '', protocol, port: candidate });
  return suggestExternalPort(port, isTaken, reservedExternalPorts());
}

/**
 * Create a port forward: the objects on the firewall through its workflow, and the
 * portal's own record. Refusals are httpErrors for the person who asked; `req` decides
 * what they may publish. `onBehalfOf` is the member whose request is being granted:
 * the address then has to be the VM's as far as that member is concerned too, and the
 * forward is recorded as theirs.
 */
export async function createPortForward(req, firewallId: number, body, { onBehalfOf = null }: { onBehalfOf?: number | null } = {}) {
  const fw = (await db.select().from(firewalls).where(eq(firewalls.id, firewallId)).limit(1))[0];
  if (!fw) throw httpError(404, 'Firewall not found');

  let { name, protocol = 'tcp', extPort, mappedIp, mappedPort, dstInterface, vlanInterface, srcAddresses = ['all'] } = body;
  const { node, vmid } = body;
  // Which public endpoint to publish on. Omitted / null keeps the historical
  // behavior: the firewall's default WAN address. Only the *id* is accepted —
  // the address, interface and gateway are always resolved server-side from the
  // stored pool, never taken from the client.
  const publicIpId = (body.publicIpId ?? body.public_ip_id ?? null) || null; // '' is the default address too
  const unrestricted = await canManageAllPortForwards(req);
  protocol = normalizePortForwardProtocol(protocol);
  extPort = parsePortForwardPort(extPort);
  mappedPort = parsePortForwardPort(mappedPort);
  name = String(name || '').trim();

  if (!protocol) {
    throw httpError(400, 'protocol must be tcp or udp');
  }
  if (!name || !extPort || !mappedPort) {
    throw httpError(400, 'name, extPort, and mappedPort are required; ports must be between 1 and 65535');
  }
  // A forward takes precedence over the firewall's own services on the shared
  // address, so restricted users may not claim management or well-known ports
  // there. A dedicated public address of their own is unaffected.
  if (!unrestricted && publicIpId === null && reservedExternalPorts().has(extPort)) {
    throw httpError(409, `External port ${extPort} is reserved on the shared address — choose another`);
  }
  name = buildPortSpecificCustomVipName(name, protocol, mappedPort);
  // Enforce FortiGate's object-name limit server-side, even if a client submits
  // an overlong name. Bounded to PORT_FORWARD_NAME_MAX (not 35) so the derived
  // "PF: <name>" policy name also stays within the 35-char cap. Matches the
  // frontend preview (frontend/src/utils/vipName.js) exactly.
  name = shortenVipName(name, PORT_FORWARD_NAME_MAX);

  const serviceName = buildManagedVipServiceName(name, protocol, mappedPort);
  let policyId = null;
  let labPolicyId = null;
  let labAddressName = '';

  try {
    if (!unrestricted || onBehalfOf) {
      if (!node || !vmid) {
        throw httpError(400, 'node and vmid are required for scoped port forwards');
      }

      const targets = await getScopedPortForwardTargets(req, fw);
      const target = targets.find(t => (t.nodeRef || t.node) === node && String(t.vmid) === String(vmid));
      if (!target) {
        throw httpError(403, 'You can only create port forwards for VMs assigned to you');
      }
      // Report the specific missing prerequisite rather than a generic "not on a
      // VLAN you can publish through" — the user cannot act on the generic one.
      if (!target.eligible) {
        const blocked = target.blocked;
        throw Object.assign(
          httpError(blockedStatus(blocked), blockedErrorText(blocked) || 'This VM is not on a VLAN you can publish through this firewall'),
          { blocked: blocked || null },
        );
      }

      if (onBehalfOf && target.ipSource === 'ssh_config' && !sshAddressAllowed(target.ip, {
        networks: await userVlanCidrs(db, onBehalfOf), exactAddresses: await explicitlyAssignedAddresses(onBehalfOf, node, vmid, fw.id),
      })) {
        throw httpError(409, `${target.ip} was saved for this VM by hand and is not in a network of the person who asked. Reserve an address for the VM first.`);
      }

      mappedIp = target.ip;
      dstInterface = target.dstInterface;
      vlanInterface = target.vlanInterface;
      srcAddresses = ['all'];
    }

    if (!mappedIp || !dstInterface) {
      throw httpError(400, 'mappedIp and dstInterface are required');
    }

    const [duplicateMappedPort] = await db.select({ vip_name: managedVips.vip_name }).from(managedVips)
      .where(and(eq(managedVips.firewall_id, fw.id), eq(managedVips.mapped_ip, mappedIp),
        eq(managedVips.mapped_port, mappedPort), eq(managedVips.protocol, protocol))).limit(1);
    if (duplicateMappedPort) {
      throw httpError(409, `Internal port ${mappedIp}:${mappedPort}/${protocol.toUpperCase()} is already published by "${duplicateMappedPort.vip_name}"`);
    }

    // Resolve the public endpoint. Everything the firewall needs — the external
    // address and the interface it arrives on — comes out of the stored pool;
    // the request only ever names an id, so a non-admin cannot publish onto an
    // address (or an interface) that was not handed to them.
    let publicIp = null;
    let publicPool = null;
    let publicAssignment = null;
    if (publicIpId !== null && publicIpId !== undefined && publicIpId !== '') {
      publicIp = (await db.select().from(publicIps)
        .where(and(eq(publicIps.id, Number(publicIpId)), eq(publicIps.firewall_id, fw.id))).limit(1))[0] || null;
      publicPool = publicIp ? (await db.select().from(publicIpPools).where(eq(publicIpPools.id, publicIp.pool_id)).limit(1))[0] || null : null;
      publicAssignment = publicIp
        ? (await db.select().from(publicIpAssignments).where(eq(publicIpAssignments.public_ip_id, publicIp.id)).limit(1))[0] || null
        : null;
      const denial = checkPublicIpUsage({
        isAdmin: req.session.isAdmin,
        unrestricted,
        userId: req.session.userId,
        publicIp,
        pool: publicPool,
        assignment: publicAssignment,
        target: { mappedIp, vmid },
      });
      if (denial) throw httpError(denial.status, denial.error);
    }

    const externalIp = publicIp ? publicIp.address : (fw.external_ip || '');
    if (!externalIp) {
      throw httpError(400, 'Firewall has no external IP configured. Set it in WAN config first.');
    }

    labAddressName = vlanInterface ? buildManagedVipAddressName(name, mappedIp) : '';
    const { client, rootVdom } = getRootClient(fw);
    // Inbound traffic for a dedicated address arrives on the pool's transit
    // interface, not on the shared WAN zone.
    const wanZone = publicPool?.external_interface || fw.root_wan_zone || 'underlay';
    const labVdom = fw.vdom || 'lab';

    // Endpoint-aware external-port conflict check. The boundary is
    // firewall + public endpoint + protocol + overlapping port range, so two
    // users may both publish 443/tcp as long as they sit on different public
    // addresses — while two forwards on the SAME address still collide.
    const candidateEndpoint = {
      firewallId: fw.id,
      publicIpId: publicIp?.id ?? null,
      address: externalIp,
      protocol,
      port: extPort,
      label: name,
    };

    // Managed forwards first: the portal's own records give the friendliest
    // error and stay correct even when FortiGate is temporarily unreachable.
    const managedConflict = findPortConflict(await managedEndpoints(fw), candidateEndpoint);
    if (managedConflict) {
      throw httpError(409, portConflictMessage(managedConflict));
    }

    // Then everything live on the box, including VIPs nobody here created.
    const liveConflict = findPortConflict(await liveEndpoints(fw, client, rootVdom), candidateEndpoint);
    if (liveConflict) {
      throw httpError(409, portConflictMessage(liveConflict));
    }

    // Check for duplicate VIP name
    const existingVip = await client.getVip(name, rootVdom);
    if (existingVip) {
      throw httpError(409, `A VIP named "${name}" already exists`);
    }

    const existingService = await client.getServiceObject(serviceName, rootVdom);
    if (existingService && !managedVipServiceMatches(existingService, protocol, mappedPort)) {
      throw httpError(409, `A managed service object named "${serviceName}" already exists with different port settings`);
    }

    if (vlanInterface) {
      const existingLabService = await client.getServiceObject(serviceName, labVdom);
      if (existingLabService && !managedVipServiceMatches(existingLabService, protocol, mappedPort)) {
        throw httpError(409, `A lab VDOM service object named "${serviceName}" already exists with different port settings`);
      }

      const existingLabAddress = await client.getAddressObject(labAddressName, labVdom);
      if (existingLabAddress && !managedVipAddressMatches(existingLabAddress, mappedIp)) {
        throw httpError(409, `A lab VDOM address object named "${labAddressName}" already exists with a different IP`);
      }
    }

    // Object creation (service objects, VIP, and the inbound policy chain) runs
    // through the configurable workflow engine. The seeded default
    // `port_forward_create` workflow reproduces the historical sequence exactly;
    // the engine records each created object and rolls back in reverse on failure.
    const bundle = await getWorkflowBundle(fw.id, 'port_forward_create');
    if (!bundle) throw new Error(`Port-forward workflow is unavailable for firewall ${fw.name}`);
    const context = {
      name,
      protocol,
      externalPort: extPort,
      internalIp: mappedIp,
      internalPort: mappedPort,
      dstInterface,
      vlanInterface: vlanInterface || '',
      srcAddresses,
      serviceName,
      labAddressName,
      externalIp,
      wanZone,
      rootVdom,
      labVdom,
      labSrcInterface: fw.lab_vdom_link || 'lab-root0',
      firewall: buildFirewallContext(fw),
    };
    const { runId, outputs, artifacts } = await runBundle({
      bundle, context, client, firewall: fw,
      subjectType: 'port_forward', subjectId: name, subjectLabel: name,
      requestId: req.requestId || '',
    });
    policyId = outputs.policy_root?.policyId ?? null;
    labPolicyId = outputs.policy_lab?.policyId ?? null;

    // Grouping: one sequence group per owning user in the root VDOM, and the
    // target VLAN's port-forward group in the lab VDOM. The workflow engine
    // appends policies at the bottom with a default label, so park them
    // afterwards — cosmetic, never fails the port forward.
    await joinSequenceGroup(client, policyId, await portForwardGroupLabel(vmid, mappedIp), rootVdom);
    if (vlanInterface) {
      await joinSequenceGroup(client, labPolicyId, `Port Forwarding (${vlanInterface})`, labVdom);
    }

    // Track in DB (with recorded artifacts for artifact-based teardown on delete).
    // artifacts is a jsonb column — pass the object directly.
    await trackProvisioned(client, artifacts, () => insertForwardIfVlanSynced(fw.id, vlanInterface, {
      firewall_id: fw.id, vip_name: name, policy_id: policyId, service_name: serviceName, protocol,
      ext_port: extPort, mapped_ip: mappedIp, mapped_port: mappedPort, dst_interface: dstInterface,
      lab_policy_id: labPolicyId, vlan_interface: vlanInterface || '', artifacts, workflow_run_id: runId,
      public_ip_id: publicIp?.id ?? null, created_by_user_id: onBehalfOf ?? req.session.userId,
    }));

    await logAudit(req, 'admin_create_port_forward', name, `${protocol}/${externalIp}:${extPort} → ${mappedIp}:${mappedPort} via ${dstInterface}/${vlanInterface}`);
    return {
      ok: true, vipName: name, policyId, labPolicyId, serviceName, externalIp,
      publicIpId: publicIp?.id ?? null,
      // A dedicated address only has its inbound VIP built here. The egress
      // path that makes replies leave through the same transit interface is
      // provisioned by a workflow that does not exist yet — say so instead of
      // letting the caller assume the forward is complete.
      publicIpProvisioning: publicAssignment
        ? describeAssignmentProvisioning(publicAssignment.status)
        : null,
    };
  } catch (err) {
    // The engine already rolled back anything it created on failure.
    if (err instanceof ProvisioningTargetGoneError) throw httpError(err.status, sanitizeError(err.message));
    throw err;
  }
}
