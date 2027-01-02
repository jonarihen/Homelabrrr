import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users, pveHosts, vmAssignments } from '../db/schema/index.ts';

// The :vmid and :node route parameters reach handlers percent-decoded, and
// handlers hand them to the authorization check and on into Proxmox API paths.
// These tests pin the rule that only a canonical VM id and a well-formed node
// reference are ever accepted — by the route guard (400), by the authorization
// helper (deny) and by the Proxmox client (throws before any network I/O) —
// so the VM a request is authorized for is always the VM it addresses.
let testDb: TestDatabase;
let app: express.Express;
let closeDb: (() => Promise<void>) | undefined;
let node: string;
let ownerId: number;
let adminId: number;
let session: { userId: number; isAdmin: boolean };
let proxmox: typeof import('../proxmox.ts');
let vmAccess: typeof import('../utils/vmAccess.ts');
const upstream: { method: string; path: string; search: string }[] = [];

// Spellings that a lenient parse (parseInt / Number) would read as VM 500 or
// as some other plausible id, but that are not the canonical decimal form.
const NON_CANONICAL_IDS = [
  '500/../501', '500/501', '500?x=1', '500#frag', '500;x', '500,501',
  ' 500', '500 ', '0500', '+500', '-500', '500.0', '5e2', '0x1f4', '500abc', 'abc',
  '99', '0', '1000000000', '５００',
];

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= '77'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  proxmox = await import('../proxmox.ts');
  vmAccess = await import('../utils/vmAccess.ts');
  const rows = await testDb.db.insert(users).values([
    { username: 'id-owner', password: 'x', can_edit_vm_hardware: true },
    { username: 'id-admin', password: 'x', is_admin: true },
  ]).returning({ id: users.id });
  [ownerId, adminId] = rows.map((row) => row.id);
  const [host] = await testDb.db.insert(pveHosts).values({
    name: 'id-pve', host: 'pve.example', token_id: 'test@pve!portal', token_secret: 'test-secret',
  }).returning({ id: pveHosts.id });
  node = `${host.id}~pve`;
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 500 });

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { userId: session.userId, username: 'id-user', isAdmin: session.isAdmin, reauthenticatedAt: Date.now() } as never;
    (req as { sessionID?: string }).sessionID = 'test-session';
    next();
  });
  app.use('/vms', (await import('./vms.ts')).default);
  app.use('/ssh', (await import('./ssh.ts')).default);
});

beforeEach((t) => {
  session = { userId: ownerId, isAdmin: false };
  upstream.length = 0;
  t.mock.method(https, 'request', (url: URL, options: { method?: string }, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      write() {}, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          upstream.push({ method: options?.method || 'GET', path: url.pathname, search: url.search });
          const socket = Object.assign(new EventEmitter(), { encrypted: true, connecting: true, authorized: false });
          outgoing.emit('socket', socket);
          socket.emit('secureConnect');
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(incoming);
          let data: unknown = null;
          if (url.pathname === '/api2/json/nodes') data = [{ node: 'pve' }];
          else if (url.pathname === '/api2/json/cluster/resources') data = [{ vmid: 500, node: 'pve', type: 'qemu' }];
          else if (url.pathname.endsWith('/status/current')) data = { status: 'running' };
          else if (url.pathname.endsWith('/status/stop')) data = 'UPID:pve:0001:0002:0003:qmstop:500:test@pve!portal:';
          else if (url.pathname.endsWith('/config')) data = { name: 'vm500', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr0' };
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

// Every route under /vms, discovered from the mounted routers so a route added
// later is covered without editing this file.
type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
async function vmRoutes(): Promise<{ method: string; path: string }[]> {
  const router = (await import('./vms.ts')).default as unknown as { stack: Layer[] };
  const found: { method: string; path: string }[] = [];
  const walk = (stack: Layer[]) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) found.push({ method, path: layer.route.path });
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(router.stack);
  return found;
}

function send(method: string, url: string) {
  const agent = request(app) as unknown as Record<string, (u: string) => request.Test>;
  const call = agent[method](url);
  return ['post', 'put', 'patch'].includes(method) ? call.send({ action: 'stop', name: 'snap', archive: 'x' }) : call;
}

test('every VM route is behind the /:node/:vmid guard', async () => {
  const routes = await vmRoutes();
  assert.ok(routes.length >= 30, `expected the full VM route table, found ${routes.length}`);
  for (const route of routes) {
    // The fleet list, /attention and /my-vlans take no VM identifiers;
    // everything else must start with the guarded prefix.
    if (['/', '/attention', '/my-vlans'].includes(route.path)) continue;
    assert.ok(
      route.path === '/:node/:vmid' || route.path.startsWith('/:node/:vmid/'),
      `${route.method.toUpperCase()} ${route.path} takes a VM id outside the guarded /:node/:vmid prefix`,
    );
  }
});

test('non-canonical VM ids are refused with 400 on every VM route, before any upstream request', async () => {
  const routes = (await vmRoutes()).filter((route) => route.path.startsWith('/:node/:vmid'));
  for (const id of NON_CANONICAL_IDS) {
    for (const route of routes) {
      const path = route.path
        .replace(':node', encodeURIComponent(node))
        .replace(':vmid', encodeURIComponent(id))
        .replace(':storage', 'local')
        .replace('*volid', 'backup/vzdump-qemu-500-2026_01_01-00_00_00.vma.zst')
        .replace(':snapname', 'snap')
        .replace(':disk', 'scsi1')
        .replace(':netInterface', 'net0');
      const res = await send(route.method, `/vms${path}`);
      assert.equal(res.status, 400, `${route.method.toUpperCase()} ${route.path} with id ${JSON.stringify(id)} answered ${res.status}`);
      assert.equal(res.body.field, 'vmid');
    }
  }
  assert.deepEqual(upstream, [], 'no request may reach Proxmox for a malformed VM id');
});

test('administrators get the same refusal: id validation is not an authorization question', async () => {
  session = { userId: adminId, isAdmin: true };
  for (const id of NON_CANONICAL_IDS) {
    const res = await request(app).post(`/vms/${encodeURIComponent(node)}/${encodeURIComponent(id)}/action`).send({ action: 'stop' });
    assert.equal(res.status, 400, id);
  }
  assert.deepEqual(upstream, []);
});

test('malformed node references are refused with 400', async () => {
  // ('..' alone cannot be sent as one segment: HTTP clients resolve it first.)
  for (const badNode of ['pve/../x', 'pve?x', '1~', '1~pve/x', '1~..', 'pve node', 'pve%00', 'pve#x']) {
    const res = await request(app).get(`/vms/${encodeURIComponent(badNode)}/500/config`);
    assert.equal(res.status, 400, badNode);
    assert.equal(res.body.field, 'node');
  }
  assert.deepEqual(upstream, []);
});

test('SSH config routes apply the same guard, and body-supplied ids are denied', async () => {
  for (const id of ['500/../501', '500?x', '0500']) {
    assert.equal((await request(app).get(`/ssh/config/${encodeURIComponent(node)}/${encodeURIComponent(id)}`)).status, 400, id);
    const scan = await request(app).post(`/ssh/config/${encodeURIComponent(node)}/${encodeURIComponent(id)}/scan-fingerprint`).send({ host: '10.0.0.5' });
    assert.equal(scan.status, 400, id);
    // /ssh/connect takes node and vmid in the body: the authorization helper
    // refuses an id that is not canonical, whoever asks.
    const connect = await request(app).post('/ssh/connect').send({ node, vmid: id, keyId: 1 });
    assert.equal(connect.status, 403, id);
  }
  assert.deepEqual(upstream, []);
});

test('a canonical id still reaches exactly the guest it names', async () => {
  const res = await request(app).post(`/vms/${encodeURIComponent(node)}/500/action`).send({ action: 'stop' });
  assert.equal(res.status, 200);
  assert.deepEqual(upstream, [{ method: 'POST', path: '/api2/json/nodes/pve/qemu/500/status/stop', search: '' }]);
});

test('the authorization helpers deny non-canonical ids for owners and admins alike', async () => {
  for (const id of NON_CANONICAL_IDS) {
    assert.equal(await vmAccess.userOwnsVm(ownerId, node, id), false, id);
    assert.equal(await vmAccess.userCanAccessVm(ownerId, node, id, false), false, id);
    assert.equal(await vmAccess.userCanAccessVm(adminId, node, id, true), false, id);
    assert.equal(await vmAccess.userCanPerformVmOp(ownerId, node, id, false, 'vm.power'), false, id);
    assert.equal(await vmAccess.userCanPerformVmOp(adminId, node, id, true, 'vm.power'), false, id);
  }
  // Canonical spellings keep working, as a string (route params) or a number.
  assert.equal(await vmAccess.userOwnsVm(ownerId, node, '500'), true);
  assert.equal(await vmAccess.userOwnsVm(ownerId, node, 500), true);
  assert.equal(await vmAccess.userCanPerformVmOp(ownerId, node, '500', false, 'vm.power'), true);
  assert.equal(await vmAccess.userCanPerformVmOp(adminId, node, 501, true, 'vm.power'), true);
});

test('the Proxmox client refuses malformed path values before any network I/O', async () => {
  const rejected = async (run: () => Promise<unknown>, message: RegExp) => {
    await assert.rejects(run, (err: Error & { statusCode?: number; submissionStarted?: boolean }) => {
      assert.match(err.message, message);
      assert.equal(err.statusCode, 400);
      assert.equal(err.submissionStarted, false);
      return true;
    });
  };
  for (const id of NON_CANONICAL_IDS) {
    await rejected(() => proxmox.vmAction(node, id, 'stop'), /Invalid VM id/);
    await rejected(() => proxmox.lxcAction(node, id, 'stop'), /Invalid VM id/);
    await rejected(() => proxmox.getVMStatus(node, id), /Invalid VM id/);
    await rejected(() => proxmox.getVMConfig(node, id), /Invalid VM id/);
    await rejected(() => proxmox.updateVMConfig(node, id, { cores: 2 }), /Invalid VM id/);
    await rejected(() => proxmox.getVNCTicket(node, id), /Invalid VM id/);
    await rejected(() => proxmox.getSnapshots(node, id), /Invalid VM id/);
    await rejected(() => proxmox.rollbackSnapshot(node, id, 'qemu', 'snap'), /Invalid VM id/);
    await rejected(() => proxmox.deleteVM(node, id), /Invalid VM id/);
    await rejected(() => proxmox.createVMBackup(node, id, {}), /Invalid VM id/);
    await rejected(() => proxmox.restoreVMBackup(node, id, 'local:backup/x', 'local'), /Invalid VM id/);
    await rejected(() => proxmox.getVMBackups(node, id), /Invalid VM id/);
    await rejected(() => proxmox.cloneVM(node, id, 600, 'clone'), /Invalid VM id/);
  }
  await rejected(() => proxmox.vmAction(node, 500, 'stop/../start'), /Invalid power action/);
  await rejected(() => proxmox.vmAction(node, 500, 'stop?x'), /Invalid power action/);
  await rejected(() => proxmox.getSnapshots(node, 500, 'qemu/../lxc'), /Invalid guest type/);
  await rejected(() => proxmox.getVMRRD(node, 500, 'storage', 'hour'), /Invalid guest type/);
  await rejected(() => proxmox.restoreVMBackup(node, 500, 'local:backup/x', 'local', 'qemu/x'), /Invalid guest type/);
  assert.deepEqual(upstream, []);
});

test('the VNC websocket path is built only from validated segments', () => {
  assert.equal(
    proxmox.vncWebsocketPath('pve', 'qemu', 500, 5900, 'PVEVNC:ticket+/='),
    '/api2/json/nodes/pve/qemu/500/vncwebsocket?port=5900&vncticket=PVEVNC%3Aticket%2B%2F%3D',
  );
  assert.equal(
    proxmox.vncWebsocketPath('pve', 'lxc', '500', '5901', 't'),
    '/api2/json/nodes/pve/lxc/500/vncwebsocket?port=5901&vncticket=t',
  );
  assert.throws(() => proxmox.vncWebsocketPath('pve', 'qemu', '500/../501', 5900, 't'), /Invalid VM id/);
  assert.throws(() => proxmox.vncWebsocketPath('pve', 'qemu/..', 500, 5900, 't'), /Invalid guest type/);
  assert.throws(() => proxmox.vncWebsocketPath('pve/..', 'qemu', 500, 5900, 't'), /Invalid node name/);
  for (const port of ['5900&x=1', '5900/..', '', '0', '70000', 5900.5, null, undefined]) {
    assert.throws(() => proxmox.vncWebsocketPath('pve', 'qemu', 500, port, 't'), /Invalid VNC port/, String(port));
  }
});
