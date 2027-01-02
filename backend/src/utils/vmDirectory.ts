// Whose VM it is and which addresses lead to it, with one rule for who is told.
// The VM list, the VM page, port forwarding, the networks and the search all ask
// here, so none of them shows more than another.
import { eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { publicIpAssignments, publicIps, users, vmAssignments, vmDetectedIps, vmSshConfigs } from '../db/schema/index.ts';
import { getAllVMs } from '../proxmox.ts';
import { decodeNodeRef } from './nodeRef.ts';
import { userHasPermission } from './permissions.ts';
import { assignedVmNodes, userSeesAllVms } from './vmAccess.ts';

export interface Viewer { userId: number; isAdmin: boolean }
interface VmRef { node: string; nodeRef?: string; vmid: number | string }
interface Owner { userId: number; username: string }

export interface VisibleVm {
  node: string;
  vmid: number;
  name: string;
  type: string;
  status: string;
  template: boolean;
  hostName: string;
  tags: string[];
  addresses: string[];
  mine: boolean;
  owners?: { name: string; you?: true; id?: number }[];
}

/**
 * Finds the rows that belong to each VM of a list. A row stored under the bare
 * node name counts only while it can mean a single VM.
 */
export function rowsByVm<T extends { node: string | null; vmid: number | null }>(vms: VmRef[], rows: T[]): (vm: VmRef) => T[] {
  const key = (node: string | null, vmid: number | string | null) => `${node}/${vmid}`;
  const bare = (vm: VmRef) => key(decodeNodeRef(vm.nodeRef || vm.node).nodeName, vm.vmid);
  const stored = Map.groupBy(rows, (row) => key(row.node, row.vmid));
  const sameName = Map.groupBy(vms, bare);
  return (vm) => {
    const exact = key(vm.nodeRef || vm.node, vm.vmid);
    const found = stored.get(exact) ?? [];
    return exact === bare(vm) || (sameName.get(bare(vm))?.length ?? 0) > 1 ? found : [...found, ...(stored.get(bare(vm)) ?? [])];
  };
}

/** Every assignment with the name of its owner. */
export function allVmOwners() {
  return db.select({ id: vmAssignments.id, userId: vmAssignments.user_id, username: users.username, node: vmAssignments.node, vmid: vmAssignments.vmid })
    .from(vmAssignments).innerJoin(users, eq(users.id, vmAssignments.user_id)).orderBy(users.username);
}

/**
 * What this person is told about the owners of a VM. Everyone learns whether it is
 * theirs. Names go to those who already see them: who sees every VM, or hands them
 * out. The id, which makes the name a link, goes to those who may open the account.
 */
export async function ownerTeller({ userId, isAdmin }: Viewer) {
  const may = async (...keys: string[]) => isAdmin || await userHasPermission(userId, ...keys);
  const names = await may('see_all_vms', 'can_operate_all_vms', 'can_manage_assignments', 'can_manage_users');
  const links = names && await may('can_manage_users');
  return (owners: Owner[]): Pick<VisibleVm, 'mine' | 'owners'> => ({
    mine: owners.some((owner) => owner.userId === userId),
    ...(names ? {
      owners: owners.map((owner) => ({
        name: owner.username,
        ...(owner.userId === userId ? { you: true as const } : {}),
        ...(links ? { id: owner.userId } : {}),
      })),
    } : {}),
  });
}

/** The VMs this person may open, named and with the addresses the portal knows for them. */
export async function visibleVms(viewer: Viewer): Promise<VisibleVm[]> {
  const { userId, isAdmin } = viewer;
  const live: any[] = await getAllVMs();
  let vms = live;
  if (!await userSeesAllVms(userId, isAdmin)) {
    const assigned = await assignedVmNodes(userId);
    const ofVm = rowsByVm(live, assigned);
    const answered = new Set<unknown>();
    vms = live.filter((vm) => {
      const rows = ofVm(vm);
      rows.forEach((row) => answered.add(row));
      return rows.length > 0;
    });
    // A VM whose host does not answer right now is still theirs.
    vms = [...vms, ...assigned.filter((row) => !answered.has(row)).map(({ node, vmid }) => ({ node, nodeRef: node, vmid }))];
  }
  const [tell, owners, recorded, detected, published, allPublic] = await Promise.all([
    ownerTeller(viewer),
    allVmOwners(),
    db.select({ node: vmSshConfigs.node, vmid: vmSshConfigs.vmid, ip: vmSshConfigs.host }).from(vmSshConfigs),
    db.select({ node: vmDetectedIps.node, vmid: vmDetectedIps.vmid, ip: vmDetectedIps.ip }).from(vmDetectedIps),
    db.select({
      node: publicIpAssignments.node, vmid: publicIpAssignments.vmid, ip: publicIpAssignments.private_ip,
      address: publicIps.address, userId: publicIpAssignments.user_id,
    }).from(publicIpAssignments).innerJoin(publicIps, eq(publicIps.id, publicIpAssignments.public_ip_id)),
    isAdmin || userHasPermission(userId, 'can_manage_public_ips'),
  ]);
  const ownersOf = rowsByVm(vms, owners);
  const recordedOf = rowsByVm(vms, recorded);
  const detectedOf = rowsByVm(vms, detected);
  const publishedOf = rowsByVm(vms, published);
  return vms.map((vm) => {
    const leading = publishedOf(vm);
    const addresses = [...recordedOf(vm), ...detectedOf(vm), ...leading].map((row) => String(row.ip || '').trim());
    for (const row of leading) if (allPublic || row.userId === userId) addresses.push(row.address);
    return {
      node: vm.nodeRef || vm.node,
      vmid: Number(vm.vmid),
      name: vm.name || `VM ${vm.vmid}`,
      type: vm.type || '',
      status: vm.status || '',
      template: !!vm.template,
      hostName: vm.hostName || '',
      tags: String(vm.tags || '').split(/[;,]/).map((tag) => tag.trim()).filter(Boolean),
      addresses: [...new Set(addresses.filter(Boolean))],
      ...tell(ownersOf(vm)),
    };
  });
}
