import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import {
  firewalls, provisionedVms, publicIpAssignments, publicIpPools, publicIps, users, pveHosts, vmAssignments, vmSchedules,
} from '../db/schema/index.ts';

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
let firewallId: number;
let poolId: number;
const marker = 'homelabrrr-provision-d26c6bcf-9f8f-4997-a04d-40ee41560082';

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
  [{ id: firewallId }] = await testDb.db.insert(firewalls)
    .values({ name: 'legacy-fw', host: 'firewall.example', api_key: 'unused' }).returning();
  [{ id: poolId }] = await testDb.db.insert(publicIpPools)
    .values({ firewall_id: firewallId, name: 'legacy-pool', external_interface: 'wan1' }).returning();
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
  secondIsDown = false;
  const statusCalls: string[] = [];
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
          const vmid = Number(url.pathname.match(/qemu\/(\d+)/)?.[1]);
          const ids = url.hostname === 'a.example' ? [105, 106, 107, 108, 109, 110, 111, 112, 113, 114] : [108, 113];
          let data: unknown = ids.map((id) => ({ node: 'pve', vmid: id, type: 'qemu' }));
          if (url.pathname.endsWith('/nodes')) data = [{ node: 'pve' }];
          if (url.pathname.endsWith('/status/current')) {
            statusCalls.push(`${url.hostname}/${vmid}`);
            data = { vmid, status: 'running' };
          }
          if (url.pathname.endsWith('/config')) data = { description: vmid === 111 ? 'a replacement VM' : marker };
          incoming.emit('data', JSON.stringify({ data }));
          incoming.emit('end');
          return undefined;
        });
      },
    });
  });
  return statusCalls;
}

const rowNode = async (vmid: number) => (await testDb.db.select({ node: vmAssignments.node }).from(vmAssignments)
  .where(and(eq(vmAssignments.user_id, userId), eq(vmAssignments.vmid, vmid))))[0].node;

test('a legacy row is pinned when resolved and then survives another host being down', async (t) => {
  mockHosts(t);
  assert.equal(await access.userOwnsVm(userId, `${first}~pve`, 105), true);
  assert.equal(await rowNode(105), `${first}~pve`);
  // Once pinned, the bare name no longer matches: leases and other per-VM rows
  // are kept under the host-qualified ref.
  assert.equal(await access.userOwnsVm(userId, 'pve', 105), false);
  secondIsDown = true;
  assert.equal(await access.userOwnsVm(userId, `${first}~pve`, 105), true);
  assert.equal(await access.userOwnsVm(userId, `${second}~pve`, 105), false);
});

test('an unresolved legacy row is refused, and left alone, while a host that could own it is down', async (t) => {
  mockHosts(t);
  secondIsDown = true;
  assert.equal(await access.userOwnsVm(userId, 'pve', 106), false);
  assert.equal(await access.userOwnsVm(userId, `${first}~pve`, 106), false);
  assert.equal(await rowNode(106), 'pve');
  secondIsDown = false;
  await access.pinLegacyAssignments();
  assert.equal(await rowNode(106), `${first}~pve`);
});

async function member(username: string) {
  const [user] = await testDb.db.insert(users).values({ username, password: 'x' }).returning();
  return user.id;
}

async function grant(owner: number, vmid: number, suffix: number, hostId: number | null = null, createdAt = new Date()) {
  const [ip] = await testDb.db.insert(publicIps).values({
    pool_id: poolId, firewall_id: firewallId, address: `203.0.113.${suffix}`,
  }).returning();
  await testDb.db.insert(publicIpAssignments).values({
    public_ip_id: ip.id, firewall_id: firewallId, user_id: owner, node: 'pve', vmid,
    private_ip: `172.16.1.${suffix}`, proxmox_host_id: hostId, created_at: createdAt,
  });
}

test('the dashboard skips unresolved guests and retries them using only the verified host', async (t) => {
  const calls = mockHosts(t);
  const owner = await member('dashboard-owner');
  await testDb.db.insert(vmAssignments).values([107, 108].map((vmid) => ({ user_id: owner, node: 'pve', vmid })));
  await testDb.db.insert(vmSchedules).values({ node: `${second}~pve`, vmid: 107, stop_time: '18:00', start_time: '09:00' });
  const app = express();
  app.use((req, _res, next) => {
    req.session = { userId: owner, isAdmin: false } as never;
    next();
  });
  app.use((await import('../routes/vms/list.ts')).default);

  secondIsDown = true;
  await request(app).get('/pve/107/status').expect(403);
  await request(app).get('/').expect(200, []);
  assert.deepEqual(calls, []);

  secondIsDown = false;
  const response = await request(app).get('/').expect(200);
  assert.equal(response.body.length, 1);
  assert.equal(response.body[0].nodeRef, `${first}~pve`);
  assert.equal(response.body[0].schedule, undefined, 'a different host has the same node name');
  assert.deepEqual(calls, ['a.example/107']);
  for (const node of ['pve', `${first}~pve`, `${second}~pve`]) {
    assert.equal(await access.userOwnsVm(owner, node, 108), false);
  }
});

test('pinning preserves website and SSH access only for the matching owner, VM and host', async (t) => {
  mockHosts(t);
  const owner = await member('granted-owner');
  const node = `${first}~pve`;
  await testDb.db.insert(vmAssignments).values({ user_id: owner, node: 'pve', vmid: 109 });
  await testDb.db.insert(provisionedVms).values({
    user_id: owner, node: 'pve', vmid: 109, name: 'granted-vm', created_at: new Date(Date.now() - 10_000),
  });
  await grant(owner, 109, 1);
  await grant(owner, 109, 2, second);
  await grant(userId, 109, 3);
  await grant(owner, 199, 4);
  await grant(owner, 109, 5, null, new Date(0));
  await Promise.all([access.pinLegacyAssignments(), access.assignedVmNodes(owner)]);
  const { getUserAllowedUpstreams } = await import('./websiteChecks.ts');
  const { explicitlyAssignedAddresses } = await import('../services/sshTargetPolicy.ts');
  assert.deepEqual((await getUserAllowedUpstreams(owner)).vmIps, ['172.16.1.1']);
  assert.deepEqual(await explicitlyAssignedAddresses(owner, node, 109), ['172.16.1.1']);
  const rows = await testDb.db.select().from(publicIpAssignments).orderBy(publicIpAssignments.id);
  assert.deepEqual(rows.slice(-5).map((row) => [row.node, row.proxmox_host_id]), [
    [node, first], ['pve', second], ['pve', null], ['pve', null], ['pve', null],
  ]);
});

test('an already pinned guest recovers only grants proven to belong to that same provisioning', async (t) => {
  mockHosts(t);
  const owner = await member('pinned-owner');
  const node = `${first}~pve`;
  const ownedAt = Date.now() - 10_000;
  // 110 matches. 111 was replaced, 112 has an older grant, 113 is ambiguous
  // upstream, 114 has a conflicting bare owner, 115 is absent from both hosts.
  for (const vmid of [110, 111, 112, 113, 114, 115]) {
    await testDb.db.insert(vmAssignments).values({ user_id: owner, node, vmid });
    await testDb.db.insert(provisionedVms).values({
      user_id: owner, node: 'pve', vmid, name: 'legacy', status: 'ready',
      steps: [{ key: 'reserve', allocation: {
        version: 1, userId: owner, createdBy: 'test', cores: 2, memoryMb: 1024, diskGb: 8, state: 'owned', marker, ownedAt,
      } }],
    });
    await grant(owner, vmid, vmid, null, vmid === 112 ? new Date(ownedAt - 1000) : new Date());
  }
  await testDb.db.insert(vmAssignments).values({ user_id: userId, node: 'pve', vmid: 114 });
  const repaired = async () => (await testDb.db.select().from(publicIpAssignments)
    .where(and(eq(publicIpAssignments.user_id, owner), eq(publicIpAssignments.node, node)))).map((row) => row.vmid);
  secondIsDown = true;
  await access.pinLegacyAssignments();
  assert.deepEqual(await repaired(), []);
  secondIsDown = false;
  await access.pinLegacyAssignments();
  assert.deepEqual(await repaired(), [110]);
  assert.equal(await access.userOwnsVm(userId, node, 114), false);
});
