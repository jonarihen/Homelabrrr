import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { createTestDatabase, type TestDatabase } from './testUtils/pgTestDb.ts';
import { pveHosts } from './db/schema/index.ts';

// A VM id whose archives may still exist must not be handed out again, so the
// listing has to say when it cannot have seen every backup storage.
let testDb: TestDatabase;
let closeDb: (() => Promise<void>) | undefined;
let proxmox: typeof import('./proxmox.ts');
let node: string;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= '99'.repeat(32);
  ({ closeDb } = await import('./db/client.ts'));
  proxmox = await import('./proxmox.ts');
  const [host] = await testDb.db.insert(pveHosts).values({
    name: 'backup-pve', host: 'pve.example', token_id: 'test@pve!portal', token_secret: 'test-secret',
  }).returning({ id: pveHosts.id });
  node = `${host.id}~pve`;
});

after(async () => {
  await closeDb?.();
  await testDb?.drop();
});

const local = { storage: 'local', content: 'backup', enabled: 1, active: 1 };
const elsewhere = { storage: 'other-node', content: 'backup', enabled: 0, active: 0 };

for (const [label, nodeStorages, clusterStorages, incomplete] of [
  ['every backup storage answers', [local], [local], false],
  ['a storage limited to other nodes is listed', [local, elsewhere], [local, elsewhere], false],
  ['an enabled storage is not responding', [{ ...local, active: 0 }], [local], true],
  ['an administrator switched a backup storage off', [local, elsewhere], [local, { ...elsewhere, disable: 1 }], true],
] as const) {
  test(`backup listing: ${label}`, async (t) => {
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
            let data: unknown = [];
            if (url.pathname === '/api2/json/nodes') data = [{ node: 'pve' }];
            else if (url.pathname === '/api2/json/storage') data = clusterStorages;
            else if (url.pathname.endsWith('/pve/storage')) data = nodeStorages;
            incoming.emit('data', JSON.stringify({ data }));
            incoming.emit('end');
          });
        },
      });
    });
    let said = false;
    await proxmox.getVMBackups(node, 500, undefined, { onIncomplete: () => { said = true; } });
    assert.equal(said, incomplete);
  });
}
