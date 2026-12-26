import { db } from '../db/client.ts';
import { assertUserQuota } from './quota.ts';
import { checkVlanAssignment } from './vlanAccess.ts';
import { httpError } from './httpError.ts';
import { getBackupConfig, getGuestType, getLXCConfig, getSnapshotConfig, getVMConfigCurrent } from '../proxmox.ts';

// A restore or rollback replaces the VM's configuration with an older one. That
// older one may sit on a VLAN the user has since lost, or be larger than their
// quota now allows, so it is checked before the task is submitted. Admins are
// not restricted.

interface Nic { bridge: string; tag: string }

function nicsOf(config: Record<string, unknown>): Nic[] {
  return Object.entries(config)
    .filter(([key, value]) => /^net\d+$/.test(key) && typeof value === 'string')
    .map(([, value]) => {
      const options = new Map(String(value).split(',').map((part) => part.split('=') as [string, string]));
      return { bridge: options.get('bridge') || '', tag: options.get('tag') || '' };
    });
}

const sizeOf = (config: Record<string, unknown>) => ({
  cores: (Number(config.sockets) || 1) * (Number(config.cores) || 1),
  memoryMb: Number(String(config.memory ?? '').match(/(?:^|current=)(\d+)/)?.[1]) || 0,
});

// Proxmox returns an archived config as the text of the .conf file.
export function parseConfigText(text: string): Record<string, string> {
  const config: Record<string, string> = {};
  for (const line of String(text || '').split('\n')) {
    if (line.startsWith('[')) break; // snapshot sections are not applied on restore
    const match = line.match(/^([a-z0-9]+):\s*(.*?)\s*$/i);
    if (match) config[match[1]] = match[2];
  }
  return config;
}

async function assertConfigAllowed(userId: number, current: Record<string, unknown>, restored: Record<string, unknown>) {
  const present = nicsOf(current);
  // Members are placed on the default bridge; keep to the bridges the VM is on.
  const bridges = present.length ? present.map((nic) => nic.bridge) : ['vmbr0'];
  for (const nic of nicsOf(restored)) {
    // A network the VM is on right now stays allowed.
    if (present.some((now) => now.bridge === nic.bridge && now.tag === nic.tag)) continue;
    const refusal = await checkVlanAssignment(db, { userId, isAdmin: false, vlanTag: nic.tag || null });
    if (refusal || !bridges.includes(nic.bridge)) {
      throw httpError(409, 'That version puts the VM on a network you are no longer assigned to — ask an administrator to restore it');
    }
  }
  const was = sizeOf(current);
  const becomes = sizeOf(restored);
  const addCores = Math.max(0, becomes.cores - was.cores);
  const addMemoryMb = Math.max(0, becomes.memoryMb - was.memoryMb);
  if (addCores || addMemoryMb) await assertUserQuota(userId, { addCores, addMemoryMb });
}

// Reading the old configuration must succeed: without it nothing can be checked,
// so the action is refused rather than assumed safe.
async function readConfig<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch {
    throw httpError(409, 'The configuration in that version could not be read, so it cannot be checked — ask an administrator');
  }
}

// The running configuration of the guest being overwritten.
function currentConfig(node: string, vmid: string, vmtype: string) {
  return vmtype === 'lxc' ? getLXCConfig(node, vmid) : getVMConfigCurrent(node, vmid);
}

// `existingType` is null when the restore creates the guest: there is then no
// network to carry over, so every NIC has to pass the VLAN check.
export async function assertRestoreAllowed(userId: number, node: string, vmid: string, volid: string, existingType: string | null) {
  const current = existingType ? await readConfig(() => currentConfig(node, vmid, existingType)) : {};
  const restored = parseConfigText(await readConfig(() => getBackupConfig(node, volid)));
  await assertConfigAllowed(userId, current, restored);
}

export async function assertRollbackAllowed(userId: number, node: string, vmid: string, snapname: string) {
  const vmtype = (await getGuestType(node, vmid)) || 'qemu';
  const current = await readConfig(() => currentConfig(node, vmid, vmtype));
  const restored = await readConfig(() => getSnapshotConfig(node, vmid, vmtype, snapname));
  await assertConfigAllowed(userId, current, restored as Record<string, unknown>);
}
