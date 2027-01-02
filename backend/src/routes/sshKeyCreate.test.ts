// A key pair made in the portal: where its halves go, and putting it on a VM.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { eq } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { fixtureKeyPair } from '../testUtils/sshKeys.ts';
import { auditLog, pveHosts, sshKeys, users, vmAssignments } from '../db/schema/index.ts';

let testDb: TestDatabase;
let app: express.Express;
let closeDb: () => Promise<void>;
let node: string;
const people: Record<string, number> = {};
let session: Record<string, unknown>;
let changes: Record<string, string>[];

const signIn = (who: string, more = {}) => { session = { userId: people[who], username: who, isAdmin: false, reauthenticatedAt: Date.now(), ...more }; };

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '77'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const [host] = await testDb.db.insert(pveHosts).values({
    name: 'pve', host: 'pve.example', token_id: 'x@pve!t', token_secret: 's',
  }).returning({ id: pveHosts.id });
  node = `${host.id}~pve`;
  const rows = await testDb.db.insert(users).values([
    { username: 'maja', password: 'x' }, { username: 'operator', password: 'x', can_operate_all_vms: true },
  ]).returning({ id: users.id, username: users.username });
  for (const row of rows) people[row.username] = row.id;
  await testDb.db.insert(vmAssignments).values([500, 501].map((vmid) => ({ user_id: people.maja, node, vmid })));
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = session as never; (req as any).apiToken = session.token; next(); });
  app.use('/ssh', (await import('./ssh.ts')).default);
  app.use('/vms', (await import('./vms.ts')).default);
});

beforeEach((t) => {
  signIn('maja');
  changes = [];
  const config = { ide2: 'local-lvm:vm-500-cloudinit,media=cdrom', ciuser: 'ubuntu', sshkeys: encodeURIComponent('ssh-rsa AAAAold maja+desktop@example.com\n') };
  t.mock.method(https, 'request', (url: URL, options: { method?: string }, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    let body = '';
    return Object.assign(outgoing, {
      write(chunk: string) { body += chunk; }, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end(chunk?: string) {
        if (chunk) body += chunk;
        queueMicrotask(() => {
          const socket = Object.assign(new EventEmitter(), { encrypted: true, connecting: true, authorized: false });
          outgoing.emit('socket', socket);
          socket.emit('secureConnect');
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(incoming);
          const path = url.pathname;
          let data: unknown = null;
          if (path === '/api2/json/nodes') data = [{ node: 'pve' }];
          else if (path === '/api2/json/cluster/resources') data = [500, 501].map((vmid) => ({ vmid, node: 'pve', type: 'qemu' }));
          else if (path.endsWith('/qemu/500/status/current')) data = { status: 'running' };
          else if (path.endsWith('/qemu/501/config')) data = { ide2: 'none,media=cdrom' };
          else if (path.endsWith('/qemu/500/config')) {
            if (options?.method === 'GET') data = config;
            else changes.push(JSON.parse(body));
          }
          incoming.emit('data', JSON.stringify({ data }));
          incoming.emit('end');
        });
      },
    });
  });
});

after(async () => { await closeDb(); await testDb.drop(); });

const create = async () => (await request(app).post('/ssh/keys/create').expect(201)).body;
const reset = (body: object, vmid = 500) => request(app).post(`/vms/${node}/${vmid}/cloudinit-credentials`).send(body);

test('a key made here is named after its owner, and only its public half is returned', async () => {
  const first = await create();
  assert.equal(first.name, 'maja@homelabrrr');
  assert.match(first.public_key, /^ssh-ed25519 \S+ maja@homelabrrr$/);
  assert.equal((await create()).name, 'maja@homelabrrr 2');

  const [row] = await testDb.db.select().from(sshKeys).where(eq(sshKeys.id, first.id));
  assert.match(row.private_key, /^enc:v2:/);
  const list = await request(app).get('/ssh/keys').expect(200);
  assert.deepEqual(list.body.map((key) => [key.name, key.created_here, key.encrypted]), [['maja@homelabrrr', true, false], ['maja@homelabrrr 2', true, false]]);
  assert.doesNotMatch(JSON.stringify([first, list.body]), /PRIVATE KEY|enc:v2/);
});

test('downloading the private half needs a fresh confirmation, and its owner', async () => {
  const { id } = await create();
  const download = (key = id) => request(app).post(`/ssh/keys/${key}/private-key`);
  signIn('maja', { reauthenticatedAt: 0 });
  assert.equal((await download().expect(403)).body.code, 'REAUTHENTICATION_REQUIRED');
  signIn('maja', { token: { id: 1, name: 'script', scopes: new Set(['admin']) } });
  await download().expect(403);
  signIn('operator');
  await download().expect(404);

  signIn('maja');
  const res = await download().expect(200);
  assert.match(res.body.privateKey, /^-----BEGIN OPENSSH PRIVATE KEY-----/);
  assert.equal(res.headers['cache-control'], 'no-store');
  const audit = await testDb.db.select().from(auditLog).where(eq(auditLog.action, 'ssh_key_downloaded'));
  assert.equal(audit.length, 1);

  // Somebody else's tool made this one, and its owner has the file.
  const uploaded = await request(app).post('/ssh/keys').send({ name: 'laptop', privateKey: fixtureKeyPair().private }).expect(200);
  await download(uploaded.body.id).expect(403);
});

test('adding a key to a VM keeps the ones that are on it', async () => {
  const key = await create();
  await reset({ sshKeyId: key.id, keepSshKeys: true, reboot: false }).expect(200);
  assert.equal(decodeURIComponent(changes[0].sshkeys), `ssh-rsa AAAAold maja+desktop@example.com\n${key.public_key}`);
  assert.deepEqual(Object.keys(changes[0]), ['sshkeys']);
  // Without it, the reset replaces them as before.
  await reset({ sshKeyId: key.id, reboot: false }).expect(200);
  assert.equal(decodeURIComponent(changes[1].sshkeys), key.public_key);
});

test('a key goes only to a VM whose sign-in the person may reset', async () => {
  signIn('operator');
  const key = await create();
  await reset({ sshKeyId: key.id, keepSshKeys: true }).expect(403);
  signIn('maja');
  // Nor can it be somebody else's key.
  await reset({ sshKeyId: key.id, keepSshKeys: true }).expect(400);
  // A VM without a cloud-init drive.
  await reset({ sshKeyId: (await create()).id, keepSshKeys: true }, 501).expect(404);
  assert.deepEqual(changes, []);
});

test('the first sign-in offers the key the VM was deployed with, whatever its name says', async () => {
  await testDb.db.delete(sshKeys);
  const add = async (user_id: number, name: string, public_key: string) => (await testDb.db.insert(sshKeys).values({ user_id, name, public_key, private_key: 'x' }).returning({ id: sshKeys.id }))[0]!.id;
  await add(people.maja!, 'without its public half', '');
  await add(people.maja!, 'another', 'ssh-rsa AAAAother maja');
  const deployed = await add(people.maja!, 'phone', 'ssh-rsa AAAAold phone');
  const config = async () => (await request(app).get(`/ssh/config/${node}/500`).expect(200)).body;
  assert.deepEqual([(await config()).username, (await config()).keyId], ['ubuntu', deployed]);
  signIn('operator');
  await add(people.operator!, 'mine', 'ssh-rsa AAAAthird operator');
  assert.equal((await config()).keyId, null);
});
