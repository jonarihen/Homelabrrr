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
let limited: number;

const net0 = 'virtio=BC:24:11:00:00:01,bridge=vmbr0,tag=200';
let snapshot: Record<string, unknown> = {};
let archive = '';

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
  [{ id: limited }] = await testDb.db.insert(users).values({ username: 'limited', password: 'x', max_storage_gb: 32 }).returning({ id: users.id });
  await testDb.db.insert(vmAssignments).values([
    { user_id: limited, node, vmid: 501, resource_allocation: { cores: 2, memoryMb: 2048, diskGb: 16 } },
    { user_id: limited, node, vmid: 502, resource_allocation: { cores: 1, memoryMb: 1024, diskGb: 12 } },
  ]);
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
          else if (url.pathname.endsWith('/vzdump/extractconfig')) data = archive;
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

test('trunks on any NIC require an admin even when the access tag and bridge match', async () => {
  snapshot = { net0: net0 + ',trunks=300;400' };
  await assert.rejects(rollback, { status: 409, message: /VLAN trunk/ });
  archive = 'net0: ' + net0 + '\nnet1: ' + net0 + ',trunks=300\n';
  await assert.rejects(() => guard.assertRestoreAllowed(member, node, '500', 'local:backup/vm/500/test', 'qemu'),
    { status: 409, message: /VLAN trunk/ });
});

test('rollback replaces the charged allocation and counts every QEMU disk against the remaining quota', async () => {
  const check = () => guard.assertRollbackAllowed(limited, node, '501', 'snap');
  snapshot = { scsi0: 'local:vm-501-disk-0,size=16G', virtio1: 'local:vm-501-disk-1,size=4G', ide2: 'none,media=cdrom' };
  await check(); // 20 GB plus the other guest's 12 GB
  snapshot.sata0 = 'cloudinit-pool:vm-501-disk-2,size=512M';
  await assert.rejects(check, { status: 403, message: /Storage quota exceeded/ });
  snapshot.sata0 = 'local:vm-501-disk-2';
  await assert.rejects(check, { status: 409, message: /Cannot verify disk usage/ });
});

test('LXC restore includes rootfs and mount points and requires usable sizes when storage is limited', async () => {
  const check = () => guard.assertRestoreAllowed(limited, node, '501', 'pbs:backup/ct/501/test', null);
  archive = 'rootfs: local:subvol-501-disk-0,size=12G\nmp0: local:subvol-501-disk-1,mp=/data,size=8G';
  await check();
  archive += '\nmp1: local:subvol-501-disk-2,mp=/logs,size=1G';
  await assert.rejects(check, { status: 403, message: /Storage quota exceeded/ });
  archive = 'rootfs: local:subvol-501-disk-0';
  await assert.rejects(check, { status: 409, message: /Cannot verify disk usage/ });
  await guard.assertRestoreAllowed(member, node, '500', 'pbs:backup/ct/500/test', null);
  archive = 'memory: 1024';
  await assert.rejects(check, { status: 409, message: /Cannot verify disk usage/ });
});
