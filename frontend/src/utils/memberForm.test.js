import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyMember, generatePassword, givenTo, limitsText, mayGive, memberRequest, memberText, memberVms, missingNetworks } from './memberForm.js';

const admin = { id: 1, isAdmin: true };
const manager = { id: 2, permissions: { canManageUsers: true } };
const roles = [{ id: 3, name: 'Member', permissions: ['can_provision'], max_cores: 8, max_memory_gb: 16, max_storage_gb: null }];
const vms = [
  { nodeRef: '1~pve', node: 'pve', vmid: 103, name: 'db-10', assignment: { username: 'maja' } },
  { nodeRef: '1~pve', node: 'pve', vmid: 101, name: 'db-9', assignment: null },
  { nodeRef: '1~pve', node: 'pve', vmid: 102, name: 'api', assignment: null },
  { nodeRef: '1~pve', node: 'pve', vmid: 104, name: 'web', assignment: null },
  { nodeRef: '1~pve', node: 'pve', vmid: 900, name: 'debian', template: 1, assignment: null },
];
const invites = [
  { status: 'open', preset: { username: 'freya', vms: [{ vmid: 102, name: 'api' }] } },
  { status: 'used', preset: { vms: [{ vmid: 104, name: 'web' }] } },
];

test('the free VMs come first, then promised and taken ones with the reason, and no templates', () => {
  assert.deepEqual(memberVms(vms, invites).map((vm) => [vm.name, vm.owner, vm.promised]), [
    ['db-9', '', ''], ['web', '', ''], ['api', '', 'in the open link for freya'], ['db-10', 'maja', ''],
  ]);
});

test('a generated password is long, readable and different every time', () => {
  const password = generatePassword();
  assert.match(password, /^([A-HJ-NP-Za-km-z2-9]{5}-){3}[A-HJ-NP-Za-km-z2-9]{5}$/);
  assert.notEqual(password, generatePassword());
  // Bytes that would favour some letters are thrown away.
  let round = 0;
  const bytes = () => { round += 1; return new Uint8Array(32).fill(round === 1 ? 255 : 0); };
  assert.equal(generatePassword(bytes), 'aaaaa-aaaaa-aaaaa-aaaaa');
});

test('the request holds what was chosen', () => {
  const choices = memberVms(vms, invites);
  const form = { ...emptyMember(), username: ' tobias ', roleId: '3', limits: { maxCores: '4', maxMemoryGb: '', maxStorageGb: '' }, networkIds: [7], newNetwork: { name: 'tobias-lab ', tag: '1012' }, vmKeys: ['1~pve-101', '1~pve-103'], require2fa: true };
  assert.deepEqual(memberRequest(form, admin, choices), {
    username: 'tobias', expiresInDays: '7', roleId: 3, maxCores: '4', maxMemoryGb: '', maxStorageGb: '', vlanIds: [7],
    vms: [{ node: '1~pve', vmid: 101 }], // the other one went to maja meanwhile
    newNetwork: { name: 'tobias-lab', tag: 1012 }, require2fa: true,
  });
  const alone = memberRequest({ ...form, way: 'password', password: 'p', roleId: '', permissions: { can_provision: true }, isAdmin: true }, admin, choices);
  assert.equal(alone.isAdmin, true);
  assert.deepEqual([alone.password, 'permissions' in alone, 'maxCores' in alone, 'expiresInDays' in alone], ['p', false, false, false]);
});

test('a user manager sends nothing they may not give', () => {
  const form = { ...emptyMember(), username: 'tobias', roleId: '3', networkIds: [7], newNetwork: { name: 'x', tag: '9' }, vmKeys: ['1~pve-101'] };
  assert.deepEqual(memberRequest(form, manager, memberVms(vms)), { username: 'tobias', expiresInDays: '7', require2fa: false });
  const direct = memberRequest({ ...form, way: 'password', password: 'p' }, manager, memberVms(vms));
  assert.deepEqual(direct, { username: 'tobias', password: 'p', vlanIds: [7], vms: [{ node: '1~pve', vmid: 101 }], require2fa: false });
  const networker = { ...manager, permissions: { canManageUsers: true, canManageVlans: true } };
  assert.deepEqual(memberRequest({ ...form, way: 'password', password: 'p' }, networker, []).newNetwork, { name: 'x' });
  assert.deepEqual(mayGive(networker, 'link'), { role: false, things: false, newNetwork: false });
});

test('a chosen VM on a network that was not chosen is pointed out', () => {
  const networks = [{ id: 7, name: 'shop' }, { id: 8, name: 'lab' }, { id: 9, name: 'empty' }];
  const usage = { 7: { vms: [{ node: '1~pve', vmid: 101, name: 'db-9' }] }, 8: { vms: [{ node: '1~pve', vmid: 104, name: 'web' }, { node: '1~pve', vmid: 102, name: 'api' }] } };
  const form = { vmKeys: ['1~pve-101', '1~pve-104'], networkIds: [7] };
  assert.deepEqual(missingNetworks(form, networks, usage), [{ id: 8, name: 'lab', vms: ['web'] }]);
  assert.deepEqual(missingNetworks({ ...form, vmKeys: [] }, networks, usage), []);
  assert.deepEqual(missingNetworks(form, networks), []);
});

test('limits come from the person, otherwise from the role', () => {
  assert.equal(limitsText(roles[0], { maxCores: 1, maxMemoryGb: null }), '1 core, 16 GB memory');
  assert.equal(limitsText(null, {}), '');
  assert.equal(limitsText(roles[0], { maxCores: 0 }), '0 cores, 16 GB memory');
});

const preset = { isAdmin: false, role: { id: 3, name: 'Member' }, grantedPermissions: [], quotas: { maxCores: null, maxMemoryGb: null, maxStorageGb: null }, vlans: [{ id: 7, name: 'tobias-lab', tag: 1012 }], vms: [{ vmid: 101, name: 'db-9' }, { vmid: 104, name: 'web' }] };
test('the text says how to get in, what there is and where to start', () => {
  const made = { token: 'abc', expiresAt: '2027-01-09T10:00:00Z', requires2fa: true, preset };
  assert.deepEqual(givenTo(made, roles), [['Role', 'Member'], ['Limits', '8 cores, 16 GB memory'], ['Network', 'tobias-lab'], ['VMs', 'db-9, web'], ['Two-factor sign-in', 'Required']]);
  assert.equal(memberText({ made, way: 'link', username: 'tobias', origin: 'https://portal.example.com', roles }), `Hi tobias,

You have an account on Homelabrrr, the portal for our homelab.

Open this link and choose a password:
https://portal.example.com/invite/abc
It works once, until 9 Jan 2027.

You have:
- Role: Member
- Limits: 8 cores, 16 GB memory
- Network: tobias-lab
- VMs: db-9, web

Where to start:
- First you set up two-factor sign-in. Have an authenticator app ready on your phone.
- Your VMs are under "My VMs". Open one and choose SSH for a terminal in the browser.
- "New VM" makes a VM of your own.`);

  const bare = { username: 'freya', requires2fa: false, preset: { ...preset, role: null, vlans: [], vms: [] } };
  const text = memberText({ made: bare, way: 'password', username: 'freya', password: 'secret', origin: 'https://portal.example.com', roles });
  assert.match(text, /User name: freya\nPassword: secret\n/);
  assert.match(text, /- Role: None, a basic account\n/);
  assert.match(text, /Change the password under "Account"/);
});
