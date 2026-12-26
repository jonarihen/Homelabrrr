import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { pveHosts, users, vmAssignments } from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: (() => Promise<void>) | undefined;
let guard: typeof import('./restoreGuard.ts');
let node: string;
let member: number;

const net0 = 'virtio=BC:24:11:00:00:01,bridge=vmbr0,tag=200';
let snapshot: Record<string, unknown> = {};

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= '66'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  guard = await import('./restoreGuard.ts');
  [{ id: member }] = await testDb.db.insert(users).values({ username: 'restore-member', password: 'x', max_cores: 8 }).returning({ id: users.id });
  const [host] = await testDb.db.insert(pveHosts).values({
    name: 'restore-pve', host: 'pve.example', token_id: 'test@pve!portal', token_secret: 'test-secret',
  }).returning({ id: pveHosts.id });
  node = `${host.id}~pve`;
  // Running with 4 cores, with a change to 8 pending that the quota already counts.
  await testDb.db.insert(vmAssignments).values({ user_id: member, node, vmid: 500, resource_allocation: { cores: 8, memoryMb: 2048, diskGb: 20 } });
});

beforeEach((t) => {
  t.mock.method(https, 'request', (url: URL, _options: unknown, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      write() {}, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          const socket = Object.assign(new EventEmitter(), { encrypted: true, connecting: true, authorized: false });
          outgoing.emit('socket', socket);
          socket.emit('secureConnect');
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(incoming);
          let data: unknown = null;
          if (url.pathname === '/api2/json/nodes') data = [{ node: 'pve' }];
          else if (url.pathname === '/api2/json/cluster/resources') data = [{ vmid: 500, node: 'pve', type: 'qemu', maxcpu: 4, maxmem: 2 * 1024 ** 3 }];
          else if (url.pathname.endsWith('/status/current')) data = { status: 'running' };
          else if (url.pathname.endsWith('/snapshot/snap/config')) data = snapshot;
          else if (url.pathname.endsWith('/config')) data = { cores: 4, sockets: 1, memory: '2048', net0 };
          incoming.emit('data', JSON.stringify({ data }));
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

const rollback = () => guard.assertRollbackAllowed(member, node, '500', 'snap');

test('a rollback is measured against the allocation the quota already counts', async () => {
  snapshot = { cores: 6, sockets: 1, memory: '2048', net0 };
  await rollback();
  snapshot = { cores: 10, sockets: 1, memory: '2048', net0 };
  await assert.rejects(rollback, { status: 403 });
});

test('a rollback onto a network the member does not have is refused', async () => {
  snapshot = { cores: 4, sockets: 1, memory: '2048', net0: net0.replace('tag=200', 'tag=999') };
  await assert.rejects(rollback, { status: 409 });
});
