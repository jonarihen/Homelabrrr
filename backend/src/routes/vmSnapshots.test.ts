// The snapshot routes against a fake Proxmox API: what the page needs to follow a
// snapshot that takes a while, and which tasks it may ask about.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { pveHosts, users, vmAssignments } from '../db/schema/index.ts';

type Answer = { status?: number; data?: unknown; body?: string };

let testDb: TestDatabase;
let app: express.Express;
let closeDb: () => Promise<void>;
let url: string;
let sessionUser: number;
let ownerId: number;
let strangerId: number;
let answers: Record<string, Answer>;
let calls: string[];
const originalRequest = https.request;

const upid = (type: string, vmid = '101', node = 'pve1') => `UPID:${node}:000A1B2C:0001E240:65920080:${type}:${vmid}:portal@pve!t:`;
const taskPath = (id: string) => `GET tasks/${encodeURIComponent(id)}/status`;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '67'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const { default: vmsRouter } = await import('./vms.ts');
  https.request = ((target: URL, options: https.RequestOptions, cb: (res: EventEmitter & { statusCode: number }) => void) => {
    const req = new EventEmitter() as any;
    req.setTimeout = () => {};
    req.destroy = (err?: Error) => { if (err) req.emit('error', err); };
    req.write = () => {};
    req.end = () => {
      const call = `${options.method} ${target.pathname.replace('/api2/json/nodes/pve1/', '')}`;
      calls.push(call);
      const answer = answers[call] ?? { status: 500, body: `{"message":"Configuration file for ${call} does not exist"}` };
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
  const node = `${host.id}~pve1`;
  const rows = await testDb.db.insert(users).values([{ username: 'snap-owner', password: 'x' }, { username: 'snap-stranger', password: 'x' }]).returning({ id: users.id });
  [ownerId, strangerId] = rows.map((row) => row.id);
  await testDb.db.insert(vmAssignments).values([{ user_id: ownerId, node, vmid: 101 }, { user_id: strangerId, node, vmid: 102 }]);
  url = `/vms/${node}/101`;
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: sessionUser, username: 'x', isAdmin: false } as any; next(); });
  app.use('/vms', vmsRouter);
});
after(async () => { https.request = originalRequest; await closeDb(); await testDb.drop(); });
beforeEach(() => {
  sessionUser = ownerId;
  calls = [];
  answers = { 'GET qemu/101/status/current': { data: { status: 'running' } }, 'GET qemu/101/snapshot': { data: [{ name: 'current' }] } };
});

test('making and deleting a snapshot answer with the task to follow', async () => {
  answers['POST qemu/101/snapshot'] = { data: upid('qmsnapshot') };
  answers['DELETE qemu/101/snapshot/pre-update'] = { data: upid('qmdelsnapshot') };
  assert.equal((await request(app).post(`${url}/snapshots`).send({ name: 'pre-update' })).body.upid, upid('qmsnapshot'));
  assert.equal((await request(app).delete(`${url}/snapshots/pre-update`)).body.upid, upid('qmdelsnapshot'));
});

test('a refused name says what a name may look like', async () => {
  for (const name of ['pre update', '1st', 'a', 'x'.repeat(41)]) {
    const { status, body } = await request(app).post(`${url}/snapshots`).send({ name });
    assert.equal(status, 400, name);
    assert.match(body.error, /2 to 40 letters, digits, - and _.*starts with a letter/);
  }
});

test('the refusal of Proxmox is about the guest itself, not about a container that does not exist', async () => {
  answers['POST qemu/101/snapshot'] = { status: 500, body: '{"message":"VM is locked (backup)"}' };
  const { status, body } = await request(app).post(`${url}/snapshots`).send({ name: 'pre-update' });
  assert.equal(status, 500);
  assert.match(body.error, /locked/i);
  assert.equal(calls.some((call) => call.includes('lxc')), false);
});

test('a task is reported as running, done or failed', async () => {
  const id = upid('qmsnapshot');
  const ask = async () => (await request(app).get(`${url}/snapshot-tasks/${encodeURIComponent(id)}`)).body;
  for (const [data, expected] of [
    [{ status: 'running' }, { status: 'running' }],
    [{ status: 'stopped', exitstatus: 'OK' }, { status: 'ok' }],
    [{ status: 'stopped', exitstatus: 'WARNINGS: 1' }, { status: 'ok' }],
    [{ status: 'stopped', exitstatus: 'snapshot feature is not available on 10.0.0.9' }, { status: 'failed', detail: 'snapshot feature is not available on [internal-host]' }],
    [{ status: 'stopped' }, { status: 'failed', detail: '' }],
  ]) {
    answers[taskPath(id)] = { data };
    assert.deepEqual(await ask(), expected);
  }
});

test('only snapshot tasks of this VM can be asked about, by those who may see it', async () => {
  for (const id of [upid('qmsnapshot', '102'), upid('qmsnapshot', '101', 'pve2'), upid('vzdump'), upid('qmstart'), 'UPID:nonsense']) {
    answers[taskPath(id)] = { data: { status: 'stopped', exitstatus: 'secret' } };
    const res = await request(app).get(`${url}/snapshot-tasks/${encodeURIComponent(id)}`);
    assert.equal(res.status, 404, id);
  }
  assert.deepEqual(calls, []);
  sessionUser = strangerId;
  assert.equal((await request(app).get(`${url}/snapshot-tasks/${encodeURIComponent(upid('qmsnapshot'))}`)).status, 403);
});
