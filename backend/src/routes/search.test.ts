// GET /search holds what a person may open, and nothing else: the browser does the
// matching, so whatever is in this answer can be read by whoever asked for it.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { fakeHttps } from '../testUtils/fakeHttps.ts';
import {
  caddyServers, caddySites, firewalls, firewallVlanSync, managedVips, publicIpAssignments, publicIpPools, publicIps, pveHosts,
  rolePermissions, roles, userVlans, users, vlans, vmAssignments, vmDetectedIps, vmSshConfigs,
} from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let app: express.Express;
let session: { userId: number; isAdmin: boolean };
let token = false;
let down = false;
let shop: number;
const ids: Record<string, number> = {};

const FLEET = [
  { type: 'qemu', node: 'pve', vmid: 101, name: 'api-01', status: 'running', tags: 'maja;vlan-shop' },
  { type: 'qemu', node: 'pve', vmid: 102, name: 'secret-db', status: 'running', tags: '' },
  { type: 'qemu', node: 'pve', vmid: 900, name: 'debian', status: 'stopped', template: 1, tags: 'vlan-shop' },
];

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '66'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const { encryptSecret } = await import('../utils/secrets.ts');
  const { db } = testDb;
  const [host] = await db.insert(pveHosts).values({ name: 'lab', host: 'pve.invalid', token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true }).returning({ id: pveHosts.id });
  const node = `${host!.id}~pve`;
  const [role] = await db.insert(roles).values({ name: 'Forwarder' }).returning({ id: roles.id });
  await db.insert(rolePermissions).values({ role_id: role!.id, permission: 'can_manage_port_forwards' });
  for (const [name, extra] of [
    ['admin', { is_admin: true }], ['maja', {}], ['tobias', {}], ['forwarder', { role_id: role!.id }], ['viewer', { see_all_vms: true }],
    ['operator', { can_operate_all_vms: true }], ['networker', { can_manage_vlans: true }], ['people', { can_manage_users: true }], ['sites', { can_manage_websites: true }], ['hosts', { can_manage_hosts: true }],
  ] as const) {
    const [row] = await db.insert(users).values({ username: name, password: 'x', ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
  }
  await db.insert(vmAssignments).values([{ user_id: ids.maja!, node, vmid: 101 }, { user_id: ids.tobias!, node, vmid: 102 }]);
  await db.insert(vmSshConfigs).values({ node, vmid: 101, host: '10.10.10.23', port: 22 });
  await db.insert(vmDetectedIps).values({ node, vmid: 102, ip: '10.20.20.5', source: 'guest_agent' });
  const networks = await db.insert(vlans).values([{ name: 'shop', tag: 1010 }, { name: 'vault', tag: 2020 }]).returning({ id: vlans.id });
  shop = networks[0]!.id;
  const vault = networks[1]!.id;
  await db.insert(userVlans).values([{ user_id: ids.maja!, vlan_id: shop }, { user_id: ids.forwarder!, vlan_id: shop }, { user_id: ids.networker!, vlan_id: shop }, { user_id: ids.tobias!, vlan_id: vault }]);
  const [fw] = await db.insert(firewalls).values({ name: 'fw', host: '192.0.2.1', api_key: 'k', external_ip: '203.0.113.1' } as any).returning({ id: firewalls.id });
  await db.insert(firewallVlanSync).values([{ firewall_id: fw!.id, vlan_id: shop, interface_name: 'vlan1010' }, { firewall_id: fw!.id, vlan_id: vault, interface_name: 'vlan2020' }]);
  await db.insert(managedVips).values([['shop-web', '10.10.10.23', 'vlan1010'], ['vault-ssh', '10.20.20.5', 'vlan2020']].map(([name, ip, network], i) => ({
    firewall_id: fw!.id, vip_name: name!, ext_port: 8000 + i, mapped_ip: ip!, mapped_port: 80, vlan_interface: network!,
  })));
  const [pool] = await db.insert(publicIpPools).values({ firewall_id: fw!.id, name: 'pool', external_interface: 'wan1' } as any).returning({ id: publicIpPools.id });
  const [ip] = await db.insert(publicIps).values({ pool_id: pool!.id, firewall_id: fw!.id, address: '203.0.113.9' }).returning({ id: publicIps.id });
  await db.insert(publicIpAssignments).values({ public_ip_id: ip!.id, firewall_id: fw!.id, user_id: ids.tobias!, node, vmid: 102, private_ip: '10.20.20.6', status: 'active' });
  const [server] = await db.insert(caddyServers).values({ name: 'caddy', api_url: 'http://caddy' } as any).returning({ id: caddyServers.id });
  await db.insert(caddySites).values([['shop.example.com', ids.maja], ['vault.example.com', ids.tobias]].map(([domain, owner]) => (
    { server_id: server!.id, domain: domain as string, upstream_host: '10.10.10.23', upstream_port: 80, owner_user_id: owner as number, status: 'live' })));
  app = express();
  app.use((req, _res, next) => { req.session = { ...session, username: 'x' } as any; if (token) req.apiToken = { name: 't', scopes: new Set(['admin']) } as any; next(); });
  app.use('/search', (await import('./search.ts')).default);
  app.use('/admin', (await import('./admin.ts')).default);
});
after(async () => { await closeDb(); await testDb.drop(); });

let clock = 0;
beforeEach((t) => {
  token = false;
  down = false;
  // The VM list is kept for five seconds; every test starts with a new one.
  clock += 10_000;
  const now = Date.now;
  (t as any).mock.method(Date, 'now', () => now() + clock);
  fakeHttps(t as any, () => { if (down) throw new Error('no route to host'); return FLEET; });
});

const ask = async (who: string, path = '/search') => { session = { userId: ids[who]!, isAdmin: who === 'admin' }; return request(app).get(path); };
const vmNames = (body: any) => body.vms.map((vm: any) => vm.name);

test('a member finds their own things, and no trace of anybody else’s', async () => {
  const { body } = await ask('maja');
  assert.deepEqual(Object.keys(body).sort(), ['vms', 'websites']);
  assert.deepEqual(vmNames(body), ['api-01']);
  assert.deepEqual([body.vms[0].addresses, body.vms[0].mine, body.vms[0].owners, body.vms[0].canOperate], [['10.10.10.23'], true, undefined, true]);
  assert.deepEqual(body.websites.map((site: any) => site.domain), ['shop.example.com']);
  const text = JSON.stringify(body);
  for (const foreign of ['tobias', 'secret-db', '102', '10.20.20', 'vault', '203.0.113', 'debian', 'vlan-']) assert.ok(!text.includes(foreign), `${foreign} in ${text}`);
});

test('an administrator finds everything, with owners and addresses', async () => {
  const { body } = await ask('admin');
  assert.deepEqual(vmNames(body), ['api-01', 'secret-db', 'debian']);
  assert.deepEqual(body.vms[1].addresses, ['10.20.20.5', '10.20.20.6', '203.0.113.9']);
  assert.deepEqual(body.vms[1].owners, [{ name: 'tobias', id: ids.tobias }]);
  assert.deepEqual(body.networks.map((network: any) => [network.name, network.tag, network.subnets]), [['shop', 1010, ['10.10.10.0/24']], ['vault', 2020, ['10.20.20.0/24']]]);
  assert.deepEqual(body.forwards.map((forward: any) => [forward.name, forward.externalIp, forward.externalPort]), [['shop-web', '203.0.113.1', 8000], ['vault-ssh', '203.0.113.1', 8001]]);
  assert.deepEqual(body.websites.map((site: any) => [site.domain, site.owner]), [['shop.example.com', 'maja'], ['vault.example.com', 'tobias']]);
  assert.deepEqual(body.hosts.map((host: any) => host.name), ['lab']);
  assert.deepEqual(body.users.find((user: any) => user.name === 'forwarder'), { id: ids.forwarder, name: 'forwarder', isAdmin: false, role: 'Forwarder', vmCount: 0 });
});

test('every permission opens its own list and no other', async () => {
  const lists = async (who: string) => { const { vms, websites, ...rest } = (await ask(who)).body; return [vms.length, websites.length, ...Object.keys(rest)]; };
  assert.deepEqual(await lists('viewer'), [3, 0]);
  assert.deepEqual(await lists('networker'), [0, 0, 'networks']);
  assert.deepEqual(await lists('forwarder'), [0, 0, 'forwards']);
  assert.deepEqual(await lists('people'), [0, 0, 'users']);
  assert.deepEqual(await lists('sites'), [0, 2]);
  assert.deepEqual(await lists('hosts'), [0, 0, 'hosts']);
  // Networks and forwards stay within the networks one is on.
  assert.deepEqual((await ask('networker')).body.networks.map((network: any) => network.name), ['shop']);
  assert.deepEqual((await ask('forwarder')).body.forwards.map((forward: any) => forward.name), ['shop-web']);
});

test('SSH is offered only on VMs one may operate', async () => {
  const offered = async (who: string) => (await ask(who)).body.vms.map((vm: any) => vm.canOperate);
  assert.deepEqual(await offered('viewer'), [false, false, false]);
  assert.deepEqual(await offered('operator'), [true, true, true]);
});

test('a host that does not answer hides no VM from its owner', async () => {
  down = true;
  const { status, body } = await ask('maja');
  assert.equal(status, 200);
  assert.deepEqual(body.vms.map((vm: any) => [vm.name, vm.status, vm.mine]), [['VM 101', '', true]]);
});

test('names of users are not for API tokens, nor anything without a session', async () => {
  token = true;
  assert.equal((await ask('admin')).status, 403);
  token = false;
  session = {} as any;
  assert.equal((await request(app).get('/search')).status, 401);
});

test('a network lists its VMs and members, templates left out', async () => {
  const use = async (who: string) => (await ask(who, '/admin/vlans/usage')).body;
  const admin = await use('admin');
  assert.deepEqual(admin[shop].vms.map((vm: any) => vm.name), ['api-01']);
  assert.deepEqual(admin[shop].members.map((member: any) => member.name), ['forwarder', 'maja', 'networker']);
  assert.deepEqual(Object.values(admin).map((network: any) => network.vms.map((vm: any) => vm.name)), [['api-01'], ['secret-db']]);
  // Whoever manages only their own network sees no VMs or people that are not theirs to see.
  assert.deepEqual(await use('networker'), { [shop]: { vms: [], members: [] } });
  assert.equal((await ask('maja', '/admin/vlans/usage')).status, 403);
});
