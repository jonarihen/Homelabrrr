// What an administrator can allow one person to do, for the forms that offer it.
export const VM_PERMISSIONS = [
  { key: 'see_all_vms', label: 'View all VMs (read-only)', desc: 'See every VM without individual assignments — status, config, graphs and backup listings only.' },
  { key: 'can_operate_all_vms', label: 'Operate all VMs', desc: 'Console, SSH/SFTP, power, snapshots, backups, VLAN and hardware changes on every VM. Effectively root on the fleet.', danger: true },
  { key: 'can_provision', label: 'Provision VMs', desc: 'Create VMs from templates' },
  { key: 'can_create_vms', label: 'Create VMs', desc: 'Build VMs from scratch or from an ISO' },
];

export const PERM_DEFS = [
  { key: 'can_manage_hosts',       label: 'Manage PVE Hosts',   desc: 'Add, edit, and remove Proxmox hypervisor connections' },
  { key: 'can_manage_firewalls',   label: 'Manage Firewalls',   desc: 'Configure FortiGate firewalls and switch discovery' },
  { key: 'can_manage_port_forwards', label: 'Manage Port Forwards', desc: 'Create and remove scoped WAN port forwards for assigned VMs and VLANs' },
  { key: 'can_manage_vlans',       label: 'Manage VLANs',       desc: 'Create, edit, delete VLANs and sync to firewalls' },
  { key: 'can_manage_policies',    label: 'Manage Policies',    desc: 'Create and remove firewall policies between assigned VLANs' },
  { key: 'can_manage_templates',   label: 'Manage Templates',   desc: 'Register and configure VM provisioning templates' },
  { key: 'can_manage_users',       label: 'Manage Users',       desc: 'Create, edit, delete user accounts and permissions' },
  { key: 'can_manage_assignments', label: 'Manage Assignments', desc: 'Assign VMs and VLANs to users' },
  { key: 'can_view_audit_log',     label: 'View Audit Log',     desc: 'Read the system audit log' },
  { key: 'can_edit_vm_hardware',   label: 'Edit VM Hardware',   desc: 'Change CPU, memory, and disk size on assigned VMs' },
  { key: 'can_manage_websites',    label: 'Manage Websites',    desc: 'Register the Caddy reverse proxy, see all published sites, and assign site ownership' },
  { key: 'can_manage_public_ips',  label: 'Manage Public IPs',  desc: 'Register public IP pools, reserve addresses, and assign dedicated public IPs to users' },
];
