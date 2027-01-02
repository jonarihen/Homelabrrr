// What an administrator can allow a member, alone or through a role. Every form,
// list and review names a permission by what stands here.
export const PERM_GROUPS = [
  {
    label: 'VMs',
    perms: [
      { key: 'see_all_vms', label: 'See all VMs', desc: 'Look at every VM: its state, settings, graphs and list of backups. No power, no console, no changes.' },
      { key: 'can_operate_all_vms', label: 'Operate all VMs', desc: 'Console, SSH, files, power, snapshots, backups, network and hardware of every VM. Whoever has a console on all of them is as good as root on all of them.', danger: true },
      { key: 'can_provision', label: 'Create VMs from templates', desc: 'Also from cloud images.' },
      { key: 'can_create_vms', label: 'Create VMs from scratch', desc: 'Empty, or with an installation disc.' },
      { key: 'can_edit_vm_hardware', label: 'Change VM hardware', desc: 'Processor, memory and disk size of their own VMs.' },
    ],
  },
  {
    label: 'Administration',
    perms: [
      { key: 'can_manage_hosts', label: 'Manage hosts', desc: 'Add, change and remove connections to Proxmox.' },
      { key: 'can_manage_firewalls', label: 'Manage firewalls', desc: 'Set up FortiGate firewalls and find their switches.' },
      { key: 'can_manage_port_forwards', label: 'Manage port forwards', desc: 'Make and delete port forwards to their own VMs and networks.' },
      { key: 'can_manage_vlans', label: 'Manage networks', desc: 'Make, change and delete networks (VLANs), also on the firewalls.' },
      { key: 'can_manage_policies', label: 'Manage network rules', desc: 'Make and delete firewall rules between their own networks.' },
      { key: 'can_manage_templates', label: 'Manage templates', desc: 'Register the templates that new VMs are made from.' },
      { key: 'can_manage_users', label: 'Manage members', desc: 'Add, change and delete accounts. Roles and permissions stay with administrators.' },
      { key: 'can_manage_assignments', label: 'Hand out VMs and networks', desc: 'Decide which VMs and networks a member has.' },
      { key: 'can_view_audit_log', label: 'Read the audit log', desc: 'See who did what in the portal.' },
      { key: 'can_manage_websites', label: 'Manage websites', desc: 'Connect the Caddy web server, see every published website and decide whose it is.' },
      { key: 'can_manage_public_ips', label: 'Manage public addresses', desc: 'Register pools of public IP addresses, reserve them and give them to members.' },
    ],
  },
];

const BY_KEY = new Map(PERM_GROUPS.flatMap((group) => group.perms.map((perm) => [perm.key, perm])));

/** In the order of the forms. What this version does not know comes last, by its key. */
export function namedPermissions(keys) {
  const wanted = new Set(keys);
  return [...[...BY_KEY.values()].filter((perm) => wanted.has(perm.key)), ...[...wanted].filter((key) => !BY_KEY.has(key)).sort().map((key) => ({ key, label: key }))];
}
export const isKnownPerm = (key) => BY_KEY.has(key);
export const permLabel = (key) => BY_KEY.get(key)?.label || key;
/** Needs to be confirmed by typing a name before it is given to somebody. */
export const isDangerPerm = (key) => !!BY_KEY.get(key)?.danger;
