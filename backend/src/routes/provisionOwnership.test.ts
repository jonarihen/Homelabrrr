import test, { before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users, pveHosts, provisionedVms, vmAssignments, vmLeases, vlans, userVlans, vmTemplates, cloudImages, notificationWebhooks } from '../db/schema/index.ts';
import { provisionAllocation } from '../utils/provisionIntent.ts';
import { operationPhase } from '../services/operationReconciliation.ts';
import { encodeNodeRef } from '../utils/nodeRef.ts';

let testDb: TestDatabase;
let app: express.Express;
let closeDb: () => Promise<void>;
let waitForBackgroundWork: () => Promise<void>;
let node: string;
let adminId: number;
let ownerId: number;
let otherId: number;
let isAdmin = true;
let sessionUserId: number | null = null;
let upid: string | null = 'UPID:test-create';
let task: Record<string, unknown> = { status: 'stopped', exitstatus: 'OK' };
let taskCalls = 0;
let liveVms: any[] = [];
let configName = 'new-vm';
let sourceDisks: Record<string, string> = {};
let submitFailure: Error | null = null;
let submitStatus = 200;
let allocatorFailure = false;
let constructionFailure = false;
let preSendFailure: Error | null = null;
let reusedSocket = false;
let configUpdateFailure = false;
let imageVirtualBytes: unknown = 20 * 1024 ** 3;
let imageFormat: unknown = 'qcow2';
let imageInfoFailure: Error | null = null;
let imageInfoStatus = 200;
const imageInfoRequests: string[] = [];
let taskGate: Promise<void> | null = null;
let onTaskRead: (() => void) | null = null;
let configDescription = '';
let configLock = '';
let postDescription = '';
let withFreshVmid: typeof import('../proxmox.ts').withFreshVmid;
const submittedVmids: number[] = [];
const diskResizes: Record<string, unknown>[] = [];
let storageAvail = 1024 ** 4;
let resizeTask: string | null = null;
let getNextVmid: typeof import('../proxmox.ts').getNextVmid;
let releaseVmid: typeof import('../proxmox.ts').releaseVmid;
let reviewerId: number;
let quota: typeof import('../utils/quota.ts');
let submitProvision: typeof import('../services/provisionOwnership.ts').submitProvision;
let reconcileInterruptedOperations: () => Promise<void>;
let runDatabaseMaintenance: typeof import('../services/databaseMaintenance.ts').runDatabaseMaintenance;
let cleanupOperationTracking: typeof import('../services/operationReconciliation.ts').cleanupOperationTracking;
const tagWrites: Record<string, unknown>[] = [];

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '55'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  ({ waitForBackgroundWork } = await import('../services/backgroundWork.ts'));
  const router = (await import('./provision.ts')).default;
  const operations = (await import('./operations.ts')).default;
  const adminRouter = (await import('./admin.ts')).default;
  const vmsRouter = (await import('./vms.ts')).default;
  ({ getNextVmid, releaseVmid, withFreshVmid } = await import('../proxmox.ts'));
  quota = await import('../utils/quota.ts');
  ({ submitProvision } = await import('../services/provisionOwnership.ts'));
  ({ reconcileInterruptedOperations } = await import('../db/init.ts'));
  ({ runDatabaseMaintenance } = await import('../services/databaseMaintenance.ts'));
  ({ cleanupOperationTracking } = await import('../services/operationReconciliation.ts'));
  const rows = await testDb.db.insert(users).values([
    { username: 'create-admin', password: 'x', is_admin: true },
    { username: 'create-owner', password: 'x', can_create_vms: true },
    { username: 'other-owner', password: 'x' },
  ]).returning({ id: users.id });
  [adminId, ownerId, otherId] = rows.map(row => row.id);
  const [reviewer] = await testDb.db.insert(users).values({ username: 'review-admin', password: 'x', is_admin: true })
    .returning({ id: users.id });
  reviewerId = reviewer.id;
  const [host] = await testDb.db.insert(pveHosts).values({
    name: 'fake-create-pve', host: 'pve.example', token_id: 'test@pve!portal', token_secret: 'test-secret',
  }).returning({ id: pveHosts.id });
  node = `${host.id}~pve`;
  const [vlan] = await testDb.db.insert(vlans).values({ name: 'create-network', tag: 200 })
    .returning({ id: vlans.id });
  await testDb.db.insert(userVlans).values({ user_id: ownerId, vlan_id: vlan.id });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = {
      userId: sessionUserId ?? (isAdmin ? adminId : ownerId),
      username: isAdmin ? 'create-admin' : 'create-owner',
      isAdmin,
      reauthenticatedAt: Date.now(),
    };
    next();
  });
  app.use('/vms', vmsRouter);
  app.use('/provision', router);
  app.use('/operations', operations);
  app.use('/admin', (req, _res, next) => {
    req.session = { userId: reviewerId, username: 'review-admin', isAdmin: true, reauthenticatedAt: Date.now() };
    next();
  }, adminRouter);
});

beforeEach(async t => {
  isAdmin = true;
  sessionUserId = null;
  upid = 'UPID:test-create';
  task = { status: 'stopped', exitstatus: 'OK' };
  taskCalls = 0;
  tagWrites.length = 0;
  liveVms = [];
  configName = 'new-vm';
  sourceDisks = { scsi0: 'local-lvm:vm-500-disk-0,size=20G' };
  submitFailure = null;
  submitStatus = 200;
  allocatorFailure = false;
  constructionFailure = false;
  preSendFailure = null;
  reusedSocket = false;
  configUpdateFailure = false;
  imageVirtualBytes = 20 * 1024 ** 3;
  imageFormat = 'qcow2';
  imageInfoFailure = null;
  imageInfoStatus = 200;
  imageInfoRequests.length = 0;
  taskGate = null;
  onTaskRead = null;
  configDescription = '';
  configLock = '';
  postDescription = '';
  submittedVmids.length = 0;
  diskResizes.length = 0;
  storageAvail = 1024 ** 4;
  resizeTask = null;
  await testDb.db.update(users).set({ max_cores: null, max_memory_gb: null, max_storage_gb: null }).where(eq(users.id, ownerId));
  t.mock.method(https, 'request', (url: URL, options: any, callback: any) => {
    if (constructionFailure && options.method === 'POST') throw new Error('Local request construction failed');
    const outgoing = new EventEmitter();
    let body = '';
    return Object.assign(outgoing, {
      write(chunk: string) { body += chunk; },
      setTimeout() {},
      destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(async () => {
          const socket = Object.assign(new EventEmitter(), { encrypted: true, connecting: !reusedSocket, authorized: reusedSocket });
          Object.assign(outgoing, { reusedSocket });
          outgoing.emit('socket', socket);
          if (preSendFailure && options.method === 'POST') { outgoing.emit('error', preSendFailure); return; }
          if (!reusedSocket) socket.emit('secureConnect');
          let data: unknown;
          let statusCode = options.method === 'POST' ? submitStatus : 200;
          const path = url.pathname;
          if (path.includes('/content/')) {
            imageInfoRequests.push(path);
            if (imageInfoFailure) { outgoing.emit('error', imageInfoFailure); return; }
            data = { size: imageVirtualBytes, used: 1024, format: imageFormat };
            statusCode = imageInfoStatus;
          }
          else if (path === '/api2/json/cluster/resources') {
            if (allocatorFailure) { outgoing.emit('error', new Error('Host unreachable')); return; }
            data = liveVms;
          }
          else if (path === '/api2/json/cluster/nextid') data = 100;
          else if (path === '/api2/json/storage') data = [];
          else if (path === '/api2/json/nodes/pve/storage') data = [{ storage: 'local-lvm', content: 'images', avail: 1024 ** 4, active: 1, enabled: 1 }];
          else if (path === '/api2/json/nodes/pve/status') {
            data = { cpuinfo: { sockets: 1, cores: 8 }, memory: { total: 64 * 1024 ** 3 } };
          } else if (path === '/api2/json/nodes/pve/storage/local-lvm/status') data = { avail: storageAvail };
          else if ((path === '/api2/json/nodes/pve/qemu' || path.endsWith('/clone')) && options.method === 'POST') {
            const submitted = JSON.parse(body);
            submittedVmids.push(Number(submitted.vmid ?? submitted.newid));
            postDescription = submitted.description || '';
            if (submitFailure) { outgoing.emit('error', submitFailure); return; }
            data = upid;
          }
          else if (path.includes('/tasks/')) { taskCalls += 1; onTaskRead?.(); if (taskGate) await taskGate; data = task; }
          else if (path.endsWith('/config') && options.method === 'GET') data = { name: configName, description: configDescription, lock: configLock, net0: 'virtio,bridge=vmbr0,tag=200', ...sourceDisks };
          else if (path.endsWith('/resize') && options.method === 'PUT') { diskResizes.push(JSON.parse(body)); data = resizeTask; }
          else if (path.endsWith('/config') && options.method === 'PUT') {
            if (configUpdateFailure) { outgoing.emit('error', new Error('Config rejected')); return; }
            tagWrites.push(JSON.parse(body)); data = null;
          }
          else assert.fail(`Unexpected PVE request: ${options.method} ${url}`);
          const incoming = Object.assign(new EventEmitter(), { statusCode });
          callback(incoming);
          incoming.emit('data', JSON.stringify({ data }));
          incoming.emit('end');
        });
      },
    });
  });
});

afterEach(async () => {
  await waitForBackgroundWork();
  await testDb.db.transaction(async tx => {
    await tx.delete(vmAssignments);
    await tx.delete(vmLeases);
    await tx.delete(provisionedVms);
    await tx.delete(notificationWebhooks);
  });
});

after(async () => {
  await closeDb?.();
  await testDb?.drop();
});

async function create(extra: Record<string, unknown> = {}) {
  const response = await request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId, ...extra });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}

async function ownership(vmid: number) {
  return {
    assignments: await testDb.db.select().from(vmAssignments).where(eq(vmAssignments.vmid, vmid)),
    leases: await testDb.db.select().from(vmLeases).where(eq(vmLeases.vmid, vmid)),
  };
}

async function provision(id: number) {
  const [row] = await testDb.db.select().from(provisionedVms).where(eq(provisionedVms.id, id));
  return row;
}

test('failed create task records its error but never creates assignment, lease, or tags', async () => {
  task = { status: 'stopped', exitstatus: 'unable to allocate disk' };
  const created = await create();
  assert.deepEqual(await ownership(created.vmid), { assignments: [], leases: [] });
  await waitForBackgroundWork();
  assert.equal(taskCalls, 1);
  assert.deepEqual(await ownership(created.vmid), { assignments: [], leases: [] });
  assert.deepEqual(tagWrites, []);
  const row = await provision(created.id);
  assert.equal(row.status, 'error');
  assert.equal(row.status_detail, 'unable to allocate disk');
  assert.equal((row.steps as any[]).find(step => step.key === 'create').status, 'error');
  assert.equal((row.steps as any[]).find(step => step.key === 'tags').status, 'pending');
});

test('a stopped create task without an OK exit status cannot grant ownership', async () => {
  task = { status: 'stopped' };
  const created = await create();
  await waitForBackgroundWork();
  assert.deepEqual(await ownership(created.vmid), { assignments: [], leases: [] });
  assert.equal((await provision(created.id)).status_detail, 'Task failed');
});

test('a timed-out create never creates ownership while the upstream task is still running', async t => {
  task = { status: 'running' };
  const setTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback: any, delay: number, ...args: any[]) =>
    setTimeout(callback, delay === 5000 ? 1 : delay, ...args));
  const created = await create();
  await waitForBackgroundWork();
  assert.equal(taskCalls, 120);
  assert.deepEqual(await ownership(created.vmid), { assignments: [], leases: [] });
  assert.deepEqual(tagWrites, []);
  assert.equal((await provision(created.id)).status, 'needs_review');
  assert.match((await provision(created.id)).status_detail!, /check the saved Proxmox task/);
});

test('successful create records ownership only after completion and before owner tag sync', async () => {
  const created = await create();
  assert.deepEqual(await ownership(created.vmid), { assignments: [], leases: [] });
  const completedAfter = Date.now();
  await waitForBackgroundWork();
  const rows = await ownership(created.vmid);
  assert.equal(rows.assignments.length, 1);
  assert.equal(rows.assignments[0].user_id, ownerId);
  assert.equal(rows.assignments[0].node, node);
  assert.equal(rows.leases.length, 1);
  assert.equal(rows.leases[0].created_by, 'create-admin');
  assert.ok(rows.leases[0].started_at!.getTime() >= completedAfter);
  assert.ok(String(tagWrites[0].tags).includes('create-owner'));
  assert.equal((await provision(created.id)).status, 'ready');
  const staleUsage = await quota.getUserResourceUsage(ownerId, testDb.db, []);
  const liveUsage = await quota.getUserResourceUsage(ownerId, testDb.db, [{
    vmid: created.vmid, maxcpu: 2, maxmem: 2 * 1024 ** 3, maxdisk: 20 * 1024 ** 3,
  }]);
  assert.deepEqual(staleUsage, { cores: 2, memoryGb: 2, diskGb: 20, vmCount: 1 });
  assert.deepEqual(liveUsage, staleUsage);
});

test('an admin create without an assignment still starts a lease after success', async () => {
  const created = await create({ assignTo: null });
  assert.deepEqual(await ownership(created.vmid), { assignments: [], leases: [] });
  await waitForBackgroundWork();
  const rows = await ownership(created.vmid);
  assert.equal(rows.assignments.length, 0);
  assert.equal(rows.leases.length, 1);
  assert.equal((await provision(created.id)).status, 'ready');
});

test('non-admin create ignores assignTo and self-assigns only after success', async () => {
  isAdmin = false;
  const created = await create({ assignTo: otherId, vlanTag: 200 });
  assert.deepEqual(await ownership(created.vmid), { assignments: [], leases: [] });
  await waitForBackgroundWork();
  const rows = await ownership(created.vmid);
  assert.equal(rows.assignments[0].user_id, ownerId);
  assert.equal(rows.leases[0].created_by, 'create-owner');
});

test('a synchronous create response still records ownership and lease', async () => {
  upid = null;
  const created = await create();
  await waitForBackgroundWork();
  const rows = await ownership(created.vmid);
  assert.equal(rows.assignments[0].user_id, ownerId);
  assert.equal(rows.leases.length, 1);
  assert.equal(taskCalls, 0);
  const row = await provision(created.id);
  assert.equal(row.status, 'ready');
  assert.equal((row.steps as any[]).find(step => step.key === 'create').status, 'done');
  assert.equal((row.steps as any[]).find(step => step.key === 'tags').status, 'done');
  assert.equal(operationPhase(row.steps), 'tags');
});

test('failed-create reconciliation reports legacy rows and reuse history without deleting legitimate ownership', async () => {
  const [failed] = await testDb.db.insert(provisionedVms).values({
    user_id: adminId, node, vmid: 900, name: 'failed-create', source_type: 'create', status: 'timeout', upid: 'UPID:old-create',
  }).returning({ id: provisionedVms.id });
  await testDb.db.insert(provisionedVms).values({
    user_id: otherId, node, vmid: 900, name: 'reused-vm', source_type: 'create', status: 'ready', upid: 'UPID:later-create',
  });
  await testDb.db.insert(vmAssignments).values({ user_id: otherId, node: 'pve', vmid: 900 });
  await testDb.db.insert(vmLeases).values({ node, vmid: 900, created_by: 'other-owner', renewal_count: 2 });
  const before = await ownership(900);
  task = { status: 'stopped', exitstatus: 'create failed' };
  const response = await request(app).post(`/operations/provision/${failed.id}/reconcile`).send({});
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.status, 'error');
  assert.equal(response.body.ownershipReview.automaticCleanup, false);
  assert.equal(response.body.ownershipReview.assignments[0].user_id, otherId);
  assert.equal(response.body.ownershipReview.leases[0].renewal_count, 2);
  assert.equal(response.body.ownershipReview.history.length, 2);
  assert.match(response.body.ownershipReview.detail, /does not prove absence/);
  assert.deepEqual(await ownership(900), before);
  const reloaded = await request(app).get('/operations');
  assert.equal(reloaded.status, 200, JSON.stringify(reloaded.body));
  const review = reloaded.body.operations.find((operation: any) => operation.id === failed.id && operation.type === 'provision').ownershipReview;
  assert.equal(review.assignments[0].user_id, otherId);
  assert.equal(review.leases[0].renewal_count, 2);
  assert.match(review.detail, /does not prove absence/);
});

async function savedSubmission(vmid: number) {
  return submitProvision({
    user_id: adminId, node, vmid: 0, name: 'new-vm', source_type: 'create', status: 'creating',
    steps: [{ key: 'reserve', status: 'done' }, { key: 'create', status: 'active' }, { key: 'tags', status: 'pending' }],
  }, { userId: ownerId, createdBy: 'create-admin', cores: 2, memoryMb: 2048, diskGb: 20 },
  async () => ({ vmid, result: `UPID:restart-${vmid}` }));
}

test('restart retains admin assignTo intent without access and manual verified success restores ownership atomically', async () => {
  const saved = await savedSubmission(910);
  assert.equal((await provision(saved.provisionId)).user_id, adminId);
  assert.equal(provisionAllocation((await provision(saved.provisionId)).steps)?.userId, ownerId);
  await reconcileInterruptedOperations();
  assert.equal((await provision(saved.provisionId)).status, 'needs_review');
  assert.deepEqual(await ownership(910), { assignments: [], leases: [] });
  liveVms = [{ vmid: 910, node: 'pve', type: 'qemu' }];
  const response = await request(app).post(`/operations/provision/${saved.provisionId}/resolve`).send({ status: 'ready' });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const owned = await ownership(910);
  assert.equal(owned.assignments[0].user_id, ownerId);
  assert.equal(owned.leases[0].created_by, 'create-admin');
  assert.equal((await provision(saved.provisionId)).status, 'ready');
  assert.equal(provisionAllocation((await provision(saved.provisionId)).steps)?.state, 'owned');
});

test('successful reconciliation records only upstream evidence and defers access until explicit adoption', async () => {
  const saved = await savedSubmission(911);
  await reconcileInterruptedOperations();
  liveVms = [{ vmid: 911, node: 'pve', type: 'qemu' }];
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await request(app).post(`/operations/provision/${saved.provisionId}/reconcile`).send({});
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.status, 'needs_review');
  }
  assert.deepEqual(await ownership(911), { assignments: [], leases: [] });
  assert.deepEqual(tagWrites, []);
  const adopted = await request(app).post(`/operations/provision/${saved.provisionId}/resolve`).send({ status: 'ready' });
  assert.equal(adopted.status, 200);
  assert.equal((await ownership(911)).assignments[0].user_id, ownerId);
});

test('manual ready refuses running tasks, absent VMs, name mismatch, and conflicting ownership', async () => {
  const saved = await savedSubmission(912);
  await reconcileInterruptedOperations();
  task = { status: 'running' };
  const resolve = () => request(app).post(`/operations/provision/${saved.provisionId}/resolve`).send({ status: 'ready' });
  assert.equal((await resolve()).status, 409);
  task = { status: 'stopped', exitstatus: 'OK' };
  assert.equal((await resolve()).status, 500);
  liveVms = [{ vmid: 912, node: 'pve', type: 'qemu' }];
  configName = 'different-vm';
  assert.equal((await resolve()).status, 409);
  assert.deepEqual(await ownership(912), { assignments: [], leases: [] });
  configName = 'new-vm';
  await testDb.db.insert(vmAssignments).values({ user_id: otherId, node, vmid: 912 });
  assert.equal((await resolve()).status, 409);
  assert.equal((await ownership(912)).leases.length, 0);
  assert.equal((await provision(saved.provisionId)).status, 'needs_review');
});

test('concurrent quota-limited creates admit only one reservation and release quota after task error', async () => {
  isAdmin = false;
  task = { status: 'stopped', exitstatus: 'disk failure' };
  await testDb.db.update(users).set({ max_cores: 2, max_memory_gb: 2, max_storage_gb: 20 }).where(eq(users.id, ownerId));
  const responses = await Promise.all([1, 2].map(() => request(app).post('/provision/create').send({ node, name: 'new-vm', vlanTag: 200 })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 403]);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId), { cores: 2, memoryGb: 2, diskGb: 20, vmCount: 1 });
  assert.equal((await testDb.db.select().from(vmAssignments)).length, 0);
  await waitForBackgroundWork();
  assert.deepEqual(await quota.getUserResourceUsage(ownerId), { cores: 0, memoryGb: 0, diskGb: 0, vmCount: 0 });
  await create({ vlanTag: 200 });
  await waitForBackgroundWork();
});

test('pending and interrupted allocations enforce each resource limit and release on confirmed failure', async () => {
  const saved = await savedSubmission(913);
  await testDb.db.update(users).set({ max_cores: 2, max_memory_gb: 2, max_storage_gb: 20 }).where(eq(users.id, ownerId));
  await assert.rejects(quota.assertUserQuota(ownerId, { addCores: 1 }), /CPU quota exceeded/);
  await assert.rejects(quota.assertUserQuota(ownerId, { addMemoryMb: 1 }), /Memory quota exceeded/);
  await assert.rejects(quota.assertUserQuota(ownerId, { addDiskGb: 1 }), /Storage quota exceeded/);
  await reconcileInterruptedOperations();
  await assert.rejects(quota.assertUserQuota(ownerId, { addCores: 1 }), /CPU quota exceeded/);
  task = { status: 'stopped', exitstatus: 'create failed' };
  const response = await request(app).post(`/operations/provision/${saved.provisionId}/reconcile`).send({});
  assert.equal(response.status, 200);
  await quota.assertUserQuota(ownerId, { addCores: 2, addMemoryMb: 2048, addDiskGb: 20 });
});

test('timeout reservations survive tracking cleanup and retention until an operator verifies the result', async () => {
  const saved = await savedSubmission(914);
  await testDb.db.update(provisionedVms).set({ status: 'timeout', created_at: new Date('2020-01-01') })
    .where(eq(provisionedVms.id, saved.provisionId));
  assert.equal((await cleanupOperationTracking(testDb.db, 'provision', saved.provisionId)).blocked, true);
  await runDatabaseMaintenance();
  assert.ok(await provision(saved.provisionId));
  assert.deepEqual(await quota.getUserResourceUsage(ownerId), { cores: 2, memoryGb: 2, diskGb: 20, vmCount: 1 });
});

test('clone and cloud-image submission persist the same owner intent and pending resource reservation', async () => {
  task = { status: 'stopped', exitstatus: 'deployment failed' };
  const [template] = await testDb.db.insert(vmTemplates).values({ name: 'quota-template', node, vmid: 500 })
    .returning({ id: vmTemplates.id });
  const [image] = await testDb.db.insert(cloudImages).values({
    name: 'quota-image', url: 'https://example.com/cloud.qcow2', node, storage: 'local',
    volid: 'local:import/cloud.qcow2', default_storage: 'local-lvm', status: 'ready',
  }).returning({ id: cloudImages.id });
  for (const [route, body] of [
    ['/clone', { templateId: template.id }],
    ['/from-image', { imageId: image.id, ciPassword: 'a-strong-cloud-password' }],
  ] as const) {
    const response = await request(app).post(`/provision${route}`).send({ ...body, name: 'new-vm', assignTo: ownerId });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const row = await provision(response.body.id);
    assert.equal(row.user_id, adminId);
    assert.equal(provisionAllocation(row.steps)?.userId, ownerId);
    assert.equal(provisionAllocation(row.steps)?.diskGb, 20);
    assert.deepEqual(await ownership(response.body.vmid), { assignments: [], leases: [] });
  }
  await waitForBackgroundWork();
  assert.deepEqual(await quota.getUserResourceUsage(ownerId), { cores: 0, memoryGb: 0, diskGb: 0, vmCount: 0 });
});

test('synchronous upstream rejection releases its reservation', async () => {
  await assert.rejects(submitProvision({
    user_id: adminId, node, vmid: 0, name: 'new-vm', status: 'creating', steps: [{ key: 'reserve' }],
  }, { userId: ownerId, createdBy: 'create-admin', cores: 2, memoryMb: 2048, diskGb: 20 },
  async () => { throw Object.assign(new Error('submission rejected'), { definitiveRejection: true }); }), /submission rejected/);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId), { cores: 0, memoryGb: 0, diskGb: 0, vmCount: 0 });
});

test('user deletion blocks submitting actors and intended owners until provisioning is resolved', async () => {
  const saved = await savedSubmission(920);
  await testDb.db.update(provisionedVms).set({ status: 'submitting' }).where(eq(provisionedVms.id, saved.provisionId));
  for (const id of [adminId, ownerId]) {
    const response = await request(app).delete(`/admin/users/${id}`);
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.ok(await provision(saved.provisionId));
  }
  await reconcileInterruptedOperations();
  liveVms = [{ vmid: 920, node: 'pve', type: 'qemu' }];
  const response = await request(app).post(`/operations/provision/${saved.provisionId}/resolve`).send({ status: 'ready' });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal((await ownership(920)).assignments[0].user_id, ownerId);
  assert.equal((await ownership(920)).leases[0].created_by, 'create-admin');
  const [terminalActor] = await testDb.db.insert(users).values({ username: 'terminal-actor', password: 'x' })
    .returning({ id: users.id });
  await testDb.db.insert(provisionedVms).values({ user_id: terminalActor.id, node, vmid: 921, name: 'finished', status: 'error' });
  assert.equal((await request(app).delete(`/admin/users/${terminalActor.id}`)).status, 200);
});

test('transport timeout and connection reset retain quota and durable VMID reservations without granting access', async () => {
  await testDb.db.update(users).set({ max_cores: 2 }).where(eq(users.id, ownerId));
  for (const error of [new Error('Proxmox request timeout'), Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })]) {
    submitFailure = error;
    const response = await request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId });
    assert.equal(response.status, 500);
    const [row] = await testDb.db.select().from(provisionedVms);
    assert.equal(row.status, 'needs_review');
    assert.equal(row.vmid, submittedVmids.at(-1));
    assert.ok(row.vmid > 0);
    assert.equal(provisionAllocation(row.steps)?.state, 'pending');
    assert.deepEqual(await ownership(row.vmid), { assignments: [], leases: [] });
    await assert.rejects(quota.assertUserQuota(ownerId, { addCores: 1 }), /CPU quota exceeded/);
    releaseVmid(row.vmid);
    const next = await getNextVmid();
    assert.notEqual(next, row.vmid);
    releaseVmid(next);
    await testDb.db.update(provisionedVms).set({ created_at: new Date('2020-01-01') }).where(eq(provisionedVms.id, row.id));
    await runDatabaseMaintenance();
    assert.ok(await provision(row.id));
    assert.equal((await cleanupOperationTracking(testDb.db, 'provision', row.id)).blocked, true);
    const ready = await request(app).post(`/operations/provision/${row.id}/resolve`).send({ status: 'ready' });
    assert.equal(ready.status, 403);
    await testDb.db.delete(provisionedVms);
  }
});

test('definitive upstream rejection frees quota but server errors stay reviewable', async () => {
  for (const [code, status] of [[400, 'error'], [500, 'needs_review']] as const) {
    submitStatus = code;
    const response = await request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId });
    assert.equal(response.status, 500);
    const [row] = await testDb.db.select().from(provisionedVms);
    assert.equal(row.status, status);
    assert.equal((await quota.getUserResourceUsage(ownerId)).vmCount, code === 400 ? 0 : 1);
    assert.deepEqual(await ownership(row.vmid), { assignments: [], leases: [] });
    await testDb.db.delete(provisionedVms);
  }
});

test('clone quota reserves actual source disks and rejects underreported unknown sizes', async () => {
  const [template] = await testDb.db.insert(vmTemplates).values({ name: 'large-quota-template', node, vmid: 501, default_disk_gb: 1 })
    .returning({ id: vmTemplates.id });
  sourceDisks = { scsi0: 'local-lvm:vm-501-disk-0,size=64G', scsi1: 'local-lvm:vm-501-disk-1,size=16G' };
  await testDb.db.update(users).set({ max_storage_gb: 79 }).where(eq(users.id, ownerId));
  const clone = () => request(app).post('/provision/clone').send({ templateId: template.id, name: 'new-vm', assignTo: ownerId, diskGb: 1 });
  assert.equal((await clone()).status, 403);
  assert.equal(submittedVmids.length, 0);
  await testDb.db.update(users).set({ max_storage_gb: 80 }).where(eq(users.id, ownerId));
  task = { status: 'stopped', exitstatus: 'clone failed' };
  const response = await clone();
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(provisionAllocation((await provision(response.body.id)).steps)?.diskGb, 80);
  assert.equal((await clone()).status, 403);
  await waitForBackgroundWork();
  sourceDisks = { scsi0: 'local-lvm:vm-501-disk-0' };
  assert.equal((await clone()).status, 503);
});

test('a request over the member\'s own limits is answered with the limit, not with the room on the host', async t => {
  const [template] = await testDb.db.insert(vmTemplates).values({ name: 'limits-template', node, vmid: 503, cloud_init: false, default_storage: 'local-lvm' })
    .returning({ id: vmTemplates.id });
  const [image] = await testDb.db.insert(cloudImages).values({
    name: 'limits-image', url: 'https://example.com/limits.qcow2', node, storage: 'local', volid: 'local:import/limits.qcow2', default_storage: 'local-lvm', status: 'ready', size: 1024,
  }).returning({ id: cloudImages.id });
  await testDb.db.update(users).set({ can_provision: true, max_cores: 4, max_memory_gb: 16, max_storage_gb: 100 }).where(eq(users.id, ownerId));
  // Hosts refuse what does not fit, instead of only noting it.
  const { getCapacitySettings, setCapacitySettings } = await import('../utils/capacity.ts');
  const { memoryMode } = await getCapacitySettings();
  await setCapacitySettings({ memoryMode: 'block' });
  t.after(async () => {
    await setCapacitySettings({ memoryMode });
    await testDb.db.update(users).set({ can_provision: null }).where(eq(users.id, ownerId));
  });
  isAdmin = false;
  const sizes: [Record<string, number>, RegExp][] = [
    [{ cores: 200, memoryGb: 2 }, /^CPU quota exceeded/],
    [{ cores: 2, memoryGb: 999 }, /^Memory quota exceeded/],
    [{ cores: 2, memoryGb: 2, diskGb: 5000 }, /^Storage quota exceeded/],
  ];
  for (const [path, body] of [
    ['from-image', { imageId: image.id, ciPassword: 'a-strong-cloud-password' }], ['clone', { templateId: template.id }], ['create', { node }],
  ] as [string, Record<string, unknown>][]) {
    for (const [size, message] of sizes) {
      const response = await request(app).post(`/provision/${path}`).send({ name: 'new-vm', vlanTag: 200, ...body, ...size, diskSize: `${size.diskGb || 20}G`, storage: 'local-lvm' });
      assert.equal(response.status, 403, `${path}: ${JSON.stringify(response.body)}`);
      assert.match(response.body.error, message, path);
    }
  }
  assert.equal(submittedVmids.length, 0);
});

test('allocator failures before POST release all pending resource reservations and permit retry', async () => {
  allocatorFailure = true;
  await assert.rejects(submitProvision({
    user_id: adminId, node, vmid: 0, name: 'new-vm', source_type: 'create', status: 'creating', steps: [{ key: 'reserve' }],
  }, { userId: ownerId, createdBy: 'create-admin', cores: 2, memoryMb: 2048, diskGb: 80 },
  onReserved => withFreshVmid(async () => { assert.fail('POST must not start'); }, { onReserved })), /globally unique VMID/);
  const [row] = await testDb.db.select().from(provisionedVms);
  assert.equal(row.vmid, 0);
  assert.equal(row.status, 'error');
  assert.equal(submittedVmids.length, 0);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId), { cores: 0, memoryGb: 0, diskGb: 0, vmCount: 0 });
  allocatorFailure = false;
  await quota.assertUserQuota(ownerId, { addCores: 2, addMemoryMb: 2048, addDiskGb: 80 });
});

test('local request construction failure after VMID allocation releases quota before any POST', async () => {
  constructionFailure = true;
  const response = await request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId });
  assert.equal(response.status, 500);
  const [row] = await testDb.db.select().from(provisionedVms);
  assert.ok(row.vmid > 0);
  assert.equal(row.status, 'error');
  assert.equal(submittedVmids.length, 0);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId), { cores: 0, memoryGb: 0, diskGb: 0, vmCount: 0 });
});

test('completed allocation remains accurate after cache expiry and job cleanup without double counting', async () => {
  const saved = await savedSubmission(930);
  const row = await provision(saved.provisionId);
  const steps = row.steps as any[];
  const allocation = steps.find(step => step.key === 'reserve').allocation;
  allocation.diskGb = 80;
  await testDb.db.update(provisionedVms).set({ steps, status: 'needs_review' }).where(eq(provisionedVms.id, row.id));
  liveVms = [{ vmid: 930, node: 'pve', type: 'qemu' }];
  assert.equal((await request(app).post(`/operations/provision/${row.id}/resolve`).send({ status: 'ready' })).status, 200);
  const completed = await provision(row.id);
  (completed.steps as any[]).find(step => step.key === 'reserve').allocation.ownedAt = 1;
  await testDb.db.update(provisionedVms).set({ steps: completed.steps, status: 'warning' }).where(eq(provisionedVms.id, row.id));
  const live = [{ vmid: 930, maxcpu: 2, maxmem: 2 * 1024 ** 3, maxdisk: 64 * 1024 ** 3 }];
  assert.deepEqual(await quota.getUserResourceUsage(ownerId, testDb.db, live), { cores: 2, memoryGb: 2, diskGb: 80, vmCount: 1 });
  await testDb.db.update(provisionedVms).set({ status: 'ready' }).where(eq(provisionedVms.id, row.id));
  assert.equal((await cleanupOperationTracking(testDb.db, 'provision', row.id)).ok, true);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId, testDb.db, live), { cores: 2, memoryGb: 2, diskGb: 80, vmCount: 1 });
  await testDb.db.update(users).set({ max_cores: 3, max_memory_gb: 3, max_storage_gb: 150 }).where(eq(users.id, ownerId));
  await assert.rejects(quota.assertUserQuota(ownerId, { addCores: 2 }, testDb.db, live), /CPU quota exceeded/);
  await assert.rejects(quota.assertUserQuota(ownerId, { addMemoryMb: 2048 }, testDb.db, live), /Memory quota exceeded/);
  await assert.rejects(quota.assertUserQuota(ownerId, { addDiskGb: 80 }, testDb.db, live), /Storage quota exceeded/);
});

test('lost-response recovery requires admin attestation and operation marker, not just matching name', async () => {
  submitFailure = new Error('Proxmox request timeout');
  assert.equal((await request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId })).status, 500);
  const [row] = await testDb.db.select().from(provisionedVms);
  assert.ok(postDescription.includes(provisionAllocation(row.steps)!.marker!));
  liveVms = [{ vmid: row.vmid, node: 'pve', type: 'qemu' }];
  const evidence = { status: 'ready', verified: true, evidence: 'Verified completed creation and disks in the Proxmox task log' };
  const resolve = (body: any) => request(app).post(`/operations/provision/${row.id}/resolve`).send(body);
  assert.equal((await resolve({ status: 'ready' })).status, 403);
  await testDb.db.update(users).set({ is_admin: false }).where(eq(users.id, adminId));
  configDescription = postDescription;
  assert.equal((await resolve(evidence)).status, 403);
  await testDb.db.update(users).set({ is_admin: true }).where(eq(users.id, adminId));
  configDescription = 'same name, no unique marker';
  assert.equal((await resolve(evidence)).status, 409);
  configDescription = postDescription;
  configLock = 'create';
  assert.equal((await resolve(evidence)).status, 409);
  configLock = '';
  const recovered = await resolve(evidence);
  assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  assert.equal((await ownership(row.vmid)).assignments[0].user_id, ownerId);
  assert.equal(provisionAllocation((await provision(row.id)).steps)?.recovery?.operatorId, adminId);
});

test('ownership conflict after successful task becomes actionable review instead of active forever', async () => {
  const created = await create();
  await testDb.db.insert(vmAssignments).values({ user_id: otherId, node, vmid: created.vmid });
  await waitForBackgroundWork();
  const row = await provision(created.id);
  assert.equal(row.status, 'needs_review');
  assert.match(row.status_detail!, /review the existing assignment/);
  assert.equal((await ownership(created.vmid)).assignments[0].user_id, otherId);
  assert.equal((await ownership(created.vmid)).leases.length, 0);
});

test('reconcile loses its conditional claim to explicit failure and never grants ownership', async () => {
  const saved = await savedSubmission(931);
  await reconcileInterruptedOperations();
  let release!: () => void;
  taskGate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { onTaskRead = resolve; });
  const reconcile = request(app).post(`/operations/provision/${saved.provisionId}/reconcile`).send({}).then(response => response);
  await started;
  const failed = await request(app).post(`/operations/provision/${saved.provisionId}/resolve`).send({ status: 'error' });
  assert.equal(failed.status, 200);
  release();
  assert.equal((await reconcile).status, 409);
  assert.equal((await provision(saved.provisionId)).status, 'error');
  assert.deepEqual(await ownership(931), { assignments: [], leases: [] });
});

test('protected legacy timeout can recover through the same operation resolution endpoint', async () => {
  const saved = await savedSubmission(932);
  await testDb.db.update(provisionedVms).set({ status: 'timeout' }).where(eq(provisionedVms.id, saved.provisionId));
  liveVms = [{ vmid: 932, node: 'pve', type: 'qemu' }];
  const response = await request(app).post(`/operations/provision/${saved.provisionId}/resolve`).send({ status: 'ready' });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal((await ownership(932)).assignments[0].user_id, ownerId);
});

test('cloud-image volume verification addresses the selected host, node and remapped source storage without SSH', async () => {
  const { getCloudImageVirtualSizeGb, imageVirtualSizeGb } = await import('../utils/cloudImageSize.ts');
  const [host] = await testDb.db.select().from(pveHosts);
  assert.ok(!host.ssh_host);
  assert.ok(!host.ssh_secret);
  const peer = { ...host, id: 42, host: 'peer.example' };
  const calls: string[] = [];
  const dependencies = {
    getHost: async (id: number) => { assert.equal(id, peer.id); return peer; },
    hostGet: async (selected: typeof peer, path: string) => {
      assert.equal(selected, peer);
      calls.push(path);
      return { size: 64.5 * 1024 ** 3, used: 1024, format: 'qcow2' };
    },
  };
  const size = await getCloudImageVirtualSizeGb({ node: encodeNodeRef(peer.id, 'pve-peer'), volid: 'peer-nfs:import/ubuntu.qcow2' }, dependencies);
  assert.equal(size, 64.5);
  assert.deepEqual(calls, ['/nodes/pve-peer/storage/peer-nfs/content/peer-nfs%3Aimport%2Fubuntu.qcow2']);
  for (const format of ['qcow2', 'raw', 'vmdk']) {
    assert.equal(imageVirtualSizeGb({ size: 64.5 * 1024 ** 3, used: 1024, format }), 64.5);
  }
  for (const invalid of [null, undefined, [], 'invalid JSON', { used: 1024, format: 'qcow2' }]) {
    assert.throws(() => imageVirtualSizeGb(invalid), /Cannot read/);
  }
});

test('cloud-image volume verification rejects ambiguous hosts and unsafe paths before any lookup', async () => {
  const { getCloudImageVirtualSizeGb } = await import('../utils/cloudImageSize.ts');
  const dependencies = {
    getHost: async () => { assert.fail('Invalid image must not resolve a host'); },
    hostGet: async () => { assert.fail('Invalid image must not query Proxmox'); },
  };
  for (const image of [
    { node: 'pve', volid: 'local:import/ubuntu.qcow2' },
    { node: '1~../other', volid: 'local:import/ubuntu.qcow2' },
    { node: '1~..', volid: 'local:import/ubuntu.qcow2' },
    { node: '1~pve', volid: '..:import/ubuntu.qcow2' },
    { node: '1~pve', volid: 'local:import/../ubuntu.qcow2' },
    { node: '1~pve', volid: 'local:iso/ubuntu.iso' },
    { node: '1~pve', volid: 'local:import/ubuntu.qcow2?other=1' },
  ]) {
    await assert.rejects(getCloudImageVirtualSizeGb(image, dependencies), /host-specific cloud image volume/);
  }
  await assert.rejects(getCloudImageVirtualSizeGb({ node: '1~pve', volid: 'local:import/ubuntu.qcow2' }, {
    getHost: async () => undefined,
    hostGet: dependencies.hostGet,
  }), /Proxmox host.*not configured/);
});

test('cloud-image imports without host SSH reserve API virtual disk minimum for quota, pending usage and durable floor', async () => {
  const [image] = await testDb.db.insert(cloudImages).values({
    name: 'large-import-image', url: 'https://example.com/large.qcow2', node, storage: 'local',
    volid: 'local:import/large.qcow2', default_storage: 'local-lvm', status: 'ready', size: 1024,
  }).returning({ id: cloudImages.id });
  imageVirtualBytes = 64 * 1024 ** 3;
  await testDb.db.update(users).set({ max_storage_gb: 63 }).where(eq(users.id, ownerId));
  const deploy = () => request(app).post('/provision/from-image').send({ imageId: image.id, name: 'new-vm', assignTo: ownerId, diskGb: 5, ciPassword: 'strong-import-password' });
  assert.equal((await deploy()).status, 403);
  assert.equal(submittedVmids.length, 0);
  await testDb.db.update(users).set({ max_storage_gb: 64 }).where(eq(users.id, ownerId));
  task = { status: 'stopped', exitstatus: 'import failed' };
  const created = await deploy();
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(provisionAllocation((await provision(created.body.id)).steps)?.diskGb, 64);
  assert.equal((await quota.getUserResourceUsage(ownerId)).diskGb, 64);
  assert.equal((await deploy()).status, 403);
  await waitForBackgroundWork();
  assert.equal((await quota.getUserResourceUsage(ownerId)).diskGb, 0);
  task = { status: 'stopped', exitstatus: 'OK' };
  const successful = await deploy();
  assert.equal(successful.status, 200, JSON.stringify(successful.body));
  await waitForBackgroundWork();
  assert.equal((await ownership(successful.body.vmid)).assignments[0].resource_allocation!.diskGb, 64);
  assert.equal((await provision(successful.body.id)).status, 'ready');
  assert.deepEqual(diskResizes, [{ disk: 'scsi0', size: '64G' }]);
  assert.ok(imageInfoRequests.length > 0);
  assert.ok(imageInfoRequests.every(path => path === '/api2/json/nodes/pve/storage/local/content/local%3Aimport%2Flarge.qcow2'));
  const submittedCount = submittedVmids.length;
  for (const invalid of [undefined, null, 0, -1, 1.5, '68719476736', Number.MAX_SAFE_INTEGER + 1]) {
    imageVirtualBytes = invalid;
    assert.equal((await deploy()).status, 503);
  }
  imageVirtualBytes = 64 * 1024 ** 3;
  for (const format of [undefined, null, 'iso', ['qcow2'], { format: 'qcow2' }]) {
    imageFormat = format;
    assert.equal((await deploy()).status, 503);
  }
  imageFormat = 'qcow2';
  for (const status of [401, 403, 404, 500]) {
    imageInfoStatus = status;
    assert.equal((await deploy()).status, 503);
  }
  imageInfoStatus = 200;
  imageInfoFailure = new Error('Proxmox request timeout');
  assert.equal((await deploy()).status, 503);
  assert.equal(submittedVmids.length, submittedCount);
});

test('hardware success refreshes durable CPU/memory while preserving all-disk usage and failures leave it untouched', async () => {
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 950, resource_allocation: { cores: 8, memoryMb: 8192, diskGb: 80 } });
  const saved = await savedSubmission(950);
  const row = await provision(saved.provisionId);
  const steps = row.steps as any[];
  Object.assign(steps[0].allocation, { state: 'owned', cores: 8, memoryMb: 8192, diskGb: 80 });
  await testDb.db.update(provisionedVms).set({ status: 'ready', steps }).where(eq(provisionedVms.id, row.id));
  const update = (cores: number, memory: number) => request(app).put(`/vms/${node}/950/hardware`).send({ cores, memory });
  assert.equal((await update(2, 2048)).status, 200);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId, testDb.db, []), { cores: 2, memoryGb: 2, diskGb: 80, vmCount: 1 });
  assert.equal((await update(6, 6144)).status, 200);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId, testDb.db, []), { cores: 6, memoryGb: 6, diskGb: 80, vmCount: 1 });
  configUpdateFailure = true;
  assert.equal((await update(1, 1024)).status, 500);
  assert.deepEqual(await quota.getUserResourceUsage(ownerId, testDb.db, []), { cores: 6, memoryGb: 6, diskGb: 80, vmCount: 1 });
});

test('a pending CPU reduction on a running VM is measured against what the quota still counts', async (t) => {
  await testDb.db.update(users).set({ can_edit_vm_hardware: true, max_cores: 6, max_memory_gb: null, max_storage_gb: null }).where(eq(users.id, ownerId));
  await testDb.db.delete(vmAssignments).where(eq(vmAssignments.user_id, ownerId));
  // Still running with 6 cores; the portal has already recorded a pending change to 4.
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 970, resource_allocation: { cores: 4, memoryMb: 2048, diskGb: 20 } });
  liveVms = [{ vmid: 970, node: 'pve', type: 'qemu', maxcpu: 6, maxmem: 2 * 1024 ** 3, maxdisk: 20 * 1024 ** 3 }];
  sourceDisks = { cores: '4', sockets: '1', memory: '2048', scsi0: 'local-lvm:vm-970-disk-0,size=20G' };
  // The cluster list is cached; step past it so this VM is in the listing.
  const later = Date.now() + 3_600_000;
  t.mock.method(Date, 'now', () => later);
  isAdmin = false;
  const cores = (value: number) => request(app).put(`/vms/${node}/970/hardware`).send({ cores: value });
  assert.equal((await cores(8)).status, 403);
  assert.equal((await cores(5)).status, 200);
  await testDb.db.update(users).set({ can_edit_vm_hardware: false, max_cores: null }).where(eq(users.id, ownerId));
  await testDb.db.delete(vmAssignments).where(eq(vmAssignments.vmid, 970));
});

test('recovered clone/import first phases never grant access even with admin attestation and matching marker', async () => {
  for (const source_type of ['template', 'cloudimage']) {
    for (const upid of ['UPID:initial-phase', '']) {
      const saved = await savedSubmission(951);
      const row = await provision(saved.provisionId);
      await testDb.db.update(provisionedVms).set({ source_type, status: 'needs_review', upid }).where(eq(provisionedVms.id, row.id));
      liveVms = [{ vmid: 951, node: 'pve', type: 'qemu' }];
      configDescription = provisionAllocation(row.steps)!.marker!;
      if (upid) assert.equal((await request(app).post(`/operations/provision/${row.id}/reconcile`).send({})).status, 200);
      const response = await request(app).post(`/operations/provision/${row.id}/resolve`).send({ status: 'ready', verified: true, evidence: 'Reviewed first phase in Proxmox' });
      assert.equal(response.status, 409);
      assert.match(response.body.error, /cloud-init credentials, VLAN/);
      assert.deepEqual(await ownership(951), { assignments: [], leases: [] });
      assert.deepEqual(tagWrites, []);
      await testDb.db.delete(provisionedVms);
    }
  }
});

test('DNS, refused TCP and certificate failures release reservations but connected/reused-socket losses remain ambiguous', async () => {
  for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'CERT_HAS_EXPIRED']) {
    preSendFailure = Object.assign(new Error(code), { code });
    const response = await request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId });
    assert.equal(response.status, 500);
    const [row] = await testDb.db.select().from(provisionedVms);
    assert.equal(row.status, 'error');
    assert.equal((await quota.getUserResourceUsage(ownerId)).vmCount, 0);
    assert.equal(submittedVmids.length, 0);
    await testDb.db.delete(provisionedVms);
  }
  preSendFailure = null;
  reusedSocket = true;
  submitFailure = Object.assign(new Error('partial request reset'), { code: 'ECONNRESET' });
  assert.equal((await request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId })).status, 500);
  const [row] = await testDb.db.select().from(provisionedVms);
  assert.equal(row.status, 'needs_review');
  assert.equal((await quota.getUserResourceUsage(ownerId)).vmCount, 1);
});

test('normal clone configuration failure leaves inherited credentials/VLAN unassigned and reviewable', async () => {
  const [template] = await testDb.db.insert(vmTemplates).values({ name: 'config-failure-template', node, vmid: 502, cloud_init: true })
    .returning({ id: vmTemplates.id });
  configUpdateFailure = true;
  const response = await request(app).post('/provision/clone').send({ templateId: template.id, name: 'new-vm', assignTo: ownerId, vlanTag: 200, ciPassword: 'strong-clone-password' });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  await waitForBackgroundWork();
  assert.equal((await provision(response.body.id)).status, 'needs_review');
  assert.deepEqual(await ownership(response.body.vmid), { assignments: [], leases: [] });
});

test('manual successful recovery sends the finished event and ambiguous review emits no terminal notification', async t => {
  const sent: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: any, options: any) => { sent.push(JSON.parse(options.body)); return { ok: true }; });
  await testDb.db.insert(notificationWebhooks).values({ name: 'deployment-events', url: 'https://example.com/webhook', event_types: ['deployment.finished', 'deployment.failed'] });
  const saved = await savedSubmission(952);
  await reconcileInterruptedOperations();
  const { notifyDeployment } = await import('../services/deploymentNotification.ts');
  await notifyDeployment(saved.provisionId);
  assert.deepEqual(sent, []);
  liveVms = [{ vmid: 952, node: 'pve', type: 'qemu' }];
  const response = await request(app).post(`/operations/provision/${saved.provisionId}/resolve`).send({ status: 'ready' });
  assert.equal(response.status, 200);
  assert.equal(sent[0].embeds[0].title, 'VM deployment finished');
});

test('deployment notifications defer ambiguous states and classify final recovery as finished', async () => {
  const { deploymentTerminalEvent } = await import('../services/deploymentNotification.ts');
  for (const status of ['needs_review', 'timeout', 'creating']) assert.equal(deploymentTerminalEvent(status), null);
  assert.equal(deploymentTerminalEvent('ready'), 'deployment.finished');
  assert.equal(deploymentTerminalEvent('warning'), 'deployment.finished');
  assert.equal(deploymentTerminalEvent('error'), 'deployment.failed');
});

test('successful upstream reconciliation does not classify existing ownership as failed-create leftovers', async () => {
  const [saved] = await testDb.db.insert(provisionedVms).values({
    user_id: adminId, node, vmid: 901, name: 'interrupted-create', source_type: 'create', status: 'needs_review', upid: 'UPID:saved-create',
  }).returning({ id: provisionedVms.id });
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 901 });
  await testDb.db.insert(vmLeases).values({ node, vmid: 901, created_by: 'create-admin' });
  const before = await ownership(901);
  const response = await request(app).post(`/operations/provision/${saved.id}/reconcile`).send({});
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.status, 'needs_review');
  assert.equal(response.body.ownershipReview, null);
  assert.deepEqual(await ownership(901), before);
});

test('clone and create accept only whole positive cores and disk sizes, charged as built', async () => {
  const [template] = await testDb.db.insert(vmTemplates).values({ name: 'strict-size-template', node, vmid: 532, default_disk_gb: 20 })
    .returning({ id: vmTemplates.id });
  const clone = (extra: Record<string, unknown>) => request(app).post('/provision/clone')
    .send({ templateId: template.id, name: 'new-vm', assignTo: ownerId, ...extra });
  for (const bad of [{ cores: 0 }, { cores: '0' }, { cores: '2.5' }, { diskGb: '+500' }, { diskGb: 1.5 }, { diskGb: 0 }]) {
    assert.equal((await clone(bad)).status, 400, JSON.stringify(bad));
  }
  const create = (diskSize: unknown) => request(app).post('/provision/create').send({ node, name: 'new-vm', assignTo: ownerId, diskSize });
  assert.equal((await create('1.5G')).status, 400);
  assert.equal((await create('+5G')).status, 400);
  assert.equal(submittedVmids.length, 0);

  const cloned = await clone({ cores: '4', diskGb: '40' });
  assert.equal(cloned.status, 200, JSON.stringify(cloned.body));
  const allocation = provisionAllocation((await provision(cloned.body.id)).steps);
  assert.equal(allocation?.cores, 4);
  assert.equal(allocation?.diskGb, 40);
  await waitForBackgroundWork();
  assert.deepEqual(diskResizes, [{ disk: 'scsi0', size: '40G' }]);

  const created = await create('30G');
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(provisionAllocation((await provision(created.body.id)).steps)?.diskGb, 30);
});

test('operator hardware edits and disk growth are charged to the VM owner and keep counting', async () => {
  await testDb.db.update(users).set({ can_edit_vm_hardware: true, can_operate_all_vms: true }).where(eq(users.id, otherId));
  await testDb.db.update(users).set({ max_cores: 4, max_storage_gb: 100 }).where(eq(users.id, ownerId));
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 960 });
  sourceDisks = { scsi0: 'local-lvm:vm-960-disk-0,size=20G', scsi1: 'local-lvm:vm-960-disk-1,size=10G' };
  isAdmin = false;
  sessionUserId = otherId;
  const resize = (size: string) => request(app).put(`/vms/${node}/960/resize-disk`).send({ disk: 'scsi1', size });
  assert.equal((await resize('+50G')).status, 200);
  assert.equal((await quota.getUserResourceUsage(ownerId, testDb.db, [])).diskGb, 80);
  // A second growth of a non-boot disk must not slip past the owner's storage quota.
  assert.equal((await resize('+50G')).status, 403);
  assert.equal(diskResizes.length, 1);
  // The operator has no quota of their own; the owner's CPU quota still applies.
  assert.equal((await request(app).put(`/vms/${node}/960/hardware`).send({ cores: 8 })).status, 403);
  await testDb.db.update(users).set({ can_edit_vm_hardware: false, can_operate_all_vms: false }).where(eq(users.id, otherId));
});

test('absolute resizes measure fresh sizes and conflicting owner aliases fail closed', async () => {
  await testDb.db.update(users).set({ can_edit_vm_hardware: true, can_operate_all_vms: true }).where(eq(users.id, otherId));
  await testDb.db.update(users).set({ max_storage_gb: 100 }).where(eq(users.id, ownerId));
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 961 });
  sourceDisks = { scsi0: 'local-lvm:vm-961-disk-0,size=20G', scsi1: 'local-lvm:vm-961-disk-1,size=10G' };
  isAdmin = false;
  sessionUserId = otherId;
  const resize = (vmid: number, size: string) => request(app).put(`/vms/${node}/${vmid}/resize-disk`).send({ disk: 'scsi1', size });
  assert.equal((await resize(961, '30G')).status, 200);
  sourceDisks = { ...sourceDisks, scsi1: 'local-lvm:vm-961-disk-1,size=30G' };
  assert.equal((await resize(961, '40G')).status, 200);
  // 30 GB of disks at the start plus 30 GB of growth, not a delta from a stale cached size.
  assert.equal((await quota.getUserResourceUsage(ownerId, testDb.db, [])).diskGb, 60);

  await testDb.db.insert(vmAssignments).values([
    { user_id: ownerId, node, vmid: 962 },
    { user_id: otherId, node: 'pve', vmid: 962 },
  ]);
  assert.equal((await resize(962, '+1G')).status, 409);
  assert.equal(diskResizes.length, 2);
  await testDb.db.update(users).set({ can_edit_vm_hardware: false, can_operate_all_vms: false }).where(eq(users.id, otherId));
});

test('admin resize and hardware edit with conflicting owner aliases answer 409 and charge nobody', async () => {
  await testDb.db.insert(vmAssignments).values([
    { user_id: ownerId, node, vmid: 963, resource_allocation: { cores: 2, memoryMb: 2048, diskGb: 30 } },
    { user_id: otherId, node: 'pve', vmid: 963, resource_allocation: { cores: 2, memoryMb: 2048, diskGb: 30 } },
  ]);
  sourceDisks = { scsi0: 'local-lvm:vm-963-disk-0,size=20G', scsi1: 'local-lvm:vm-963-disk-1,size=10G' };
  assert.equal((await request(app).put(`/vms/${node}/963/resize-disk`).send({ disk: 'scsi1', size: '+10G' })).status, 409);
  assert.equal((await request(app).put(`/vms/${node}/963/hardware`).send({ cores: 4 })).status, 409);
  assert.equal(diskResizes.length, 0);
  assert.equal(tagWrites.length, 0);
  const rows = await testDb.db.select().from(vmAssignments).where(eq(vmAssignments.vmid, 963));
  assert.deepEqual(rows.map(row => row.resource_allocation?.diskGb), [30, 30]);
});

test('disk growth is checked against every existing disk, not just the boot disk', async () => {
  await testDb.db.update(users).set({ can_edit_vm_hardware: true }).where(eq(users.id, ownerId));
  await testDb.db.update(users).set({ max_storage_gb: 100 }).where(eq(users.id, ownerId));
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 964 });
  sourceDisks = { scsi0: 'local-lvm:vm-964-disk-0,size=20G', scsi1: 'local-lvm:vm-964-disk-1,size=70G' };
  liveVms = [{ vmid: 964, node: 'pve', type: 'qemu', maxcpu: 2, maxmem: 2 * 1024 ** 3, maxdisk: 20 * 1024 ** 3 }];
  isAdmin = false;
  const resize = (size: string) => request(app).put(`/vms/${node}/964/resize-disk`).send({ disk: 'scsi1', size });
  assert.equal((await resize('+20G')).status, 403);
  assert.equal(diskResizes.length, 0);
  assert.equal((await testDb.db.select().from(vmAssignments).where(eq(vmAssignments.vmid, 964)))[0].resource_allocation, null);
  assert.equal((await resize('+10G')).status, 200);
  assert.equal((await quota.getUserResourceUsage(ownerId, testDb.db, [])).diskGb, 100);
  await testDb.db.update(users).set({ can_edit_vm_hardware: false }).where(eq(users.id, ownerId));
});

test('the owner of a VM grows its disk without the hardware right, up to their quota and the free storage', async () => {
  await testDb.db.update(users).set({ max_storage_gb: 100 }).where(eq(users.id, ownerId));
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 966 });
  sourceDisks = { scsi0: 'local-lvm:vm-966-disk-0,size=20G', ide2: 'local-lvm:vm-966-cloudinit,media=cdrom,size=4M' };
  isAdmin = false;
  const resize = (size: string, disk = 'scsi0') => request(app).put(`/vms/${node}/966/resize-disk`).send({ disk, size });

  for (const size of ['10G', '20G', '+0G']) {
    const res = await resize(size);
    assert.equal(res.status, 400, size);
    assert.match(res.body.error, /can only grow/);
  }
  assert.equal((await resize('+10G', 'scsi5')).status, 404);
  assert.equal((await resize('+10G', 'ide2')).status, 404);
  assert.equal((await resize('101G')).status, 403);
  storageAvail = 5 * 1024 ** 3;
  const full = await resize('60G');
  assert.equal(full.status, 400);
  assert.match(full.body.error, /Not enough space on storage/);
  assert.equal(diskResizes.length, 0);

  storageAvail = 1024 ** 4;
  // A task that fails has changed nothing, so nothing is charged.
  resizeTask = 'UPID:resize';
  task = { status: 'stopped', exitstatus: 'volume has snapshots' };
  assert.equal((await resize('60G')).status, 500);
  assert.equal((await quota.getUserResourceUsage(ownerId, testDb.db, [])).diskGb, 0);
  diskResizes.length = 0;
  task = { status: 'stopped', exitstatus: 'OK' };
  assert.equal((await resize('60G')).status, 200);
  assert.deepEqual(diskResizes, [{ disk: 'scsi0', size: '60G' }]);
  assert.equal((await quota.getUserResourceUsage(ownerId, testDb.db, [])).diskGb, 60);
  // CPU and memory still need the right, and so does somebody else's disk.
  assert.equal((await request(app).put(`/vms/${node}/966/hardware`).send({ cores: 1 })).status, 403);
  await testDb.db.update(users).set({ can_operate_all_vms: true }).where(eq(users.id, otherId));
  sessionUserId = otherId;
  assert.equal((await resize('70G')).status, 403);
  await testDb.db.update(users).set({ can_operate_all_vms: false }).where(eq(users.id, otherId));
});

test('a disk without a readable size blocks member growth but admins still record the measurable total', async () => {
  await testDb.db.update(users).set({ can_edit_vm_hardware: true }).where(eq(users.id, ownerId));
  await testDb.db.update(users).set({ max_storage_gb: 1000 }).where(eq(users.id, ownerId));
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 965 });
  sourceDisks = { scsi0: 'local-lvm:vm-965-disk-0,size=20G', scsi1: '/dev/disk/by-id/ata-passthrough' };
  isAdmin = false;
  const resize = () => request(app).put(`/vms/${node}/965/resize-disk`).send({ disk: 'scsi0', size: '+10G' });
  assert.equal((await resize()).status, 409);
  assert.equal(diskResizes.length, 0);
  assert.equal((await testDb.db.select().from(vmAssignments).where(eq(vmAssignments.vmid, 965)))[0].resource_allocation, null);
  isAdmin = true;
  assert.equal((await resize()).status, 200);
  assert.equal((await quota.getUserResourceUsage(ownerId, testDb.db, [])).diskGb, 30);
  await testDb.db.update(users).set({ can_edit_vm_hardware: false }).where(eq(users.id, ownerId));
});
