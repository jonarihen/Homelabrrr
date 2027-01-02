// Personal console settings, and what the SSH routes remember for the next sign-in.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { eq } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { fixtureKeyPair } from '../testUtils/sshKeys.ts';
import { isPassphraseProtected } from '../utils/sshKeyGuard.ts';
import { pveHosts, users, vmAssignments, vmSshConfigs, vmSshUserConfigs } from '../db/schema/index.ts';

let testDb: TestDatabase;
let app: express.Express;
let closeDb: () => Promise<void>;
let node: string;
let me: number;
let other: number;
let session: number;
let token = false;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '77'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const { default: ssh } = await import('./ssh.ts');
  const { default: preferences } = await import('./preferences.ts');
  const [host] = await testDb.db.insert(pveHosts).values({
    name: 'pve', host: '127.0.0.1', port: 1, token_id: 'x@pve!t', token_secret: 's', verify_tls: true,
  }).returning({ id: pveHosts.id });
  node = `${host.id}~pve1`;
  const rows = await testDb.db.insert(users).values([{ username: 'console-me', password: 'x', is_admin: true }, { username: 'console-other', password: 'x' }]).returning({ id: users.id });
  [me, other] = rows.map((r) => r.id);
  await testDb.db.insert(vmAssignments).values({ user_id: me, node, vmid: 101 });
  await testDb.db.insert(vmSshConfigs).values({ node, vmid: 101, host: '10.0.0.5', port: 22, host_fingerprint: `SHA256:${'A'.repeat(43)}`, username: '' });
  session = me;
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.assign(req, { session: { userId: session, username: 'x', isAdmin: session === me }, apiToken: token || undefined }); next(); });
  app.use('/ssh', ssh);
  app.use('/preferences', preferences);
});
after(async () => { await closeDb(); await testDb.drop(); });

test('settings are personal, cleaned, and replace the previous ones', async () => {
  session = me;
  assert.equal((await request(app).get('/preferences/console')).body.fontSize, 14);
  const saved = await request(app).put('/preferences/console').send({ fontSize: 99, theme: 'nord', junk: 1, defaultUsername: 'jon' });
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.body.fontSize, saved.body.theme, saved.body.junk], [28, 'nord', undefined]);
  assert.deepEqual((await request(app).get('/preferences/console')).body, saved.body);
  await request(app).put('/preferences/console').send({ defaultUsername: 'jon' });
  assert.equal((await request(app).get('/preferences/console')).body.theme, 'homelabrrr');
  session = other;
  assert.equal((await request(app).get('/preferences/console')).body.defaultUsername, '');
});

test('the console learns the login and key, and says when it can connect by itself', async () => {
  session = me;
  const added = await request(app).post('/ssh/keys').send({ name: 'laptop', privateKey: fixtureKeyPair().private });
  assert.equal(added.status, 200);
  const url = `/ssh/config/${node}/101`;
  const first = (await request(app).get(url)).body;
  // Nothing saved for this user yet, so the personal default is suggested.
  assert.deepEqual([first.username, first.complete, first.keyId], ['jon', false, null]);

  await testDb.db.insert(vmSshUserConfigs).values({ user_id: me, node, vmid: 101, username: 'ubuntu' });
  const connect = await request(app).post('/ssh/connect').send({ node, vmid: 101, keyId: added.body.id });
  assert.equal(connect.status, 200);
  assert.ok(connect.body.token);
  assert.match(connect.body.identity, /^[a-f0-9]{64}$/);
  await request(app).post('/ssh/connect').send({ node, vmid: 101, keyId: added.body.id, workspaceServer: 9999 }).expect(409);
  // A console that is no longer held cannot be picked up again.
  await request(app).post('/ssh/connect').send({ node, vmid: 101, keyId: added.body.id, resume: 'gone' }).expect(410);
  const { sshSessions } = await import('./ssh.ts');
  const { registerConsole } = await import('../utils/consoleResume.ts');
  const held = registerConsole(sshSessions.get(connect.body.token), { attach() {}, end() {} });
  const back = await request(app).post('/ssh/connect').send({ node, vmid: 101, keyId: added.body.id, resume: held.id }).expect(200);
  assert.equal(sshSessions.get(back.body.token).resume, held.id);
  held.forget();
  const second = (await request(app).get(url)).body;
  assert.deepEqual([second.username, second.complete, second.keyId], ['ubuntu', true, added.body.id]);

  // Deleting the key forgets it, not the login.
  assert.equal((await request(app).delete(`/ssh/keys/${added.body.id}`)).status, 200);
  const third = (await request(app).get(url)).body;
  assert.deepEqual([third.username, third.keyId], ['ubuntu', null]);
});

test('keys that need a passphrase are recognised in every format', async () => {
  const protectedKey = fixtureKeyPair('ed25519', { passphrase: 'pw', cipher: 'aes256-ctr', rounds: 4 }).private;
  assert.equal(isPassphraseProtected(protectedKey), true);
  assert.equal(isPassphraseProtected(fixtureKeyPair().private), false);
  assert.equal(isPassphraseProtected('-----BEGIN ENCRYPTED PRIVATE KEY-----\nx\n-----END ENCRYPTED PRIVATE KEY-----'), true);
  assert.equal(isPassphraseProtected('-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n\nx'), true);
  assert.equal(isPassphraseProtected('-----BEGIN RSA PRIVATE KEY-----\nx'), false);
  assert.equal(isPassphraseProtected('PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: aes256-cbc'), true);
  assert.equal(isPassphraseProtected('PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none'), false);
  session = me;
  await request(app).post('/ssh/keys').send({ name: 'locked', privateKey: protectedKey, passphrase: 'pw' });
  const keys = (await request(app).get('/ssh/keys')).body;
  assert.equal(keys.find((k) => k.name === 'locked').encrypted, true);
});

test('workspaces keep presets and revisions private and save no connection data', async () => {
  const base = '/ssh/workspaces';
  const server = { id: 8, identity: 'b'.repeat(64), tabs: [{ kind: 'shell' }, { kind: 'tmux', name: 'logs' }], selected: 1 };
  const layout = { active: 8, servers: [server] };
  session = me;
  const { body: created } = await request(app).post(base).send({
    name: ' Web ', user_id: other, layout: { ...layout, servers: [{ ...server, passphrase: 'secret', token: 'token', host: 'example.com', tabs: [server.tabs[0], { ...server.tabs[1], session: '$7', output: 'password' }] }] },
  }).expect(201);
  assert.equal(created.name, 'Web');
  assert.deepEqual(created.layout, layout);
  const url = base + '/' + created.id;
  const save = { revision: 1, layout, savePreset: true };
  session = other;
  assert.deepEqual((await request(app).get(base)).body, []);
  await request(app).put(url).send(save).expect(409);
  await request(app).delete(url).send({ revision: 1 }).expect(409);
  session = me;
  await request(app).post(base).send({ name: 'Web', layout }).expect(409);
  const saved = await request(app).put(url).send(save).expect(200);
  assert.equal(saved.body.revision, 2);
  assert.deepEqual(saved.body.preset, layout);
  await request(app).put(url).send(save).expect(409);
  const empty = { active: null, servers: [] };
  const edit = await request(app).put(url).send({ revision: 2, layout: empty, preset: empty }).expect(200);
  assert.deepEqual(edit.body.preset, layout);
  assert.deepEqual(edit.body.layout, empty);
  await request(app).delete(url).send({ revision: 3 }).expect(204);
  assert.deepEqual((await request(app).get(base)).body, []);
});

test('reject invalid server and terminal references before storing a layout', async () => {
  session = me;
  const server = { id: 8, tabs: [{ kind: 'shell' }], selected: 0 };
  for (const servers of [[server, server], [{ ...server, selected: 1 }], [{ ...server, id: '8' }],
    [{ ...server, tabs: [{ kind: 'tmux', name: 'logs' }] }], [{ ...server, tabs: Array(9).fill({ kind: 'shell' }) }], []]) {
    await request(app).post('/ssh/workspaces').send({ name: 'Demo', layout: { active: 8, servers } }).expect(400);
  }
});

test('SSH Workspaces lists only personal assignments, even for admins and fleet operators', async (t) => {
  const [operator] = await testDb.db.insert(users).values({
    username: 'operator', password: 'x', can_operate_all_vms: true,
  }).returning({ id: users.id });
  await testDb.db.insert(vmAssignments).values([
    { user_id: operator.id, node, vmid: 102 },
    { user_id: me, node, vmid: 103 },
  ]);
  await testDb.db.insert(vmSshConfigs).values({ node, vmid: 102, host: '10.0.0.6', host_fingerprint: 'demo' });
  // The same Proxmox inventory is cached across users, including an unassigned guest.
  const data = [101, 102, 103, 104].map((vmid) => ({ node: 'pve1', vmid, type: 'qemu', status: 'running' }));
  t.mock.method(https, 'request', (url, _options, callback) => {
    assert.equal(url.pathname, '/api2/json/cluster/resources');
    const req = new EventEmitter();
    return Object.assign(req, {
      setTimeout() {},
      end() {
        const res = Object.assign(new EventEmitter(), { statusCode: 200 });
        callback(res);
        res.emit('data', JSON.stringify({ data }));
        res.emit('end');
        req.emit('close');
      },
    });
  });
  const directory = async (id) => {
    session = id;
    const { body } = await request(app).get('/ssh/workspaces/servers').expect(200);
    return body.map((vm) => [vm.vmid, !!vm.id]);
  };
  assert.deepEqual(await directory(me), [[101, true], [103, false]]);
  assert.deepEqual(await directory(operator.id), [[102, true]]);
  assert.deepEqual(await directory(other), []);
  await testDb.db.update(vmAssignments).set({ user_id: other }).where(eq(vmAssignments.vmid, 102));
  assert.deepEqual(await directory(operator.id), []);
  assert.deepEqual(await directory(other), [[102, true]]);
});

test('an admin cannot reopen a reassigned workspace server but retains standalone SSH', async () => {
  session = me;
  const [config] = await testDb.db.insert(vmSshConfigs).values({
    node, vmid: 110, host: '10.0.0.10', host_fingerprint: `SHA256:${'B'.repeat(43)}`,
  }).returning({ id: vmSshConfigs.id });
  await testDb.db.insert(vmAssignments).values({ user_id: me, node, vmid: 110 });
  const key = await request(app).post('/ssh/keys').send({ name: 'workspace', privateKey: fixtureKeyPair().private }).expect(200);
  const login = { node, vmid: 110, keyId: key.body.id };
  const workspace = { ...login, workspaceServer: config.id };
  const first = await request(app).post('/ssh/connect').send(workspace).expect(200);
  await testDb.db.update(vmAssignments).set({ user_id: other }).where(eq(vmAssignments.vmid, 110));
  await request(app).post('/ssh/connect').send(workspace).expect(403);
  await request(app).post('/ssh/connect').send(login).expect(200);
  const { sshSessions } = await import('./ssh.ts');
  const { userCanPerformVmOp } = await import('../utils/vmAccess.ts');
  const target = sshSessions.get(first.body.token);
  assert.equal(await userCanPerformVmOp(me, node, 110, true, target.op), false);
});

test('the SSH directory matches full node references and only unambiguous legacy names', async () => {
  const { serverDirectory } = await import('./sshWorkspaces.ts');
  const vms = ['1~node', '2~node', '3~node'].map((nodeRef) => ({ nodeRef, vmid: 100, status: 'running' }));
  const configs = [{ id: 10, node: '1~node', vmid: 100, host: 'host-a', host_fingerprint: 'a' },
    { id: 11, node: '2~node', vmid: 100, host: 'host-b', host_fingerprint: 'b' }];
  const assigned = [{ node: '2~node', vmid: 100 }];
  const viewer = serverDirectory(vms, configs, assigned);
  assert.deepEqual(viewer.map((vm) => vm.id), [11]);
  assert.ok(!('host' in viewer[0]));
  assert.deepEqual(serverDirectory(vms, configs, []), []);
  assert.deepEqual(serverDirectory([{ ...vms[1], template: true }], configs, assigned), []);
  const legacy = [{ ...configs[0], node: 'node' }];
  assert.deepEqual(serverDirectory(vms, legacy, assigned).map((vm) => vm.id), [null]);
  assert.equal(serverDirectory([vms[1]], legacy, assigned)[0].id, 10);
  assert.deepEqual(serverDirectory(vms, configs, [{ node: 'node', vmid: 100 }]), []);
  assert.equal(serverDirectory([vms[1]], configs, [{ node: 'node', vmid: 100 }])[0].id, 11);
});

test('saved commands are personal, have one name each, and are out of reach for API tokens', async () => {
  session = me;
  const { body: update } = await request(app).post('/preferences/commands').send({ name: 'Update', command: 'sudo apt update', run: true }).expect(201);
  assert.deepEqual(Object.keys(update), ['id', 'name', 'command', 'run']);
  await request(app).post('/preferences/commands').send({ name: 'Update', command: 'ls' }).expect(409);
  const { body: logs } = await request(app).post('/preferences/commands').send({ name: 'Logs', command: 'journalctl -fu app' }).expect(201);
  await request(app).put(`/preferences/commands/${logs.id}`).send({ name: 'Update', command: 'ls' }).expect(409);
  await request(app).put(`/preferences/commands/${logs.id}`).send({ name: 'Logs', command: 'journalctl -fu web' }).expect(200);

  session = other;
  await request(app).post('/preferences/commands').send({ name: 'Update', command: 'ls' }).expect(201);
  await request(app).put(`/preferences/commands/${logs.id}`).send({ name: 'Logs', command: 'rm -rf /' }).expect(404);
  await request(app).delete(`/preferences/commands/${logs.id}`).expect(404);
  await request(app).delete('/preferences/commands/all').expect(404);

  session = me;
  await request(app).delete(`/preferences/commands/${update.id}`).expect(200);
  assert.deepEqual((await request(app).get('/preferences/commands')).body, [{ id: logs.id, name: 'Logs', command: 'journalctl -fu web', run: false }]);

  token = true;
  await request(app).get('/preferences/commands').expect(403);
  await request(app).post('/preferences/commands').send({ name: 'x', command: 'ls' }).expect(403);
  await request(app).get('/preferences/console').expect(200);
  token = false;
});
