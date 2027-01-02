// GET /vms/:node/:vmid/exposure: what reaches a VM from outside, and to whom it is shown.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import {
  caddyServers, caddySites, firewalls, managedVips, publicIpAssignments, publicIpPools, publicIps, pveHosts, users, userVlans, vlans, vmAssignments,
  vmDetectedIps, vmSshConfigs,
} from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let app: express.Express;
let ids: Record<string, number>;
let url: (vmid: number) => string;
let firewallId: number;
let serverId: number;
let session: { userId: number; isAdmin: boolean };

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '88'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const { default: vms } = await import('./vms.ts');
  const { db } = testDb;
  const [host] = await db.insert(pveHosts).values({ name: 'pve', host: '127.0.0.1', port: 1, token_id: 'x', token_secret: 's' }).returning({ id: pveHosts.id });
  const node = `${host.id}~pve1`;
  const rows = await db.insert(users).values([
    { username: 'exp-owner', password: 'x' }, { username: 'exp-other', password: 'x' }, { username: 'exp-net', password: 'x', see_all_vms: true, can_manage_firewalls: true }, { username: 'exp-admin', password: 'x', is_admin: true },
  ]).returning({ id: users.id });
  ids = Object.fromEntries(['owner', 'other', 'net', 'admin'].map((name, i) => [name, rows[i].id]));
  await db.insert(vmAssignments).values([{ user_id: ids.owner, node, vmid: 101 }, { user_id: ids.other, node, vmid: 102 }]);
  await db.insert(vmSshConfigs).values({ node, vmid: 101, host: '10.0.0.5', port: 22 });
  // Another VM whose agent claims the first one's address.
  await db.insert(vmDetectedIps).values([{ node, vmid: 101, ip: '10.0.0.6', source: 'guest_agent' }, { node, vmid: 102, ip: '10.0.0.5', source: 'guest_agent' }]);
  const [fw] = await db.insert(firewalls).values({ name: 'fw', host: 'fw', api_key: 'k', external_ip: '203.0.113.1' } as any).returning({ id: firewalls.id });
  firewallId = fw.id;
  const [pool] = await db.insert(publicIpPools).values({ firewall_id: fw.id, name: 'pool', cidr: '203.0.113.0/28', external_interface: 'wan1', gre_gateway: '192.0.2.1', lab_ingress_interface: 'lab' } as any).returning({ id: publicIpPools.id });
  const [ip] = await db.insert(publicIps).values({ pool_id: pool.id, firewall_id: fw.id, address: '203.0.113.9' }).returning({ id: publicIps.id });
  await db.insert(publicIpAssignments).values({ public_ip_id: ip.id, firewall_id: fw.id, user_id: ids.owner, node, vmid: 101, private_ip: '10.0.0.7', status: 'active' });
  const vip = (name: string, port: number, target: string, creator: number | null, publicIp: number | null = null) => ({ firewall_id: fw.id, vip_name: name, ext_port: port, mapped_ip: target, mapped_port: port, protocol: 'tcp', created_by_user_id: creator, public_ip_id: publicIp });
  await db.insert(managedVips).values([
    vip('mine', 443, '10.0.0.5', ids.owner), vip('via-public', 80, '10.0.0.7', ids.owner, ip.id), vip('by-admin', 22, '10.0.0.6', ids.admin), vip('elsewhere', 25, '10.0.0.99', ids.owner),
  ]);
  const [server] = await db.insert(caddyServers).values({ name: 'caddy', api_url: 'http://caddy' } as any).returning({ id: caddyServers.id });
  serverId = server.id;
  await db.insert(caddySites).values([
    { server_id: server.id, domain: 'a.example.com', upstream_host: '10.0.0.5', upstream_port: 8080, owner_user_id: ids.owner, status: 'live' },
    { server_id: server.id, domain: 'b.example.com', upstream_host: '10.0.0.5', upstream_port: 8081, owner_user_id: ids.admin, status: 'live' },
  ]);
  url = (vmid) => `/vms/${node}/${vmid}/exposure`;
  app = express();
  app.use((req, _res, next) => { req.session = { ...session, username: 'x' } as any; next(); });
  app.use('/vms', vms);
});
after(async () => { await closeDb(); await testDb.drop(); });

const get = async (who: string, vmid = 101) => { session = { userId: ids[who], isAdmin: who === 'admin' }; return request(app).get(url(vmid)); };
const names = (body: any) => [body.portForwards.map((f: any) => f.name), body.websites.map((s: any) => s.domain), body.publicIps.map((p: any) => p.address)];

test('the owner sees their own entries, matched on every known address', async () => {
  const { body } = await get('owner');
  assert.deepEqual(body.addresses, ['10.0.0.5', '10.0.0.6', '10.0.0.7']);
  // by-admin leads to 10.0.0.6, which only the guest claims, and b.example.com to
  // 10.0.0.5, which another VM claims too. The answer says that it may not be all.
  assert.deepEqual(names(body), [['via-public', 'mine'], ['a.example.com'], ['203.0.113.9']]);
  assert.deepEqual(body.portForwards.map((f: any) => f.externalIp), ['203.0.113.9', '203.0.113.1']);
  assert.equal(body.complete, false);
  assert.equal(Object.keys(body.portForwards[0]).includes('maker') || Object.keys(body.websites[0]).includes('maker'), false);
});

describe('what others set up for a VM', () => {
  let node: string;
  const person = async (name: string, values: Record<string, unknown> = {}) => {
    [{ id: ids[name] }] = await testDb.db.insert(users).values({ username: `exp-${name}`, password: 'x', ...values }).returning({ id: users.id });
  };
  const forward = (name: string, target: string, creator: number | null) => testDb.db.insert(managedVips).values({
    firewall_id: firewallId, vip_name: name, ext_port: 20000 + name.length, mapped_ip: target, mapped_port: 1, protocol: 'tcp', created_by_user_id: creator,
  });
  const site = (domain: string, target: string, owner: number | null) => testDb.db.insert(caddySites).values({
    server_id: serverId, domain, upstream_host: target, upstream_port: 80, owner_user_id: owner, status: 'live',
  });

  before(async () => {
    node = decodeURIComponent(url(0).split('/')[2]);
    await person('maja');
    await person('stranger');
    await person('watcher', { can_operate_all_vms: true });
    await person('netadmin', { can_manage_firewalls: true });
    const [vlan] = await testDb.db.insert(vlans).values({ name: 'exp', tag: 50, subnet_cidr: '10.0.50.0/24' }).returning({ id: vlans.id });
    await testDb.db.insert(userVlans).values(['maja', 'stranger'].map((who) => ({ user_id: ids[who], vlan_id: vlan.id })));
    await testDb.db.insert(vmAssignments).values([
      { user_id: ids.maja, node, vmid: 201 }, { user_id: ids.stranger, node, vmid: 202 }, { user_id: ids.maja, node, vmid: 203 },
    ]);
    await testDb.db.insert(vmSshConfigs).values({ node, vmid: 201, host: '10.0.50.5', port: 22 });
    await testDb.db.insert(vmDetectedIps).values({ node, vmid: 201, ip: '10.0.50.5', source: 'guest_agent' });
    await forward('admin-made', '10.0.50.5', ids.admin);
    await forward('manager-made', '10.0.50.5', ids.netadmin);
    await forward('maker-unknown', '10.0.50.5', null);
    await site('admin.example.com', '10.0.50.5', ids.admin);
  });

  test('is shown to the one it is assigned to, and to nobody else', async () => {
    const { body } = await get('maja', 201);
    assert.deepEqual(names(body), [['admin-made', 'manager-made', 'maker-unknown'], ['admin.example.com'], []]);
    assert.equal(body.complete, true);
    const watcher = (await get('watcher', 201)).body;
    assert.deepEqual([names(watcher), watcher.complete], [[[], [], []], false]);
    assert.equal((await get('stranger', 201)).status, 403);
  });

  test('stays hidden when an unrelated member made it for a VM that had the address before', async () => {
    await forward('of-a-stranger', '10.0.50.5', ids.stranger);
    await site('stranger.example.com', '10.0.50.5', ids.stranger);
    const { body } = await get('maja', 201);
    assert.equal(JSON.stringify(body).includes('stranger'), false);
    assert.equal(body.complete, false);
    await testDb.db.delete(managedVips).where(eq(managedVips.vip_name, 'of-a-stranger'));
    await testDb.db.delete(caddySites).where(eq(caddySites.domain, 'stranger.example.com'));
  });

  test('is not given away by saving or reporting the address of another VM', async () => {
    const claims = [
      () => testDb.db.insert(vmSshConfigs).values({ node, vmid: 202, host: '10.0.50.5', port: 22 }),
      () => testDb.db.insert(vmDetectedIps).values({ node, vmid: 202, ip: '10.0.50.5', source: 'guest_agent' }),
    ];
    for (const claim of claims) {
      await claim();
      const thief = (await get('stranger', 202)).body;
      assert.deepEqual([names(thief), thief.complete], [[[], [], []], false]);
      await testDb.db.delete(vmSshConfigs).where(eq(vmSshConfigs.vmid, 202));
      await testDb.db.delete(vmDetectedIps).where(eq(vmDetectedIps.vmid, 202));
    }
    // A guest that reports an address in a network its owner has no part in.
    await forward('management', '192.0.2.10', ids.admin);
    await testDb.db.insert(vmDetectedIps).values({ node, vmid: 202, ip: '192.0.2.10', source: 'guest_agent' });
    const guess = (await get('stranger', 202)).body;
    assert.deepEqual([names(guess), guess.complete], [[[], [], []], false]);
    // The same answer when nothing leads there, so asking does not tell either.
    await testDb.db.delete(managedVips).where(eq(managedVips.vip_name, 'management'));
    assert.deepEqual((await get('stranger', 202)).body, guess);
  });

  test('a public address of an earlier owner is shown only when it leads to this VM', async () => {
    const [pool] = await testDb.db.select().from(publicIpPools);
    const add = async (address: string, privateIp: string) => {
      const [ip] = await testDb.db.insert(publicIps).values({ pool_id: pool.id, firewall_id: firewallId, address }).returning({ id: publicIps.id });
      await testDb.db.insert(publicIpAssignments).values({ public_ip_id: ip.id, firewall_id: firewallId, user_id: ids.stranger, node, vmid: 201, private_ip: privateIp, status: 'active' });
    };
    await add('203.0.113.10', '10.0.50.5');
    await add('203.0.113.11', '10.0.50.77');
    const { body } = await get('maja', 201);
    assert.deepEqual(body.publicIps.map((p: any) => p.address), ['203.0.113.10']);
    assert.equal(body.complete, false);
  });

  test('an old record without a host counts only while there is one host', async () => {
    await testDb.db.insert(vmAssignments).values({ user_id: ids.maja, node, vmid: 204 });
    await testDb.db.insert(vmSshConfigs).values({ node: 'pve1', vmid: 204, host: '192.0.2.20', port: 22 });
    await forward('old-record', '192.0.2.20', ids.admin);
    assert.deepEqual(names((await get('maja', 204)).body)[0], ['old-record']);
    await testDb.db.insert(pveHosts).values({ name: 'pve-two', host: '127.0.0.1', port: 2, token_id: 'x', token_secret: 's' });
    const { body } = await get('maja', 204);
    assert.deepEqual([names(body)[0], body.complete], [[], false]);
  });

  test('without a known address nobody is told that nothing leads to the VM', async () => {
    for (const who of ['maja', 'admin']) {
      const { body } = await get(who, 203);
      assert.deepEqual([body.addresses, names(body), body.complete], [[], [[], [], []], false], who);
    }
  });
});

test('a guest that claims a foreign address learns nothing about it', async () => {
  const res = await get('other', 102);
  assert.equal(res.status, 200);
  assert.deepEqual(names(res.body), [[], [], []]);
  assert.equal((await get('other', 101)).status, 403);
});

test('managers see everything in their area, administrators everything', async () => {
  assert.deepEqual(names((await get('net')).body), [['by-admin', 'via-public', 'mine'], [], []]);
  const { body } = await get('admin');
  assert.deepEqual(names(body), [['by-admin', 'via-public', 'mine'], ['a.example.com', 'b.example.com'], ['203.0.113.9']]);
  assert.equal(body.complete, true);
});
