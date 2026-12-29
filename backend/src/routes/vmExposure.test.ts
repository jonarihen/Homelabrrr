// GET /vms/:node/:vmid/exposure: what reaches a VM from outside, and to whom it is shown.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import {
  caddyServers, caddySites, firewalls, managedVips, publicIpAssignments, publicIpPools, publicIps, pveHosts, users, vmAssignments,
  vmDetectedIps, vmSshConfigs,
} from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let app: express.Express;
let ids: Record<string, number>;
let url: (vmid: number) => string;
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
  const [pool] = await db.insert(publicIpPools).values({ firewall_id: fw.id, name: 'pool', cidr: '203.0.113.0/28', external_interface: 'wan1', gre_gateway: '192.0.2.1', lab_ingress_interface: 'lab' } as any).returning({ id: publicIpPools.id });
  const [ip] = await db.insert(publicIps).values({ pool_id: pool.id, firewall_id: fw.id, address: '203.0.113.9' }).returning({ id: publicIps.id });
  await db.insert(publicIpAssignments).values({ public_ip_id: ip.id, firewall_id: fw.id, user_id: ids.owner, node, vmid: 101, private_ip: '10.0.0.7', status: 'active' });
  const vip = (name: string, port: number, target: string, creator: number | null, publicIp: number | null = null) => ({ firewall_id: fw.id, vip_name: name, ext_port: port, mapped_ip: target, mapped_port: port, protocol: 'tcp', created_by_user_id: creator, public_ip_id: publicIp });
  await db.insert(managedVips).values([
    vip('mine', 443, '10.0.0.5', ids.owner), vip('via-public', 80, '10.0.0.7', ids.owner, ip.id), vip('by-admin', 22, '10.0.0.6', ids.admin), vip('elsewhere', 25, '10.0.0.99', ids.owner),
  ]);
  const [server] = await db.insert(caddyServers).values({ name: 'caddy', api_url: 'http://caddy' } as any).returning({ id: caddyServers.id });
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
  assert.deepEqual(names(body), [['via-public', 'mine'], ['a.example.com'], ['203.0.113.9']]);
  assert.deepEqual(body.portForwards.map((f: any) => f.externalIp), ['203.0.113.9', '203.0.113.1']);
});

test('a guest that claims a foreign address learns nothing about it', async () => {
  const res = await get('other', 102);
  assert.equal(res.status, 200);
  assert.deepEqual(names(res.body), [[], [], []]);
  assert.equal((await get('other', 101)).status, 403);
});

test('managers see everything in their area, administrators everything', async () => {
  assert.deepEqual(names((await get('net')).body), [['by-admin', 'via-public', 'mine'], [], []]);
  assert.deepEqual(names((await get('admin')).body), [['by-admin', 'via-public', 'mine'], ['a.example.com', 'b.example.com'], ['203.0.113.9']]);
});
