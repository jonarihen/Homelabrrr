// Personal console settings, and what the SSH routes remember for the next sign-in.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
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
  app.use((req, _res, next) => { req.session = { userId: session, username: 'x', isAdmin: session === me } as any; next(); });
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
