// What to call with an API token, for the page where tokens are made. Which right
// a call needs is never written here: it comes from the rule that is enforced. The
// test checks that every call exists and is not for the browser only.
import { API_TOKEN_SCOPES, WRITE_RULES, requiredScopeForRequest } from './apiTokenScopes.ts';

export const API_CALLS: readonly { method: string; path: string; about: string; body?: object }[] = [
  { method: 'GET', path: '/api/vms', about: 'Your VMs, with state and address. nodeRef and vmid are the :node and :vmid of the other calls.' },
  { method: 'GET', path: '/api/vms/:node/:vmid/status', about: 'One VM: state, load, uptime and lease' },
  { method: 'GET', path: '/api/vms/:node/:vmid/snapshots', about: 'Its snapshots' },
  { method: 'GET', path: '/api/vms/:node/:vmid/backups', about: 'Its backups' },
  { method: 'GET', path: '/api/provision/images', about: 'Images a new VM can be made from' },
  { method: 'GET', path: '/api/provision/status/:id', about: 'How far a new VM is' },
  { method: 'GET', path: '/api/websites/sites', about: 'Your websites' },
  { method: 'GET', path: '/api/portal/status', about: 'Whether the hosts are up, and planned maintenance' },

  { method: 'POST', path: '/api/vms/:node/:vmid/action', about: 'Start, shut down, reboot or stop', body: { action: 'reboot' } },
  { method: 'POST', path: '/api/vms/:node/:vmid/snapshots', about: 'Take a snapshot', body: { name: 'before-upgrade' } },
  { method: 'POST', path: '/api/vms/:node/:vmid/backup', about: 'Make a backup. /backup-storages lists where it can go.', body: { storage: 'backups', mode: 'snapshot' } },
  { method: 'POST', path: '/api/vms/:node/:vmid/lease/renew', about: 'Renew the lease' },
  { method: 'POST', path: '/api/provision/from-image', about: 'Create a VM', body: { imageId: 1, name: 'web-01', cores: 2, memoryGb: 2, diskGb: 20, vlanTag: 20, sshKeyIds: [1] } },
  { method: 'DELETE', path: '/api/vms/:node/:vmid', about: 'Delete a VM and its disks' },

  { method: 'POST', path: '/api/websites/sites', about: 'Publish a website', body: { serverId: 1, domain: 'app.example.com', upstreamHost: '192.0.2.10', upstreamPort: 8080 } },
  { method: 'DELETE', path: '/api/websites/sites/:id', about: 'Take a website offline' },
  { method: 'POST', path: '/api/cloud-images', about: 'Download a cloud image' },
  { method: 'POST', path: '/api/portal/notices', about: 'Write a notice for everyone', body: { title: 'Maintenance', body: 'Friday at 20:00', level: 'info' } },

  { method: 'POST', path: '/api/admin/assignments', about: 'Give somebody a VM', body: { userId: 7, node: '1~pve1', vmid: 101 } },
  { method: 'POST', path: '/api/admin/firewalls/:id/vips', about: 'Forward a port' },
  { method: 'DELETE', path: '/api/admin/assignments/:id', about: 'Take it away again' },
];

const under = (scope: string) => `Changes under ${WRITE_RULES.filter((rule) => rule.scope === scope).map(({ prefix }) => prefix).join(', ')}`;
const RULE: Record<string, string> = {
  read: 'Every GET request',
  'vm:operate': 'Every change that no other right names',
  'infrastructure:write': under('infrastructure:write'),
  admin: `${under('admin')}, and all that the other rights allow`,
};

/** For each right of a token: what it covers, and the calls people ask for most. */
export const apiTokenGuide = () => [...API_TOKEN_SCOPES].map((scope) => ({
  scope,
  rule: RULE[scope],
  calls: API_CALLS.filter((call) => requiredScopeForRequest(call) === scope),
}));
