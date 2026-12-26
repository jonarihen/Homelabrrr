// DELETE /admin/policies/:policyId — reachable with the delegated
// can_manage_policies permission. The id goes into a FortiGate REST path, and a
// non-admin may only delete a policy that involves one of their own VLANs. So
// the id must be a plain policy id (the policy inspected for ownership is then
// the policy deleted), and the ownership gate must fail closed.
// Run with:  node --test src/routes/adminPolicyDelete.test.ts   (from backend/)
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users, firewalls, vlans, userVlans, firewallVlanSync } from '../db/schema/index.ts';

let testDb: TestDatabase;
let app: express.Express;
let closeDb: (() => Promise<void>) | undefined;
let firewallId: number;
let delegateId: number;
let session: { userId: number; isAdmin: boolean };
let fortigate: typeof import('../fortigate.ts');
const upstream: { method: string; path: string }[] = [];
// policy id -> what the firewall answers for GET cmdb/firewall/policy/<id>
let policies: Record<string, unknown> = {};

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= 'aa'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  fortigate = await import('../fortigate.ts');
  const { encryptSecret } = await import('../utils/secrets.ts');
  const [delegate] = await testDb.db.insert(users)
    .values({ username: 'policy-delegate', password: 'x', can_manage_policies: true }).returning({ id: users.id });
  delegateId = delegate.id;
  const [fw] = await testDb.db.insert(firewalls)
    .values({ name: 'fw-policies', host: 'fw.example', api_key: encryptSecret('key') }).returning({ id: firewalls.id });
  firewallId = fw.id;
  const [mine, theirs] = await testDb.db.insert(vlans)
    .values([{ name: 'mine', tag: 1101 }, { name: 'theirs', tag: 1102 }]).returning({ id: vlans.id });
  await testDb.db.insert(userVlans).values({ user_id: delegateId, vlan_id: mine.id });
  await testDb.db.insert(firewallVlanSync).values([
    { firewall_id: firewallId, vlan_id: mine.id, interface_name: 'vlan1101' },
    { firewall_id: firewallId, vlan_id: theirs.id, interface_name: 'vlan1102' },
  ]);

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
  policies = {
    5: { results: [{ policyid: 5, srcintf: [{ name: 'vlan1101' }], dstintf: [{ name: 'lab-root0' }] }] },
    6: { results: [{ policyid: 6, srcintf: [{ name: 'vlan1102' }], dstintf: [{ name: 'lab-root0' }] }] },
    // A 200 with nothing in it: no policy to establish ownership from.
    7: { results: [] },
  };
  t.mock.method(https, 'request', (options: { method?: string; path?: string }, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      write() {}, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          const method = options.method || 'GET';
          const path = String(options.path);
          upstream.push({ method, path });
          const id = path.match(/^\/api\/v2\/cmdb\/firewall\/policy\/(\d+)\?vdom=root$/)?.[1];
          const known = id !== undefined && Object.hasOwn(policies, id);
          const incoming = Object.assign(new EventEmitter(), { statusCode: known ? 200 : 404 });
          callback(incoming);
          // The FortiGate client concatenates Buffers, so hand it one.
          incoming.emit('data', Buffer.from(JSON.stringify(known ? (method === 'GET' ? policies[id] : { status: 'success' }) : { http_status: 404 })));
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

const remove = (id: string) => request(app).delete(`/admin/policies/${encodeURIComponent(id)}?firewallId=${firewallId}`);

test('ids that are not plain policy ids are refused before any firewall request', async () => {
  for (const id of ['5?global=1', '5&vdom=other', '5/../6', '5#x', '5 ', ' 5', '-5', '5.0', '0x5', 'abc', '99999999999']) {
    const res = await remove(id);
    assert.equal(res.status, 400, id);
  }
  // The same holds for an admin, who skips the ownership check but not validation.
  session = { userId: delegateId, isAdmin: true };
  assert.equal((await remove('5?global=1')).status, 400);
  assert.deepEqual(upstream, []);
});

test('a delegate deletes a policy on their own VLAN: the policy inspected is the policy deleted', async () => {
  const res = await remove('5');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(upstream, [
    { method: 'GET', path: '/api/v2/cmdb/firewall/policy/5?vdom=root' },
    { method: 'DELETE', path: '/api/v2/cmdb/firewall/policy/5?vdom=root' },
  ]);
});

test('a delegate cannot delete a policy that only involves other tenants\' VLANs', async () => {
  const res = await remove('6');
  assert.equal(res.status, 403);
  assert.ok(!upstream.some((call) => call.method === 'DELETE'));
});

test('the ownership gate fails closed when the firewall returns no policy to inspect', async () => {
  const res = await remove('7');
  assert.equal(res.status, 404);
  assert.ok(!upstream.some((call) => call.method === 'DELETE'), 'nothing may be deleted without an ownership decision');
});

test('the FortiGate client refuses non-numeric ids wherever an id is placed in a path', async () => {
  assert.equal(fortigate.fortiNumericId(12), '12');
  assert.equal(fortigate.fortiNumericId('12'), '12');
  for (const value of ['12?x=1', '12/..', '', ' 12', '1.5', 1.5, -1, NaN, null, undefined, {}, '12345678901']) {
    assert.throws(() => fortigate.fortiNumericId(value), /Invalid FortiGate/, String(value));
  }
  const client = new fortigate.FortiGateAPI('fw.example', 443, 'key');
  const refused = (run: () => Promise<unknown>) => assert.rejects(run, /Invalid FortiGate/);
  await refused(() => client.getPolicy('5?global=1'));
  await refused(() => client.deletePolicy('5/../6'));
  await refused(() => client.updatePolicy('5#', {}));
  await refused(() => client.movePolicy(5, 'after', '6&x=1'));
  await refused(() => client.movePolicy(5, 'after=1&before', 6));
  await refused(() => client.deleteStaticRoute('1?x'));
  await refused(() => client.getDhcpServer('1/..'));
  await refused(() => client.updateDhcpServer('1?x', {}));
  await refused(() => client.deleteDhcpServer(undefined));
  assert.deepEqual(upstream, []);
});
