import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { and, eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users, pveHosts, vmAssignments } from '../db/schema/index.ts';

// Assignment rows from before multi-host support name only the node, which two
// standalone hosts often share. Once a row has been resolved it is pinned to its
// host, so another host being down no longer matters.
let testDb: TestDatabase;
let closeDb: (() => Promise<void>) | undefined;
let access: typeof import('./vmAccess.ts');
let userId: number;
let first: number;
let second: number;
let secondIsDown = false;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= '88'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  access = await import('./vmAccess.ts');
  [{ id: userId }] = await testDb.db.insert(users).values({ username: 'legacy-member', password: 'x' }).returning({ id: users.id });
  const hosts = await testDb.db.insert(pveHosts).values([
    { name: 'a', host: 'a.example', token_id: 't@pve!p', token_secret: 's' },
    { name: 'b', host: 'b.example', token_id: 't@pve!p', token_secret: 's' },
  ]).returning({ id: pveHosts.id });
  [first, second] = hosts.map((h) => h.id);
  await testDb.db.insert(vmAssignments).values([
    { user_id: userId, node: 'pve', vmid: 105 },
    { user_id: userId, node: 'pve', vmid: 106 },
  ]);
});

after(async () => {
  await closeDb?.();
  await testDb?.drop();
});

function mockHosts(t) {
  t.mock.method(https, 'request', (url: URL, _options: unknown, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      write() {}, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          if (url.hostname === 'b.example' && secondIsDown) return outgoing.emit('error', new Error('connect ECONNREFUSED'));
          const socket = Object.assign(new EventEmitter(), { encrypted: true, connecting: true, authorized: false });
          outgoing.emit('socket', socket);
          socket.emit('secureConnect');
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(incoming);
          const data = url.pathname.endsWith('/nodes') ? [{ node: 'pve' }]
            : url.hostname === 'a.example' ? [{ vmid: 105, node: 'pve', type: 'qemu' }, { vmid: 106, node: 'pve', type: 'qemu' }] : [];
          incoming.emit('data', JSON.stringify({ data }));
          incoming.emit('end');
          return undefined;
        });
      },
    });
  });
}

const rowNode = async (vmid: number) => (await testDb.db.select({ node: vmAssignments.node }).from(vmAssignments)
  .where(and(eq(vmAssignments.user_id, userId), eq(vmAssignments.vmid, vmid))))[0].node;

test('a legacy row is pinned when resolved and then survives another host being down', async (t) => {
  mockHosts(t);
  secondIsDown = false;
  assert.equal(await access.userOwnsVm(userId, `${first}~pve`, 105), true);
  assert.equal(await rowNode(105), `${first}~pve`);
  // A bookmark or script still using the bare name keeps working.
  assert.equal(await access.userOwnsVm(userId, 'pve', 105), true);
  secondIsDown = true;
  assert.equal(await access.userOwnsVm(userId, 'pve', 105), false);
  assert.equal(await access.userOwnsVm(userId, `${first}~pve`, 105), true);
  assert.equal(await access.userOwnsVm(userId, `${second}~pve`, 105), false);
});

test('an unresolved legacy row is refused, and left alone, while a host that could own it is down', async (t) => {
  mockHosts(t);
  secondIsDown = true;
  assert.equal(await access.userOwnsVm(userId, `${first}~pve`, 106), false);
  assert.equal(await rowNode(106), 'pve');
  secondIsDown = false;
  await access.pinLegacyAssignments();
  assert.equal(await rowNode(106), `${first}~pve`);
});
