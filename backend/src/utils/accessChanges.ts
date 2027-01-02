// What changed in what somebody may do and has, in words for them. Pure:
// services/accessNews.ts collects the two states.
import { LIMITS, REQUESTABLE_RIGHTS } from './memberRequests.ts';

export interface Access {
  isAdmin: boolean;
  role: { id: number; name: string } | null;
  rights: Record<string, boolean>;
  limits: Record<string, number | null>; // by the key of LIMITS
  vms: string[]; // "<host>/<vmid>": two hosts can use the same number
  networks: { id: number; name: string }[];
}

/** Every permission, as what one may do with it. */
export const RIGHTS_IN_WORDS: Record<string, string> = {
  ...REQUESTABLE_RIGHTS,
  see_all_vms: 'see all VMs',
  can_operate_all_vms: 'operate all VMs',
  can_manage_hosts: 'manage the Proxmox hosts',
  can_manage_firewalls: 'manage the firewalls',
  can_manage_vlans: 'manage networks',
  can_manage_policies: 'manage network rules',
  can_manage_templates: 'manage templates and images',
  can_manage_users: 'manage users',
  can_manage_assignments: 'give VMs and networks to people',
  can_view_audit_log: 'read the audit log',
  can_manage_websites: 'manage all websites',
  can_manage_public_ips: 'manage public addresses',
};

export function describeChanges(before: Access, after: Access, vmName: (vm: string) => string): string[] {
  const lines: string[] = [];
  if (before.isAdmin !== after.isAdmin) lines.push(after.isAdmin ? 'You are an administrator now.' : 'You are no longer an administrator.');
  // A new name for the same role is no news.
  if (before.role?.id !== after.role?.id) lines.push(after.role ? `Your role is now "${after.role.name}".` : 'You no longer have a role.');
  // Administrators may do everything, whatever their switches and limits say.
  if (!before.isAdmin && !after.isAdmin) {
    const changed = (to: boolean) => Object.keys(RIGHTS_IN_WORDS).filter((key) => !!after.rights[key] === to && !!before.rights[key] !== to).map((key) => RIGHTS_IN_WORDS[key]);
    const gained = changed(true);
    const lost = changed(false);
    if (gained.length) lines.push(`You may now: ${gained.join(', ')}.`);
    if (lost.length) lines.push(`You may no longer: ${lost.join(', ')}.`);
    for (const { key, text } of LIMITS) {
      const now = after.limits[key] ?? null;
      if (now === (before.limits[key] ?? null)) continue;
      lines.push(now === null ? `Your limit of ${text(before.limits[key]!)} is gone.` : `Your limit is now ${text(now)}.`);
    }
  }
  for (const vm of after.vms) if (!before.vms.includes(vm)) lines.push(`${vmName(vm)} is your VM now.`);
  for (const vm of before.vms) if (!after.vms.includes(vm)) lines.push(`${vmName(vm)} is no longer your VM.`);
  const has = (access: Access, id: number) => access.networks.some((network) => network.id === id);
  for (const { id, name } of after.networks) if (!has(before, id)) lines.push(`You can now use the network ${name}.`);
  for (const { id, name } of before.networks) if (!has(after, id)) lines.push(`You can no longer use the network ${name}.`);
  return lines;
}
