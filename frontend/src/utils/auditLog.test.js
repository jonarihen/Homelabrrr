import test from 'node:test';
import assert from 'node:assert/strict';
import { actionChoices, actionLabel, readable, wentWrong } from './auditLog.js';

test('codes read as words, also those nobody has thought of', () => {
  assert.equal(actionLabel('login'), 'Signed in');
  assert.equal(actionLabel('admin_create_port_forward'), 'Port forward created');
  assert.equal(actionLabel('admin_delete_vlan'), 'Network deleted');
  assert.equal(actionLabel('vm_hardware_change'), 'VM hardware changed');
  assert.equal(actionLabel('ssh_key_added'), 'SSH key added');
  assert.equal(actionLabel('vm_schedule_set'), 'VM schedule set');
  assert.equal(actionLabel('website_create_site'), 'Website created');
  assert.equal(actionLabel('2fa_enabled'), 'Two-factor sign-in enabled');
  assert.equal(actionLabel('something_new'), 'Something new');
  assert.equal(actionLabel(undefined), '');
});

test('the choices are in order, and two with the same words can be told apart', () => {
  assert.deepEqual(actionChoices(['vm_delete', 'login', 'login', 'admin_delete_user']), [['admin_delete_user', 'Member deleted'], ['login', 'Signed in'], ['vm_delete', 'VM deleted']]);
  assert.deepEqual(actionChoices(['admin_create_vlan', 'create_vlan']).map(([, label]) => label).sort(), ['Network created (admin_create_vlan)', 'Network created (create_vlan)']);
});

test('a VM is named by its number and node, and other text stays', () => {
  assert.equal(readable('1~pve1/104'), 'VM 104 on pve1');
  assert.equal(readable('networks: 3; VMs: 1~pve/101, 2~node-b/7'), 'networks: 3; VMs: VM 101 on pve, VM 7 on node-b');
  assert.equal(readable('tcp/203.0.113.10:25565 → 10.10.20.31:25565 via vlan1020/vlan1020'), 'tcp/203.0.113.10:25565 → 10.10.20.31:25565 via vlan1020/vlan1020');
  assert.equal(readable(null), '');
});

test('permissions have the names of the forms', () => {
  assert.equal(readable('can_manage_vlans=1'), 'Manage networks: on');
  assert.equal(readable('see_all_vms,can_manage_vlans; cores=8'), 'See all VMs, Manage networks; cores=8');
  assert.equal(readable('can_do_something_new=0'), 'can_do_something_new=0');
});

test('what failed is marked', () => {
  assert.ok(wentWrong({ action: 'login_failed', outcome: 'success' }));
  assert.ok(wentWrong({ action: 'hardware_connection_tested', outcome: 'failure' }));
  for (const outcome of ['denied', 'failed']) assert.ok(wentWrong({ action: 'api_mutation', outcome })); // middleware/mutationAudit.ts
  assert.ok(!wentWrong({ action: 'login', outcome: 'success' }));
  assert.ok(!wentWrong({ action: 'login' }));
});
