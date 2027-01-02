// The services a policy may use: GET /objects/services and POST /policies with
// an object of the firewall itself.
// Run with:  node --test src/routes/adminPolicyServices.test.ts   (from backend/)
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users, firewalls, vlans, userVlans, firewallVlanSync, managedVips } from '../db/schema/index.ts';

let testDb: TestDatabase;
let app: express.Express;
let closeDb: (() => Promise<void>) | undefined;
let firewallId: number;
let delegateId: number;
let plainId: number;
let session: { userId: number; isAdmin: boolean };
const upstream: { method: string; path: string; body: any }[] = [];

const objects = [
  { name: 'SSH', protocol: 'TCP/UDP/SCTP', 'tcp-portrange': '22', category: 'Remote Access' },
  { name: 'postgres', protocol: 'TCP/UDP/SCTP', 'tcp-portrange': '5432', comment: 'ask the owner' },
  { name: 'VMM-PF-TCP-80-maja-web', protocol: 'TCP/UDP/SCTP', 'tcp-portrange': '80' },
];

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= 'aa'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const { encryptSecret } = await import('../utils/secrets.ts');
  const inserted = await testDb.db.insert(users).values([
    { username: 'policy-delegate', password: 'x', can_manage_policies: true }, { username: 'plain', password: 'x' },
  ]).returning({ id: users.id });
  [delegateId, plainId] = inserted.map((u) => u.id);
  const [fw] = await testDb.db.insert(firewalls)
    .values({ name: 'fw-services', host: 'fw.example', api_key: encryptSecret('key') }).returning({ id: firewalls.id });
  firewallId = fw.id;
  const [a, b] = await testDb.db.insert(vlans)
    .values([{ name: 'servers', tag: 1101 }, { name: 'lab', tag: 1102 }]).returning({ id: vlans.id });
  await testDb.db.insert(userVlans).values([{ user_id: delegateId, vlan_id: a.id }, { user_id: delegateId, vlan_id: b.id }]);
  await testDb.db.insert(firewallVlanSync).values([
    { firewall_id: firewallId, vlan_id: a.id, interface_name: 'vlan1101' },
    { firewall_id: firewallId, vlan_id: b.id, interface_name: 'vlan1102' },
  ]);
  await testDb.db.insert(managedVips).values({
    firewall_id: firewallId, vip_name: 'maja-web', service_name: 'VMM-PF-TCP-80-maja-web', ext_port: 8080, mapped_ip: '192.0.2.10', mapped_port: 80,
  });

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { userId: session.userId, username: 'tester', isAdmin: session.isAdmin, reauthenticatedAt: Date.now() } as never;
    next();
  });
  app.use('/admin', (await import('./admin/policies.ts')).default);
});

beforeEach((t) => {
  session = { userId: delegateId, isAdmin: false };
  upstream.length = 0;
  t.mock.method(https, 'request', (options: { method?: string; path?: string }, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    let sent = '';
    return Object.assign(outgoing, {
      write(chunk: unknown) { sent += String(chunk); }, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          const method = options.method || 'GET';
          const path = String(options.path);
          upstream.push({ method, path, body: sent ? JSON.parse(sent) : null });
          const results = path.includes('firewall.service/custom') ? objects : [];
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(incoming);
          incoming.emit('data', Buffer.from(JSON.stringify(method === 'GET' ? { results } : { status: 'success', mkey: 31 })));
          incoming.emit('end');
        });
      },
    });
  });
});

after(async () => {
  await closeDb?.();
  await testDb?.drop();
});

const list = () => request(app).get('/admin/objects/services').query({ firewallId });
const create = (services: unknown) => request(app).post('/admin/policies').send({ firewallId, srcVlanTag: 1101, dstVlanTag: 1102, services });

test('a policy delegate sees the services to choose from, without comments or port forward objects', async () => {
  const res = await list();
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, [
    { name: 'SSH', protocol: 'TCP/UDP/SCTP', tcpPortrange: '22', udpPortrange: '', category: 'Remote Access', managed: false },
    { name: 'postgres', protocol: 'TCP/UDP/SCTP', tcpPortrange: '5432', udpPortrange: '', category: '', managed: false },
  ]);
  session = { userId: plainId, isAdmin: false };
  assert.equal((await list()).status, 403);
});

test('an admin sees every object, and which ones belong to a port forward', async () => {
  session = { userId: delegateId, isAdmin: true };
  const res = await list();
  assert.deepEqual(res.body.map((o) => [o.name, o.managed]), [['SSH', false], ['postgres', false], ['VMM-PF-TCP-80-maja-web', true]]);
  assert.equal(res.body[1].comment, 'ask the owner');
});

test('a policy can use a service object of the firewall', async () => {
  const res = await create(['SSH', 'postgres']);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const created = upstream.find((call) => call.method === 'POST' && call.path.includes('firewall/policy'));
  assert.deepEqual(created?.body.service, [{ name: 'SSH' }, { name: 'postgres' }]);
});

test('a service list that is no list of names is refused before the firewall is touched', async () => {
  for (const bad of ['ALL', [], [5], [''], ['x'.repeat(80)], { name: 'ALL' }]) {
    assert.equal((await create(bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(upstream, []);
});
