// Adding a member: what an account gets at once, whether an administrator sets the
// password or the person opens an invite link. Both ways end in createMember(), so
// they cannot drift apart.
import { eq, inArray } from 'drizzle-orm';
import type { DbOrTx } from '../db/client.ts';
import { users, userVlans, vlans, vmAssignments } from '../db/schema/index.ts';
import { isUniqueViolation } from '../db/errors.ts';
import { getAllVMs } from '../proxmox.ts';
import { findNextAvailableVlanTag, insertNetwork } from '../routes/admin/vlanHelpers.ts';
import { INVITE_PERMISSION_COLUMNS, type MemberVm, type StoredInvitePreset } from '../utils/invites.ts';
import { userHasPermission } from '../utils/permissions.ts';
import { boundedString, canonicalVmid, validateObject, validateVlanTag, ValidationError } from '../utils/validation.ts';
import { assignedUnderAnyAlias } from '../utils/vmAccess.ts';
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
    const vm = vmid === null ? null : live.find((entry) => Number(entry.vmid) === vmid && (entry.nodeRef === raw.node || entry.node === raw.node));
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
  if (!await assignedUnderAnyAlias(tx, vm.node, vm.vmid)) return null;
  const [row] = await tx.select({ name: users.username }).from(vmAssignments).innerJoin(users, eq(users.id, vmAssignments.user_id)).where(eq(vmAssignments.vmid, vm.vmid)).limit(1);
  return row?.name || 'somebody else';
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
 * number can belong to another VM, or the VM can have moved to another host.
 */
export async function stillTheSameVms(vms: MemberVm[] = []): Promise<{ vms: MemberVm[]; gone: MemberVm[] }> {
  if (!vms.length) return { vms: [], gone: [] };
  const live: any[] = await getAllVMs();
  const now = vms.map((vm) => live.find((entry) => Number(entry.vmid) === vm.vmid && (entry.name || `VM ${vm.vmid}`) === vm.name && !entry.template));
  return {
    vms: vms.flatMap((vm, i) => (now[i] ? [{ ...vm, node: now[i].nodeRef }] : [])),
    gone: vms.filter((_vm, i) => !now[i]),
  };
}

/** Writes the new owner on the VMs in Proxmox. Bookkeeping: it never fails the request. */
export async function tagMemberVms(vms: { node: string; vmid: number }[]) {
  for (const vm of vms) await syncVmTagsSafe(vm.node, vm.vmid);
}
