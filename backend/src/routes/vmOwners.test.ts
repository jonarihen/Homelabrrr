// Who is told whose VM it is: in the list, on the VM and on a port forward.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { fakeHttps } from '../testUtils/fakeHttps.ts';
import { firewalls, firewallVlanSync, managedVips, pveHosts, userVlans, users, vlans, vmAssignments, vmDetectedIps, vmSshConfigs } from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let FortiGateAPI: typeof import('../fortigate.ts').FortiGateAPI;
let app: express.Express;
let firewall: number;
let session: { userId: number; isAdmin: boolean };
const ids: Record<string, number> = {};

// Two clusters with a node of the same name.
const FLEET: Record<string, object[]> = {
  'one.invalid': [
    { type: 'qemu', node: 'pve', vmid: 101, name: 'api-01', status: 'running', tags: 'maja;vlan-shop' },
    { type: 'qemu', node: 'pve', vmid: 102, name: 'web-01', status: 'stopped', tags: '' },
    { type: 'qemu', node: 'pve', vmid: 900, name: 'debian', status: 'stopped', template: 1, tags: 'vlan-shop' },
  ],
  'two.invalid': [{ type: 'lxc', node: 'pve', vmid: 102, name: 'other-102', status: 'running' }],
};

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '66'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  ({ FortiGateAPI } = await import('../fortigate.ts'));
  const { encryptSecret } = await import('../utils/secrets.ts');
  const { db } = testDb;
  await db.insert(pveHosts).values(['one', 'two'].map((name, i) => ({ id: i + 1, name, host: `${name}.invalid`, token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true })));
  for (const [name, extra] of [
    ['admin', { is_admin: true }], ['maja', { can_manage_port_forwards: true, can_manage_vlans: true }], ['tobias', {}],
    ['viewer', { see_all_vms: true }], ['assigner', { can_manage_assignments: true }], ['fire', { can_manage_firewalls: true }],
  ] as const) {
    const [row] = await db.insert(users).values({ username: name, password: 'x', ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
  }
  await db.insert(vmAssignments).values([{ user_id: ids.maja!, node: '1~pve', vmid: 101 }, { user_id: ids.tobias!, node: '2~pve', vmid: 102 }]);
  await db.insert(vmSshConfigs).values({ node: '1~pve', vmid: 101, host: '10.10.10.23', port: 22 });
  await db.insert(vmDetectedIps).values({ node: '2~pve', vmid: 102, ip: '10.10.10.99', source: 'guest_agent' });
  const [vlan] = await db.insert(vlans).values({ name: 'shop', tag: 1010 }).returning({ id: vlans.id });
  await db.insert(userVlans).values([{ user_id: ids.maja!, vlan_id: vlan!.id }, { user_id: ids.tobias!, vlan_id: vlan!.id }]);
  const [fw] = await db.insert(firewalls).values({ name: 'fw', host: '192.0.2.1', api_key: 'k', external_ip: '203.0.113.1' } as any).returning({ id: firewalls.id });
  firewall = fw!.id;
  await db.insert(firewallVlanSync).values({ firewall_id: firewall, vlan_id: vlan!.id, interface_name: 'vlan1010' });
  await db.insert(managedVips).values([['api', '10.10.10.23'], ['other', '10.10.10.99']].map(([name, ip], i) => ({
    firewall_id: firewall, vip_name: name!, ext_port: 8000 + i, mapped_ip: ip!, mapped_port: 80, vlan_interface: 'vlan1010',
  })));
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { ...session, username: 'x' } as any; next(); });
  app.use('/vms', (await import('./vms.ts')).default);
  app.use('/admin', (await import('./admin.ts')).default);
});
after(async () => { await closeDb(); await testDb.drop(); });

beforeEach((t) => {
  fakeHttps(t as any, (url) => {
    const fleet = FLEET[url.hostname]!;
    if (url.pathname.endsWith('/cluster/resources')) return fleet;
    if (url.pathname.endsWith('/nodes')) return [{ node: 'pve' }];
    const [, type, vmid] = url.pathname.match(/\/(qemu|lxc)\/(\d+)\/status\/current$/) || [];
    return fleet.find((vm: any) => vm.type === type && String(vm.vmid) === vmid);
  });
  (t as any).mock.method(FortiGateAPI.prototype, 'getVips', async () => [['api', '10.10.10.23'], ['other', '10.10.10.99']].map(([name, ip]) => ({
    name, portforward: 'enable', extip: '203.0.113.1', extport: '8000', mappedport: '80', mappedip: [{ range: ip }],
  })));
});

const get = async (who: string, path: string) => { session = { userId: ids[who]!, isAdmin: who === 'admin' }; return request(app).get(path); };
const owners = (rows: any[], key = 'vmid') => rows.map((row) => [row[key], row.mine, row.owners?.map((owner: any) => owner.name)]);

test('a list tells names to those who see or hand out every VM, and only them', async () => {
  const { body } = await get('admin', '/vms');
  assert.deepEqual(owners(body, 'name'), [['api-01', false, ['maja']], ['web-01', false, []], ['debian', false, []], ['other-102', false, ['tobias']]]);
  assert.deepEqual(body[0].owners, [{ name: 'maja', id: ids.maja }]);
  // May see whose it is, but not open the account.
  assert.deepEqual((await get('viewer', '/vms')).body[0].owners, [{ name: 'maja' }]);
  assert.deepEqual(owners((await get('maja', '/vms')).body, 'name'), [['api-01', true, undefined]]);
});

test('the VM itself says the same, also where two clusters use one number', async () => {
  assert.deepEqual(owners([(await get('admin', '/vms/2~pve/102/status')).body]), [[102, false, ['tobias']]]);
  assert.deepEqual(owners([(await get('admin', '/vms/1~pve/102/status')).body]), [[102, false, []]]);
  assert.deepEqual(owners([(await get('maja', '/vms/1~pve/101/status')).body]), [[101, true, undefined]]);
  assert.equal((await get('maja', '/vms/2~pve/102/status')).status, 403);
});

test('a port forward names the VM and its owner to whoever may open the VM', async () => {
  const leadsTo = async (who: string) => (await get(who, `/admin/firewalls/${firewall}/vips`)).body.map((vip: any) => owners(vip.vms, 'name'));
  assert.deepEqual(await leadsTo('admin'), [[['api-01', false, ['maja']]], [['other-102', false, ['tobias']]]]);
  // On the shared network maja sees both forwards, but learns nothing about the other VM.
  assert.deepEqual(await leadsTo('maja'), [[['api-01', true, undefined]], []]);
  assert.deepEqual(await leadsTo('fire'), [[], []]);
});

test('a row under the bare node name counts only while it can mean one VM', async () => {
  const { rowsByVm } = await import('../utils/vmDirectory.ts');
  const rows = [{ node: 'pve', vmid: 101 }, { node: '1~pve', vmid: 102 }];
  const [one, two] = [{ node: 'pve', nodeRef: '1~pve', vmid: 101 }, { node: 'pve', nodeRef: '2~pve', vmid: 101 }];
  assert.deepEqual(rowsByVm([one], rows)(one), [rows[0]]);
  assert.deepEqual(rowsByVm([one, two], rows)(one), []);
  assert.deepEqual(rowsByVm([one], rows)({ node: 'pve', nodeRef: '1~pve', vmid: 102 }), [rows[1]]);
});
