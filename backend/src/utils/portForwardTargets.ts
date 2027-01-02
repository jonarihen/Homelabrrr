// Port-forward target eligibility.
//
// A VM can only be published through a firewall when four independent things
// line up: Homelabrrr knows its IP, its NIC carries a VLAN tag, that VLAN has
// been synced to the firewall, and (for non-privileged users) the VLAN is
// assigned to them. Historically each of those was a silent `.filter()` — the
// VM just vanished from the "Target VM" dropdown with no explanation, which is
// the single most-reported "why can't I set this up" case.
//
// This module keeps every accessible VM in the list and annotates it with
// `eligible` plus a structured `blocked` reason instead. It is deliberately
// pure — plain rows in, plain rows out, no db handle and no network — so the
// classification can be unit-tested standalone and so the API route and the
// create path share exactly one definition of "blocked".

import { isIPv4 } from 'node:net';
import { findMatchingLease, normalizeMac } from './detectedIps.ts';
import { decodeNodeRef, nodeLookupCandidates } from './nodeRef.ts';
import { sshAddressAllowed } from './sshTargetAuthorization.ts';

/** Reason codes, listed in the precedence order they are reported in. */
export const BLOCKED_CODES = ['no_ip', 'untagged', 'vlan_not_synced', 'vlan_not_assigned', 'contested_ip', 'untrusted_ip'];

const VM_TYPES = new Set(['qemu', 'lxc']);

function vmKey(vm) {
  return `${vm.nodeRef || vm.node}/${vm.vmid}`;
}

function vmHref(vm) {
  return `/vm/${vm.nodeRef || vm.node}/${vm.vmid}`;
}

/**
 * Human label for a VLAN tag: "office (tag 1001)" when the VLAN is registered
 * in Homelabrrr, "tag 1001" when the NIC carries a tag we know nothing about.
 */
export function vlanLabel(tag, name) {
  const trimmed = String(name || '').trim();
  return trimmed ? `${trimmed} (tag ${tag})` : `tag ${tag}`;
}

/**
 * Resolve a VM's `vm_ssh_configs` row.
 *
 * Rows are keyed by the node value that was current when they were saved, so
 * legacy rows hold a bare Proxmox node name while new ones hold the
 * `<hostId>~<node>` ref. Falling back to the bare key is only safe when that
 * bare `node/vmid` pair is unambiguous across every registered cluster, hence
 * the count over the *full* VM list.
 */
function makeSshLookup(allVms, sshConfigs) {
  const sshMap = new Map(sshConfigs.map((c) => [`${c.node}/${c.vmid}`, c]));
  const rawCounts = new Map();
  for (const vm of allVms) {
    const raw = `${vm.node}/${vm.vmid}`;
    rawCounts.set(raw, (rawCounts.get(raw) || 0) + 1);
  }
  return (vm) => {
    const raw = `${vm.node}/${vm.vmid}`;
    return sshMap.get(vmKey(vm))
      || (rawCounts.get(raw) === 1 ? sshMap.get(raw) : null)
      || null;
  };
}

// Accepts a Map, an array of [key, tag] pairs, an array of { key, vlanTag }
// records, or a plain object — whichever is cheapest for the caller to build.
function toTagMap(value) {
  if (!value) return new Map();
  if (value instanceof Map) return value;
  if (Array.isArray(value)) {
    return new Map(value.map((entry) => (
      Array.isArray(entry) ? entry : [entry.key, entry.vlanTag]
    )));
  }
  return new Map(Object.entries(value));
}

function intOrNull(value) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) ? n : null;
}

function blockedNoIp(vm) {
  return {
    code: 'no_ip',
    short: 'no IP recorded',
    message: 'The portal does not know a confirmed address for this VM yet.',
    action: "Reserve an address for it on the VM's Networking tab.",
    href: `${vmHref(vm)}/networking`,
  };
}

function blockedUntagged(vm) {
  return {
    code: 'untagged',
    short: 'no VLAN tag',
    message: 'The network card of this VM has no VLAN tag, so the firewall has no way to it.',
    action: 'Choose a network for it on its Networking tab.',
    href: vmHref(vm),
  };
}

function blockedVlanNotSynced(label, firewallName, canManageVlans) {
  const fw = String(firewallName || '').trim();
  return {
    code: 'vlan_not_synced',
    short: 'network not on this firewall',
    message: `The network ${label} is not on ${fw ? `the firewall ${fw}` : 'this firewall'} yet.`,
    action: canManageVlans
      ? 'Put it there under Networking → Networks.'
      : 'An administrator has to put it there under Networking → Networks.',
    href: canManageVlans ? '/admin/vlans' : null,
  };
}

function blockedVlanNotAssigned(label) {
  return {
    code: 'vlan_not_assigned',
    short: 'network not assigned to you',
    message: `The network ${label} is not assigned to you.`,
    action: 'Ask an administrator for access to this network.',
    href: null,
  };
}

function blockedContestedIp(vm, ip) {
  return {
    code: 'contested_ip',
    short: 'address also belongs to another VM',
    message: `${ip} is saved for this VM, but the portal knows it for another one.`,
    action: "Reserve an address for it on the VM's Networking tab.",
    href: `${vmHref(vm)}/networking`,
  };
}

function blockedUntrustedIp(vm, ip) {
  return {
    code: 'untrusted_ip',
    short: 'IP outside your networks',
    message: `${ip} is not in a VLAN network or address assigned to you.`,
    action: "Reserve an address for it on the VM's Networking tab.",
    href: `${vmHref(vm)}/networking`,
  };
}

/**
 * The address the firewall's own DHCP server holds for a NIC on
 * `interfaceName`: the reservation first, else the current lease. Both come
 * from the firewall, not from inside the guest, so unlike guest-agent or
 * cloud-init addresses they are a trusted source for a port-forward target.
 * Returns null when the firewall knows nothing for this MAC.
 */
export function dhcpAddressFor({ mac, interfaceName, servers = [], leases = [] }) {
  if (!mac || !interfaceName) return null;
  const server = servers.find((entry) => entry.interface === interfaceName);
  const reserved = (server?.['reserved-address'] || [])
    .find((entry) => entry.ip && normalizeMac(entry.mac) === normalizeMac(mac));
  if (reserved) return { ip: reserved.ip, source: 'dhcp_reservation' };
  // Only a live lease: an expired/released entry's IP may now belong to another guest.
  const lease = findMatchingLease(leases, interfaceName, mac);
  return lease?.ip && lease.status === 'leased' ? { ip: lease.ip, source: 'dhcp_lease' } : null;
}

// Within a cluster a number is one VM, whichever node it runs on now. A claim without
// a host counts for the node of that name.
function isSameVm(vm, claim) {
  const ref = vm.nodeRef || vm.node;
  const [mine, other] = [decodeNodeRef(ref).hostId, decodeNodeRef(claim.node).hostId];
  if (Number(claim.vmid) !== Number(vm.vmid)) return false;
  return mine !== null && other !== null ? mine === other : nodeLookupCandidates(ref).includes(claim.node);
}

/** The addresses the firewall's DHCP has given out, and the card that holds each one. */
export function dhcpHolders(servers = [], leases = []) {
  return [
    ...servers.flatMap((server) => server['reserved-address'] || []),
    ...leases.filter((lease) => lease.status === 'leased'),
  ].filter((entry) => entry.ip && entry.mac).map((entry) => ({ ip: entry.ip, mac: normalizeMac(entry.mac) }));
}

/**
 * Annotate every VM the caller decided the user may see with its port-forward
 * eligibility.
 *
 * Precedence when several prerequisites are missing at once follows the order
 * in `BLOCKED_CODES`: the fact closest to the VM is reported first, so fixing
 * one reason reveals the next. Only one reason is surfaced at a time — a wall
 * of four simultaneous complaints is worse than a single next step.
 *
 * @param {object[]} opts.vms            every VM row from Proxmox (used for the
 *                                       bare-node disambiguation count)
 * @param {string[]|null} opts.accessibleKeys `"<nodeRef>/<vmid>"` keys the user
 *                                       may see; null means "all of them"
 * @param {object[]} opts.sshConfigs     `vm_ssh_configs` rows ({ node, vmid, host, port })
 * @param {Map|Array|object} opts.vlanTags  `"<nodeRef>/<vmid>"` → VLAN tag from net0
 * @param {object[]} opts.vlans          `vlans` rows ({ id, name, tag })
 * @param {object[]} opts.vlanSyncs      `firewall_vlan_sync` rows for THIS firewall,
 *                                       unscoped by user ({ vlan_tag, interface_name })
 * @param {number[]} opts.userVlanTags   VLAN tags assigned to the user
 * @param {boolean} opts.unrestricted    user may manage port forwards firewall-wide
 * @param {boolean} opts.canManageVlans  user may sync VLANs (controls the fix link)
 * @param {string} opts.rootDstInterface root-VDOM link interface for the firewall
 * @param {string} opts.firewallName     used in the vlan_not_synced message
 * @param {Map} opts.dhcpIps             `"<nodeRef>/<vmid>"` → { ip, source } from the
 *                                       firewall's DHCP. Comes first: it is the
 *                                       only source nobody types in
 * @param {object[]} opts.claims         addresses the portal knows, of any VM: { ip, node, vmid }
 * @param {object[]} opts.holders        addresses the firewall gave out: { ip, mac }
 * @param {Map} opts.macs                `"<nodeRef>/<vmid>"` → MAC addresses of its cards
 * @param {string[]|null} opts.trustedNetworks  restricted users: CIDRs they may
 *                                       publish into; null skips the check
 * @param {Map} opts.trustedAddresses    `"<nodeRef>/<vmid>"` → addresses an administrator
 *                                       assigned to the VM; used when DHCP has none
 */
export function buildPortForwardTargets({
  vms = [],
  accessibleKeys = null,
  sshConfigs = [],
  vlanTags = null,
  vlans = [],
  vlanSyncs = [],
  userVlanTags = [],
  unrestricted = false,
  canManageVlans = false,
  rootDstInterface = '',
  firewallName = '',
  dhcpIps = null,
  trustedNetworks = null,
  trustedAddresses = null,
  claims = [],
  holders = [],
  macs = null,
} = {}) {
  const accessible = accessibleKeys ? new Set(accessibleKeys) : null;
  const findSsh = makeSshLookup(vms, sshConfigs);
  const tagMap = toTagMap(vlanTags);

  const vlanNameByTag = new Map();
  for (const v of vlans) {
    const tag = intOrNull(v?.tag);
    if (tag !== null) vlanNameByTag.set(tag, v.name || '');
  }

  const interfaceByTag = new Map();
  for (const s of vlanSyncs) {
    const tag = intOrNull(s?.vlan_tag ?? s?.tag);
    if (tag !== null && s.interface_name) interfaceByTag.set(tag, s.interface_name);
  }

  const assignedTags = new Set();
  for (const t of userVlanTags) {
    const tag = intOrNull(t);
    if (tag !== null) assignedTags.add(tag);
  }

  const targets = [];
  for (const vm of vms) {
    if (!VM_TYPES.has(vm.type)) continue;
    const key = vmKey(vm);
    if (accessible && !accessible.has(key)) continue;

    const ssh = findSsh(vm);
    // The address saved for the console is typed in by whoever operates the VM, so
    // it is only the last resort, and not when it is known for another VM.
    const sshHost = String(ssh?.host || '').trim();
    const dhcp = dhcpIps?.get(key) || null;
    const assigned = trustedAddresses?.get(key)?.[0] || '';
    const ip = dhcp?.ip || assigned || (isIPv4(sshHost) ? sshHost : '');
    const ipSource = dhcp?.source || (assigned ? 'assigned' : ip ? 'ssh_config' : null);
    const contested = ipSource === 'ssh_config' && (
      claims.some((claim) => claim.ip === ip && !isSameVm(vm, claim))
      || holders.some((holder) => holder.ip === ip && !(macs?.get(key) || []).includes(holder.mac)));
    const vlanTag = intOrNull(tagMap.get(key)) || null;
    const vlanName = vlanTag !== null ? (vlanNameByTag.get(vlanTag) || '') : '';
    const syncedInterface = vlanTag !== null ? (interfaceByTag.get(vlanTag) || '') : '';
    const vlanAssigned = vlanTag !== null && assignedTags.has(vlanTag);

    let blocked = null;
    if (!ip) {
      blocked = blockedNoIp(vm);
    } else if (vlanTag === null) {
      blocked = blockedUntagged(vm);
    } else if (!syncedInterface) {
      blocked = blockedVlanNotSynced(vlanLabel(vlanTag, vlanName), firewallName, canManageVlans);
    } else if (!unrestricted && !vlanAssigned) {
      blocked = blockedVlanNotAssigned(vlanLabel(vlanTag, vlanName));
    } else if (contested) {
      blocked = blockedContestedIp(vm, ip);
    } else if (!unrestricted && trustedNetworks && !dhcp
      && !sshAddressAllowed(ip, { networks: trustedNetworks, exactAddresses: trustedAddresses?.get(key) || [] })) {
      // Same trust model as browser SSH (GHSA-fhvj): a restricted user may only
      // publish an address inside their VLAN networks or one an admin assigned.
      // What the firewall gave out on their own VLAN's interface is in there anyway.
      blocked = blockedUntrustedIp(vm, ip);
    }

    // A restricted user must never be handed an interface for a VLAN that is
    // not theirs — the create path re-derives mappedIp/dstInterface from this
    // very row, so leaking it here would be an authorization hole.
    const vlanInterface = (unrestricted || vlanAssigned) ? syncedInterface : '';
    const dstInterface = vlanInterface ? rootDstInterface : '';
    const eligible = !blocked;

    targets.push({
      node: vm.node,
      nodeRef: vm.nodeRef || vm.node,
      vmid: vm.vmid,
      name: vm.name || `VM ${vm.vmid}`,
      status: vm.status,
      type: vm.type,
      ip,
      ipSource,
      sshPort: ssh?.port || 22,
      vlanTag,
      vlanName,
      dstInterface,
      vlanInterface,
      eligible,
      // Privileged users can still pick a VLAN-blocked VM and choose the
      // destination interface by hand, which is how it has always worked.
      overridable: !eligible && unrestricted && !!ip,
      blocked,
    });
  }

  return targets.sort((a, b) => {
    const aPick = a.eligible || a.overridable ? 0 : 1;
    const bPick = b.eligible || b.overridable ? 0 : 1;
    if (aPick !== bPick) return aPick - bPick;
    return a.name.localeCompare(b.name);
  });
}

/** Flatten a blocked reason into the single-line `error` string an API returns. */
export function blockedErrorText(blocked) {
  if (!blocked) return '';
  return [blocked.message, blocked.action].filter(Boolean).join(' ');
}

/** HTTP status for a blocked reason: authorization vs. missing configuration. */
export function blockedStatus(blocked) {
  return ['vlan_not_assigned', 'contested_ip', 'untrusted_ip'].includes(blocked?.code) ? 403 : 400;
}
