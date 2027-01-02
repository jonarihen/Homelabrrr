// Adding a member: the choices of the form, the request made of them, and the text
// that is sent to the new member. Pure, see components/members/AddMember.jsx.
import { vmIdentityKey } from './nodeRef.js';

// Easy to read out and to type: no 0/O, 1/l/I. Four groups of five, about 115 bits.
const LETTERS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generatePassword(random = (bytes) => crypto.getRandomValues(bytes)) {
  const chars = [];
  while (chars.length < 20) {
    // Bytes past the last full round of the alphabet would favour its first letters.
    for (const byte of random(new Uint8Array(32))) {
      if (byte < 256 - (256 % LETTERS.length) && chars.length < 20) chars.push(LETTERS[byte % LETTERS.length]);
    }
  }
  return chars.join('').match(/.{5}/g).join('-');
}

export const emptyMember = () => ({
  way: 'link', username: '', password: generatePassword(), days: '7', isAdmin: false, roleId: '', permissions: {}, limits: { maxCores: '', maxMemoryGb: '', maxStorageGb: '' },
  networkIds: [], newNetwork: null, vmKeys: [], require2fa: false,
});

/**
 * What this person may hand out. With a link only an administrator gives more than a
 * bare account, because whoever holds a link can use it, its maker included.
 */
export function mayGive(user, way) {
  const isAdmin = !!user?.isAdmin;
  const things = isAdmin || way === 'password';
  return { role: isAdmin, things, newNetwork: things && (isAdmin || !!user?.permissions?.canManageVlans) };
}

/**
 * The VMs to choose from: those of nobody first, then the others with the reason why
 * not. Templates are left out. `invites` are the links that are still open.
 */
export function memberVms(vms, invites = []) {
  const promised = new Map();
  for (const invite of invites) {
    if (invite.status !== 'open') continue;
    for (const vm of invite.preset?.vms || []) promised.set(`${vm.vmid} ${vm.name}`, invite.preset.username);
  }
  const key = (vm) => `${vm.vmid} ${vm.name || `VM ${vm.vmid}`}`;
  return vms.filter((vm) => !vm.template).map((vm) => ({
    key: vmIdentityKey(vm), node: vm.nodeRef || vm.node, vmid: vm.vmid, name: vm.name || `VM ${vm.vmid}`, status: vm.status,
    owner: vm.assignment?.username || '',
    // Not taken yet, but another new member is to get it.
    promised: !vm.assignment && promised.has(key(vm)) ? `in the open link${promised.get(key(vm)) ? ` for ${promised.get(key(vm))}` : ''}` : '',
  })).sort((a, b) => (!!a.owner - !!b.owner) || (!!a.promised - !!b.promised) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/**
 * The networks that chosen VMs are on but that were not chosen. Without them the portal
 * does not let the member connect to the VM. `usage` is GET /api/admin/vlans/usage.
 */
export function missingNetworks({ vmKeys, networkIds }, networks, usage = {}) {
  return networks.filter((network) => !networkIds.includes(network.id))
    .map((network) => ({ id: network.id, name: network.name, vms: (usage[network.id]?.vms || []).filter((vm) => vmKeys.includes(`${vm.node}-${vm.vmid}`)).map((vm) => vm.name) }))
    .filter((network) => network.vms.length);
}

/** The request body. What this person may not give is left out, whatever was chosen before. */
export function memberRequest(form, user, vms) {
  const may = mayGive(user, form.way);
  const chosen = may.things ? vms.filter((vm) => form.vmKeys.includes(vm.key) && !vm.owner).map(({ node, vmid }) => ({ node, vmid })) : [];
  return {
    ...(form.username.trim() || form.way === 'password' ? { username: form.username.trim() } : {}),
    ...(form.way === 'password' ? { password: form.password } : { expiresInDays: form.days }),
    ...(may.role && form.isAdmin ? { isAdmin: true } : {}),
    ...(may.role && !form.isAdmin ? { ...(form.roleId ? { roleId: Number(form.roleId) } : { permissions: form.permissions }), ...form.limits } : {}),
    ...(may.things ? { vlanIds: form.networkIds, vms: chosen } : {}),
    ...(may.newNetwork && form.newNetwork ? { newNetwork: { name: form.newNetwork.name.trim(), ...(user.isAdmin && form.newNetwork.tag !== '' ? { tag: Number(form.newNetwork.tag) } : {}) } } : {}),
    require2fa: form.require2fa,
  };
}

const LIMITS = [['max_cores', 'maxCores', (n) => `${n} ${n === 1 ? 'core' : 'cores'}`], ['max_memory_gb', 'maxMemoryGb', (n) => `${n} GB memory`], ['max_storage_gb', 'maxStorageGb', (n) => `${n} GB storage`]];
/** "8 cores, 16 GB memory", from a person's own limits and those of their role. Empty without limits. */
export function limitsText(role, own = {}) {
  return LIMITS.map(([column, key, say]) => {
    const limit = own[key] ?? role?.[column];
    return limit === null || limit === undefined || limit === '' ? '' : say(Number(limit));
  }).filter(Boolean).join(', ');
}

/** What the account has been given, as [label, text] pairs. `preset` is the server's answer. */
export function givenTo({ preset, requires2fa }, roles) {
  const role = roles.find((entry) => entry.id === preset.role?.id);
  const named = (list) => list.map((entry) => entry.name).join(', ');
  const permissions = preset.grantedPermissions?.length || 0;
  return [
    ['Role', preset.isAdmin ? 'Administrator' : preset.role?.name || (permissions ? `None, ${permissions} ${permissions === 1 ? 'permission' : 'permissions'} of their own` : 'None, a basic account')],
    ['Limits', preset.isAdmin ? '' : limitsText(role, preset.quotas)],
    [preset.vlans.length === 1 ? 'Network' : 'Networks', named(preset.vlans)],
    [preset.vms.length === 1 ? 'VM' : 'VMs', named(preset.vms)],
    ['Two-factor sign-in', requires2fa ? 'Required' : ''],
  ].filter(([, text]) => text);
}

const day = (date) => new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The message for the new member: how to get in, what they have, and where to start. */
export function memberText({ made, way, username, password, origin, roles }) {
  const { preset } = made;
  const role = roles.find((entry) => entry.id === preset.role?.id);
  const may = (key) => preset.isAdmin || role?.permissions.includes(key) || preset.grantedPermissions?.includes(key);
  const given = givenTo(made, roles).filter(([label]) => label !== 'Two-factor sign-in');
  const start = [
    made.requires2fa && 'First you set up two-factor sign-in. Have an authenticator app ready on your phone.',
    preset.vms.length > 0 && 'Your VMs are under "My VMs". Open one and choose SSH for a terminal in the browser.',
    (may('can_provision') || may('can_create_vms')) && '"New VM" makes a VM of your own.',
    way === 'password' && 'Change the password under "Account".',
  ].filter(Boolean);
  return [
    username ? `Hi ${username},` : 'Hi,',
    '',
    'You have an account on Homelabrrr, the portal for our homelab.',
    '',
    ...(way === 'link'
      ? ['Open this link and choose a password:', `${origin}/invite/${made.token}`, `It works once${made.expiresAt ? `, until ${day(made.expiresAt)}` : ''}.`]
      : [`Address: ${origin}`, `User name: ${made.username}`, `Password: ${password}`]),
    '',
    'You have:',
    ...given.map(([label, text]) => `- ${label}: ${text}`),
    ...(start.length ? ['', 'Where to start:', ...start.map((line) => `- ${line}`)] : []),
  ].join('\n');
}
