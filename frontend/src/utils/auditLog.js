// The audit log in words. The server records a code such as admin_update_role; the
// list of codes grows with every feature, so they are read and not looked up. The
// CSV export keeps the codes.
import { decodeNodeRef } from './nodeRef.js';
import { isKnownPerm, permLabel } from './permissionDefs.js';

const WORDS = {
  '2fa': 'two-factor sign-in', api: 'API', caddy: 'Caddy', cloudinit: 'cloud-init', config: 'settings', ip: 'IP', iso: 'ISO', policies: 'network rules', policy: 'network rule',
  pve: 'Proxmox', quotas: 'limits', sftp: 'SFTP', site: '', ssh: 'SSH', tls: 'TLS', user: 'member', vlan: 'network', vm: 'VM', vms: 'VMs', wan: 'WAN',
};
// What was done stands at the end, in the past: both vm_create and create_vm are "VM created".
const DONE = {
  adjust: 'adjusted', approve: 'approved', assign: 'assigned', cancel: 'cancelled', change: 'changed', clone: 'cloned', create: 'created', decline: 'declined', delete: 'deleted',
  download: 'downloaded', export: 'exported', import: 'imported', migrate: 'moved', regroup: 'regrouped', release: 'released', remove: 'removed', rename: 'renamed', renew: 'renewed',
  reset: 'reset', resize: 'resized', restore: 'restored', retry: 'tried again', revoke: 'revoked', rollback: 'rolled back', schedule: 'scheduled', set: 'set', skip: 'skipped',
  sync: 'synced', test: 'tested', unassign: 'taken away', unlock: 'unlocked', unschedule: 'unscheduled', update: 'changed', withdraw: 'withdrawn',
};
// Where the words of the code alone say too little, or say it oddly.
const WHOLE = {
  login: 'Signed in', login_failed: 'Sign-in failed', api_mutation: 'Request', session_reauthenticated: 'Signed in again to confirm', sessions_revoked_all: 'Signed out everywhere',
  admin_toggle_permission: 'Permission changed', invite_consumed: 'Invite used', vm_action: 'VM power', vm_from_image: 'VM created from an image', vlan_change: 'VM moved to another network',
  request_approve_failed: 'Request could not be approved', vm_migrate_cleanup_source: 'VM removed from its old host', hardware_power_policy_saved: 'Hardware power policy saved',
  admin_sync_vlan_firewall: 'Network set up on a firewall', admin_unsync_vlan_firewall: 'Network removed from a firewall',
};

/** "admin_create_port_forward" → "Port forward created" */
export function actionLabel(action) {
  const code = String(action || '');
  if (WHOLE[code]) return WHOLE[code];
  const words = code.replace(/^admin_/, '').split('_').filter(Boolean);
  const at = DONE[words.at(-1)] ? words.length - 1 : words.findIndex((word, index) => index < 2 && DONE[word]);
  const done = at < 0 ? [] : [DONE[words.splice(at, 1)[0]]];
  const text = [...words.map((word) => WORDS[word] ?? word), ...done].filter(Boolean).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The codes as [code, label] in the order of their labels. Two with the same label get their code as well. */
export function actionChoices(codes) {
  const named = [...new Set(codes)].map((code) => [code, actionLabel(code)]);
  return named.map(([code, label]) => [code, named.some(([other, same]) => other !== code && same === label) ? `${label} (${code})` : label])
    .sort((a, b) => a[1].localeCompare(b[1], 'en'));
}

/** True for what was refused or did not work. */
export const wentWrong = ({ action, outcome }) => (!!outcome && outcome !== 'success') || /_failed$/.test(action);

/** A VM is recorded as "1~pve1/104", a permission as "can_manage_vlans=1". */
export const readable = (text) => String(text ?? '')
  .replace(/(^|[\s,;=(])(\d+~[\w.-]+)\/(\d+)\b/g, (_, before, node, vmid) => `${before}VM ${vmid} on ${decodeNodeRef(node).nodeName}`)
  .replace(/(,?)\b((?:can|see)_[a-z_]+)(?:=([01]))?/g, (all, comma, key, on) => (isKnownPerm(key) ? `${comma && ', '}${permLabel(key)}${on ? `: ${on === '1' ? 'on' : 'off'}` : ''}` : all));
