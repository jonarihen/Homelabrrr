// Adding a member: what an account gets at once, whether an administrator sets the
// password or the person opens an invite link. Both ways end in createMember(), so
// they cannot drift apart.
import { eq, inArray } from 'drizzle-orm';
import type { DbOrTx } from '../db/client.ts';
import { users, userVlans, vlans, vmAssignments } from '../db/schema/index.ts';
import { isUniqueViolation } from '../db/errors.ts';
import { getAllVMs, getVmInventory } from '../proxmox.ts';
import { findNextAvailableVlanTag, insertNetwork } from '../routes/admin/vlanHelpers.ts';
import { INVITE_PERMISSION_COLUMNS, type MemberVm, type StoredInvitePreset } from '../utils/invites.ts';
import { decodeNodeRef } from '../utils/nodeRef.ts';
import { userHasPermission } from '../utils/permissions.ts';
import { boundedString, canonicalVmid, validateObject, validateVlanTag, ValidationError } from '../utils/validation.ts';
import { sameNode } from '../utils/vmAccess.ts';
import type { Viewer } from '../utils/vmDirectory.ts';
import { syncVmTagsSafe } from '../utils/vmTags.ts';

/** An answer for the person who asked. Thrown inside a transaction, it undoes everything. */
export class MemberError extends Error {
  status: number;
  field: string;
  constructor(status: number, message: string, field = '') {
    super(message);
    this.status = status;
    this.field = field;
  }
}

const MAX_VMS = 100;

/** The VMs in a request, as Proxmox names them now. Templates and VMs that do not exist are refused. */
export async function readMemberVms(value: unknown): Promise<MemberVm[]> {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_VMS) throw new MemberError(400, 'Choose at most 100 VMs', 'vms');
  if (!value.length) return [];
  const live: any[] = await getAllVMs();
  const chosen = value.map((raw) => {
    const vmid = canonicalVmid(raw?.vmid);
    const same = live.filter((entry) => Number(entry.vmid) === vmid);
    // A bare node name counts only while it can mean one VM.
    const bare = same.filter((entry) => entry.node === raw.node);
    const vm = same.find((entry) => entry.nodeRef === raw.node) ?? (bare.length === 1 ? bare[0] : null);
    if (!vm) throw new MemberError(409, `VM ${vmid ?? ''} was not found. Reload the page and choose again`, 'vms');
    if (vm.template) throw new MemberError(400, `${vm.name || `VM ${vmid}`} is a template and cannot belong to a member`, 'vms');
    return { node: vm.nodeRef as string, vmid: vmid!, name: vm.name || `VM ${vmid}` };
  });
  return [...new Map(chosen.map((vm) => [`${vm.node}/${vm.vmid}`, vm])).values()];
}

export interface NewNetwork { name: string; tag: number | null }

/** The network to create along with the member. Only an administrator chooses its tag. */
export async function readNewNetwork(value: unknown, { userId, isAdmin }: Viewer): Promise<NewNetwork | null> {
  if (value === undefined || value === null) return null;
  if (!isAdmin && !await userHasPermission(userId, 'can_manage_vlans')) throw new MemberError(403, 'You may not create networks. Choose an existing one', 'newNetwork');
  try {
    const { name, tag } = validateObject<Record<string, unknown>>(value, { fields: ['name', 'tag'], required: ['name'] });
    return {
      name: boundedString(name, { field: 'The name of the network', min: 1, max: 64 }),
      tag: isAdmin && tag !== undefined && tag !== null && tag !== '' ? validateVlanTag(tag, 'The tag of the network') : null,
    };
  } catch (err) {
    if (err instanceof ValidationError) throw new MemberError(400, err.message, 'newNetwork');
    throw err;
  }
}

/** Creates the network inside the transaction that creates the account or the link. */
export async function createMemberNetwork(tx: DbOrTx, viewer: Viewer, { name, tag }: NewNetwork) {
  const chosen = tag ?? await findNextAvailableVlanTag(tx);
  if (!chosen) throw new MemberError(409, 'No network tag is free in the ranges of the firewalls', 'newNetwork');
  try {
    return await insertNetwork(tx, viewer, { name, tag: chosen });
  } catch (err) {
    if (isUniqueViolation(err)) throw new MemberError(409, `Tag ${chosen} belongs to another network. Choose another one`, 'newNetwork');
    throw err;
  }
}

/** Whose VM it is, or null while it is nobody's. */
async function ownerOf(tx: DbOrTx, vm: MemberVm): Promise<string | null> {
  const rows = await tx.select({ name: users.username, node: vmAssignments.node }).from(vmAssignments).innerJoin(users, eq(users.id, vmAssignments.user_id)).where(eq(vmAssignments.vmid, vm.vmid));
  return rows.find((row) => sameNode(row.node, vm.node))?.name ?? null;
}

const taken = (vm: MemberVm, owner: string | null) => new MemberError(409, `${vm.name} belongs to ${owner || 'somebody else'} now. Nothing was created. Reload the page and choose again`, 'vms');

/** Refuses a VM that belongs to somebody, when a link is made. */
export async function assertVmsFree(tx: DbOrTx, vms: MemberVm[]) {
  for (const vm of vms) {
    const owner = await ownerOf(tx, vm);
    if (owner) throw taken(vm, owner);
  }
}

/**
 * Creates the account with exactly what the preset gives, inside the caller's
 * transaction. Returns the new row and the VMs handed over. A VM that somebody got in
 * between, or a network deleted, undoes everything. With `onTaken`, which is told of
 * such a VM, it is left out: an invited person gets their account all the same.
 */
export async function createMember(
  tx: DbOrTx,
  { username, passwordHash, require2fa, preset, onTaken }: { username: string; passwordHash: string; require2fa: boolean; preset: StoredInvitePreset; onTaken?: (vm: MemberVm) => void },
) {
  const values: any = {
    username,
    password: passwordHash,
    is_admin: !!preset.isAdmin,
    role_id: preset.roleId ?? null,
    require_2fa: require2fa,
    max_cores: preset.maxCores ?? null,
    max_memory_gb: preset.maxMemoryGb ?? null,
    max_storage_gb: preset.maxStorageGb ?? null,
  };
  for (const key of INVITE_PERMISSION_COLUMNS) values[key] = !!preset.permissions?.[key];
  const [user] = await tx.insert(users).values(values).returning();
  const userId = user!.id;

  if (preset.vlanIds?.length) {
    const networks = await tx.select({ id: vlans.id }).from(vlans).where(inArray(vlans.id, preset.vlanIds)).for('share');
    // One deleted since the link was made is left out; the rest still counts.
    if (!onTaken && networks.length < preset.vlanIds.length) throw new MemberError(409, 'A chosen network was deleted meanwhile. Nothing was created. Reload the page and choose again', 'vlanIds');
    if (networks.length) await tx.insert(userVlans).values(networks.map(({ id }) => ({ user_id: userId, vlan_id: id }))).onConflictDoNothing();
  }

  const vms: MemberVm[] = [];
  for (const vm of preset.vms || []) {
    const owner = await ownerOf(tx, vm);
    const given = owner ? [] : await tx.insert(vmAssignments).values({ user_id: userId, node: vm.node, vmid: vm.vmid }).onConflictDoNothing().returning({ id: vmAssignments.id });
    if (given.length) vms.push(vm);
    else if (onTaken) onTaken(vm);
    else throw taken(vm, owner);
  }
  return { user: user!, vms };
}

/**
 * The VMs of an invite that still are what they were when the link was made. By then a
 * number can belong to another VM, or the VM can have moved within its cluster. Another
 * cluster can have a VM with the same number and name, so only its own host is asked; if
 * that one does not answer, nobody knows, and the link waits for a better moment.
 */
export async function stillTheSameVms(wanted: MemberVm[] = []): Promise<{ vms: MemberVm[]; gone: MemberVm[] }> {
  const vms: MemberVm[] = [];
  const gone: MemberVm[] = [];
  if (!wanted.length) return { vms, gone };
  const inventory = await getVmInventory();
  for (const vm of wanted) {
    const { hostId } = decodeNodeRef(vm.node);
    const now = inventory.vms.find((entry) => entry.hostId === hostId && Number(entry.vmid) === vm.vmid);
    if (!now && hostId !== null && inventory.unreachable.has(hostId)) {
      throw new MemberError(503, 'The server with your VM cannot be reached right now. Nothing was created, and the link still works. Try again in a few minutes.');
    }
    if (now && !now.template && (now.name || `VM ${vm.vmid}`) === vm.name) vms.push({ ...vm, node: now.nodeRef });
    else gone.push(vm);
  }
  return { vms, gone };
}

/** Writes the new owner on the VMs in Proxmox. Bookkeeping: it never fails the request. */
export async function tagMemberVms(vms: { node: string; vmid: number }[]) {
  for (const vm of vms) await syncVmTagsSafe(vm.node, vm.vmid);
}
