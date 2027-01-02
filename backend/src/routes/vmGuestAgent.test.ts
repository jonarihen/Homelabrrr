// GET/PUT /vms/:node/:vmid/guest-agent against a fake Proxmox API: which state
// is reported when, who may change the settings, and what reaches Proxmox.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { auditLog, pveHosts, users, vmAssignments } from '../db/schema/index.ts';

type Answer = { status?: number; data?: unknown; body?: string };

let testDb: TestDatabase;
let app: express.Express;
let closeDb: () => Promise<void>;
let url: string;
let ownerId: number;
let viewerId: number;
let strangerId: number;
let sessionUser: number;

let answers: Record<string, Answer>;
let calls: Array<{ method: string; path: string; body: any }>;
const originalRequest = https.request;

const GUEST: Record<string, Answer> = {
  'GET qemu/101/agent/info': { data: { result: { version: '9.2.0' } } },
  'GET qemu/101/agent/get-host-name': { data: { result: { 'host-name': 'web-01' } } },
  'GET qemu/101/agent/get-osinfo': { data: { result: { 'pretty-name': 'Ubuntu 26.04 LTS', 'kernel-release': '7.0.0-12-generic', machine: 'x86_64' } } },
  'GET qemu/101/agent/get-timezone': { data: { result: { zone: 'CET', offset: 3600 } } },
  'GET qemu/101/agent/get-users': { data: { result: [{ user: 'ubuntu' }] } },
  'GET qemu/101/agent/get-fsinfo': { data: { result: [{ name: 'sda1', mountpoint: '/', type: 'ext4', 'used-bytes': 25, 'total-bytes': 100 }] } },
  'GET qemu/101/agent/network-get-interfaces': { data: { result: [{ name: 'eth0', 'hardware-address': 'bc:24:11:00:00:01', 'ip-addresses': [{ 'ip-address': '10.0.0.5', prefix: 24 }] }] } },
};
const agentCalls = () => calls.filter((call) => call.path.includes('/agent/'));
const pending = (entry: object | null, status = 'running') => {
  answers['GET qemu/101/pending'] = { data: [{ key: 'cores', value: 2 }, ...(entry ? [{ key: 'agent', ...entry }] : [])] };
  answers['GET qemu/101/status/current'] = { data: { status } };
};

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '66'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const { default: vmsRouter } = await import('./vms.ts');

  https.request = ((target: URL, options: https.RequestOptions, cb: (res: EventEmitter & { statusCode: number }) => void) => {
    const req = new EventEmitter() as any;
    let sent = '';
    req.setTimeout = () => {};
    req.destroy = (err?: Error) => { if (err) req.emit('error', err); };
    req.write = (chunk: string) => { sent += chunk; };
    req.end = () => {
      const path = target.pathname.replace('/api2/json/nodes/pve1/', '');
      calls.push({ method: options.method || 'GET', path, body: sent ? JSON.parse(sent) : undefined });
      const answer = answers[`${options.method} ${path}`] ?? { status: 500, body: 'no such guest' };
      const res = Object.assign(new EventEmitter(), { statusCode: answer.status ?? 200 });
      cb(res);
      res.emit('data', answer.body ?? JSON.stringify({ data: answer.data ?? null }));
      res.emit('end');
    };
    return req;
  }) as unknown as typeof https.request;

  const [host] = await testDb.db.insert(pveHosts).values({
    name: 'pve-test', host: 'pve.example.com', port: 8006, token_id: 'portal@pve!t', token_secret: 's', verify_tls: true,
  }).returning({ id: pveHosts.id });
  const [owner, viewer, stranger] = await testDb.db.insert(users).values([
    { username: 'agent-owner', password: 'x' },
    { username: 'agent-viewer', password: 'x', see_all_vms: true },
    { username: 'agent-stranger', password: 'x' },
  ]).returning({ id: users.id });
  [ownerId, viewerId, strangerId] = [owner.id, viewer.id, stranger.id];
  const node = `${host.id}~pve1`;
  await testDb.db.insert(vmAssignments).values({ user_id: ownerId, node, vmid: 101 });
  url = `/api/vms/${node}/101/guest-agent`;

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { userId: sessionUser, username: 'someone', isAdmin: false } as any;
    next();
  });
  app.use('/api/vms', vmsRouter);
});

after(async () => {
  https.request = originalRequest;
  await closeDb();
  await testDb.drop();
});

beforeEach(() => {
  sessionUser = ownerId;
  calls = [];
  answers = { ...GUEST, 'PUT qemu/101/config': { data: null } };
});

test('a responding agent returns the guest data', async () => {
  pending({ value: '1' });
  const res = await request(app).get(url);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    state: 'running',
    canConfigure: true,
    settings: { enabled: true, freezeFs: true, fstrim: false, type: 'virtio' },
    restartRequired: false,
    guest: {
      agentVersion: '9.2.0',
      hostname: 'web-01',
      os: { name: 'Ubuntu 26.04 LTS', kernel: '7.0.0-12-generic', arch: 'x86_64' },
      timezone: { zone: 'CET', offsetSeconds: 3600 },
      users: ['ubuntu'],
      filesystems: [{ mountpoint: '/', device: 'sda1', type: 'ext4', usedBytes: 25, totalBytes: 100 }],
      interfaces: [{ name: 'eth0', mac: 'bc:24:11:00:00:01', addresses: [{ ip: '10.0.0.5', prefix: 24 }] }],
    },
  });
});

test('a command the installed agent does not know leaves only its own field empty', async () => {
  pending({ value: '1' });
  answers['GET qemu/101/agent/get-users'] = { status: 500, body: 'The command guest-get-users has not been found' };
  const res = await request(app).get(url);
  assert.equal(res.body.state, 'running');
  assert.deepEqual(res.body.guest.users, []);
  assert.equal(res.body.guest.hostname, 'web-01');
});

test('the guest is only contacted when the running VM has an agent channel', async () => {
  for (const [entry, status, state, restartRequired] of [
    [null, 'running', 'disabled', false],
    [{ value: '0' }, 'running', 'disabled', false],
    [{ value: '1' }, 'stopped', 'stopped', false],
    [{ pending: '1' }, 'running', 'restart_required', true],
  ] as const) {
    calls = [];
    pending(entry, status);
    const res = await request(app).get(url);
    assert.equal(res.body.state, state);
    assert.equal(res.body.restartRequired, restartRequired, state);
    assert.equal(agentCalls().length, 0, state);
  }
});

test('an agent switched off but still active until the restart keeps reporting', async () => {
  pending({ value: '1', pending: '0' });
  const res = await request(app).get(url);
  assert.equal(res.body.state, 'running');
  assert.equal(res.body.settings.enabled, false);
  assert.equal(res.body.restartRequired, true);
});

test('an agent that is silent shortly after the VM started is starting', async () => {
  pending({ value: '1' });
  answers['GET qemu/101/agent/info'] = { status: 500, body: 'QEMU guest agent is not running' };
  for (const [uptime, state] of [[40, 'starting'], [599, 'starting'], [3600, 'not_responding']] as const) {
    answers['GET qemu/101/status/current'] = { data: { status: 'running', uptime } };
    assert.equal((await request(app).get(url)).body.state, state);
  }
  answers['GET qemu/101/status/current'] = { data: { status: 'running', uptime: 40 } };
  answers['GET qemu/101/agent/info'] = { status: 403, body: 'Permission check failed (/vms/101, VM.GuestAgent.Audit)' };
  assert.equal((await request(app).get(url)).body.state, 'forbidden');
});

test('a silent agent and a token without the privilege are told apart, after one query', async () => {
  pending({ value: '1' });
  answers['GET qemu/101/agent/info'] = { status: 500, body: 'QEMU guest agent is not running' };
  assert.equal((await request(app).get(url)).body.state, 'not_responding');
  assert.equal(agentCalls().length, 1);

  calls = [];
  answers['GET qemu/101/agent/info'] = { status: 403, body: 'Permission check failed (/vms/101, VM.GuestAgent.Audit)' };
  assert.equal((await request(app).get(url)).body.state, 'forbidden');
  assert.equal(agentCalls().length, 1);
});

test('a container is unsupported; a host that fails both lookups is an error', async () => {
  // First, because a container's config is cached for a few seconds.
  answers = {};
  assert.ok((await request(app).get(url)).status >= 500);

  answers = { 'GET lxc/101/config': { data: { hostname: 'ct' } } };
  assert.deepEqual((await request(app).get(url)).body, { state: 'unsupported', canConfigure: false });
  assert.equal((await request(app).put(url).send({ enabled: true, freezeFs: true, fstrim: false, type: 'virtio' })).status, 400);
  assert.ok(!calls.some((call) => call.method === 'PUT'));
});

test('saving merges into the staged line, keeps foreign properties and is audited', async () => {
  pending({ value: '1', pending: '0,sync-time-on-resume=1,freeze-fs=1' });
  const res = await request(app).put(url).send({ enabled: true, freezeFs: false, fstrim: true, type: 'virtio' });
  assert.equal(res.status, 200);
  assert.equal(res.body.restartRequired, true);
  assert.deepEqual(calls.filter((call) => call.method === 'PUT').map((call) => call.body), [
    { agent: 'enabled=1,sync-time-on-resume=1,freeze-fs=0,fstrim_cloned_disks=1' },
  ]);
  const rows = await testDb.db.select().from(auditLog).where(eq(auditLog.action, 'vm_guest_agent_change'));
  assert.equal(rows.length, 1);
  assert.match(String(rows[0].detail), /enabled=true, freeze-fs=false/);
});

test('invalid settings never reach Proxmox', async () => {
  pending({ value: '1' });
  for (const body of [{}, { enabled: 'yes', freezeFs: true, fstrim: false, type: 'virtio' }, { enabled: true, freezeFs: true, fstrim: false, type: 'virtio,x=1' }]) {
    assert.equal((await request(app).put(url).send(body)).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('a fleet viewer can read but not configure; others get neither', async () => {
  pending({ value: '1' });
  const settings = { enabled: false, freezeFs: true, fstrim: false, type: 'virtio' };
  sessionUser = viewerId;
  const res = await request(app).get(url);
  assert.equal(res.body.state, 'running');
  assert.equal(res.body.canConfigure, false);
  assert.equal((await request(app).put(url).send(settings)).status, 403);

  sessionUser = strangerId;
  calls = [];
  assert.equal((await request(app).get(url)).status, 403);
  assert.equal((await request(app).put(url).send(settings)).status, 403);
  assert.equal(calls.length, 0);
});
