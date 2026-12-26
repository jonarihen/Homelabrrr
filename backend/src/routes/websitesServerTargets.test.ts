// Caddy server registration: where the backend connects, and what it sends there.
//  - a stored admin-API secret or SSH secret is never kept across a change of
//    the place it is sent to (same rule as the PVE host, firewall and iLO forms);
//  - targets that can only be the portal itself or a metadata service are refused;
//  - whatever answers at a registered URL cannot be read back through errors.
// Run with:  node --test src/routes/websitesServerTargets.test.ts   (from backend/)
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dns from 'node:dns/promises';
import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { Client as SSHClient } from 'ssh2';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { caddyServers } from '../db/schema/index.ts';

let testDb: TestDatabase;
let app: express.Express;
let closeDb: (() => Promise<void>) | undefined;
let encryptSecret: (value: string) => string;
let decryptSecret: (value: string) => string;
let sshConnects = 0;

const readServer = async (id: number) => (await testDb.db.select().from(caddyServers).where(eq(caddyServers.id, id)))[0];

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= '99'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  ({ encryptSecret, decryptSecret } = await import('../utils/secrets.ts'));
  const router = (await import('./websites.ts')).default;
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { userId: 1, username: 'operator', isAdmin: true, reauthenticatedAt: Date.now() } as never;
    next();
  });
  app.use('/', router);
});

beforeEach((t) => {
  sshConnects = 0;
  // No test here may open a real SSH connection: fail it immediately and count it.
  t.mock.method(SSHClient.prototype, 'connect', function (this: SSHClient) {
    sshConnects += 1;
    queueMicrotask(() => this.emit('error', new Error('test: SSH is not available')));
    return this;
  });
});

after(async () => {
  await closeDb?.();
  await testDb?.drop();
});

async function seedApiServer(name: string) {
  const [{ id }] = await testDb.db.insert(caddyServers).values({
    name, api_url: 'http://10.20.30.40:2019', auth_type: 'bearer', auth_secret: encryptSecret('stored-api-secret'),
  }).returning({ id: caddyServers.id });
  return id;
}

async function seedSshServer(name: string) {
  const [{ id }] = await testDb.db.insert(caddyServers).values({
    name, api_url: 'http://10.20.30.40:2019', ssh_host: '10.20.30.41', ssh_port: 22, ssh_user: 'caddy',
    ssh_auth_type: 'password', ssh_secret: encryptSecret('stored-ssh-password'), ssh_host_key: 'SHA256:pinned',
  }).returning({ id: caddyServers.id });
  return id;
}

test('the stored admin API secret is not kept when the address, auth type or TLS trust changes', async () => {
  const id = await seedApiServer('reentry-api');
  for (const body of [
    { apiUrl: 'http://10.20.30.99:2019' },          // another host
    { apiUrl: 'http://10.20.30.40:2020' },          // another port
    { apiUrl: 'https://10.20.30.40:2019' },         // another scheme
    { authType: 'header' },                         // same secret, sent differently
  ]) {
    const res = await request(app).put(`/servers/${id}`).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.field, 'authSecret');
  }
  // Nothing was written by the refused requests.
  const row = await readServer(id);
  assert.equal(row.api_url, 'http://10.20.30.40:2019');
  assert.equal(row.auth_type, 'bearer');
  assert.equal(decryptSecret(row.auth_secret), 'stored-api-secret');
});

test('the stored admin API secret is kept for edits that do not move it, and replaced when re-entered', async () => {
  const id = await seedApiServer('reentry-api-ok');
  // Same listener (same scheme, host and port): only the path and the name change.
  let res = await request(app).put(`/servers/${id}`).send({ name: 'renamed', apiUrl: 'http://10.20.30.40:2019/base' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(decryptSecret((await readServer(id)).auth_secret), 'stored-api-secret');

  // Moving it with the secret supplied again is fine.
  res = await request(app).put(`/servers/${id}`).send({ apiUrl: 'http://10.20.30.99:2019', authSecret: 'new-secret' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const row = await readServer(id);
  assert.equal(row.api_url, 'http://10.20.30.99:2019');
  assert.equal(decryptSecret(row.auth_secret), 'new-secret');

  // Switching authentication off sends no secret anywhere, so it needs none…
  res = await request(app).put(`/servers/${id}`).send({ authType: 'none', apiUrl: 'http://10.20.30.77:2019' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  // …but switching it back on for the new address does.
  res = await request(app).put(`/servers/${id}`).send({ authType: 'bearer' });
  assert.equal(res.status, 400);
  assert.equal(res.body.field, 'authSecret');
});

test('the stored SSH secret is not kept when the SSH address or auth type changes', async () => {
  const id = await seedSshServer('reentry-ssh');
  for (const body of [{ sshHost: '10.20.30.99' }, { sshPort: 2222 }, { sshAuthType: 'key' }]) {
    const res = await request(app).put(`/servers/${id}`).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.field, 'sshSecret');
  }
  const row = await readServer(id);
  assert.equal(row.ssh_host, '10.20.30.41');
  assert.equal(row.ssh_port, 22);
  assert.equal(row.ssh_host_key, 'SHA256:pinned');
  assert.equal(decryptSecret(row.ssh_secret), 'stored-ssh-password');
  assert.equal(sshConnects, 0, 'a refused edit must not connect anywhere');

  // With the secret supplied again the move is saved (the sync then fails in
  // this test because SSH is mocked away, which only produces a warning).
  const moved = await request(app).put(`/servers/${id}`).send({ sshHost: '10.20.30.99', sshSecret: 'new-ssh-password' });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const after = await readServer(id);
  assert.equal(after.ssh_host, '10.20.30.99');
  assert.equal(after.ssh_host_key, '', 'a new host must be pinned afresh');
  assert.equal(decryptSecret(after.ssh_secret), 'new-ssh-password');
});

test('targets that can only be the portal itself or a metadata service are refused at registration', async () => {
  for (const apiUrl of [
    'http://127.0.0.1:2019', 'http://localhost:2019', 'http://[::1]:2019', 'http://0.0.0.0:2019',
    'http://169.254.169.254/latest', 'http://169.254.10.10:2019', 'http://224.0.0.1:2019', 'http://[fe80::1]:2019',
    'http://[::ffff:127.0.0.1]:2019',
  ]) {
    const res = await request(app).post('/servers').send({ name: `bad-${apiUrl}`, apiUrl });
    assert.equal(res.status, 400, apiUrl);
  }
  const ssh = await request(app).post('/servers').send({ name: 'bad-ssh', apiUrl: 'http://10.0.0.5:2019', sshHost: '127.0.0.1', sshUser: 'caddy' });
  assert.equal(ssh.status, 400);
  assert.match(ssh.body.error, /SSH host/);
  assert.equal((await testDb.db.select().from(caddyServers).where(eq(caddyServers.name, 'bad-ssh'))).length, 0);

  // Private management addresses are where a Caddy host lives: still accepted.
  for (const apiUrl of ['http://10.0.0.5:2019', 'http://192.168.1.20:2019', 'https://172.16.5.5:2019', 'http://[fd00::5]:2019']) {
    const res = await request(app).post('/servers').send({ name: `ok-${apiUrl}`, apiUrl });
    assert.equal(res.status, 200, `${apiUrl}: ${JSON.stringify(res.body)}`);
  }
});

test('hostnames are judged by every address they resolve to', async (t) => {
  let answer: { address: string; family: number }[] | Error = [];
  t.mock.method(dns, 'lookup', async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  answer = [{ address: '10.0.0.9', family: 4 }];
  assert.equal((await request(app).post('/servers').send({ name: 'dns-ok', apiUrl: 'http://caddy.internal.test:2019' })).status, 200);
  // One private and one loopback record: the name may connect to either.
  answer = [{ address: '10.0.0.9', family: 4 }, { address: '127.0.0.1', family: 4 }];
  assert.equal((await request(app).post('/servers').send({ name: 'dns-mixed', apiUrl: 'http://mixed.internal.test:2019' })).status, 400);
  answer = Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
  const unresolved = await request(app).post('/servers').send({ name: 'dns-missing', apiUrl: 'http://missing.internal.test:2019' });
  assert.equal(unresolved.status, 400);
  assert.match(unresolved.body.error, /could not be resolved/);
});

test('a server registered before this rule can still be edited while its target is unchanged', async () => {
  const [{ id }] = await testDb.db.insert(caddyServers).values({ name: 'legacy-loopback', api_url: 'http://127.0.0.1:1' })
    .returning({ id: caddyServers.id });
  const res = await request(app).put(`/servers/${id}`).send({ name: 'legacy-renamed', wanIp: '203.0.113.9' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await readServer(id)).name, 'legacy-renamed');
  // Changing it to another refused target is still refused.
  assert.equal((await request(app).put(`/servers/${id}`).send({ apiUrl: 'http://169.254.169.254/' })).status, 400);
});

test('whatever answers at a registered URL cannot be read back through an error', async () => {
  const banner = 'internal service banner: host 10.9.8.7 secret=hunter2';
  let reply: { status: number; type: string; body: string } = { status: 500, type: 'text/plain', body: banner };
  const server = http.createServer((_req, res) => {
    res.writeHead(reply.status, { 'Content-Type': reply.type });
    res.end(reply.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const { CaddyClient } = await import('../utils/caddy.ts');
    const client = new CaddyClient({ apiUrl: `http://127.0.0.1:${port}` });
    await assert.rejects(() => client.getConfig('/'), (err: Error) => {
      assert.equal(err.message, 'Caddy admin API error: HTTP 500');
      return true;
    });
    // A non-JSON 4xx page is not echoed either.
    reply = { status: 404, type: 'text/html', body: `<html>${banner}</html>` };
    await assert.rejects(() => client.getConfig('/'), /^Error: Caddy admin API error: HTTP 404$/);
    // Caddy's own error shape is still reported, bounded in length.
    reply = { status: 400, type: 'application/json', body: JSON.stringify({ error: `unknown object ID ${'x'.repeat(1000)}` }) };
    await assert.rejects(() => client.getConfig('/'), (err: Error) => {
      assert.match(err.message, /^Caddy admin API error: unknown object ID x+$/);
      assert.ok(err.message.length <= 'Caddy admin API error: '.length + 300);
      return true;
    });

    // The status endpoint reports the failure without the upstream text.
    reply = { status: 500, type: 'text/plain', body: banner };
    const [{ id }] = await testDb.db.insert(caddyServers).values({ name: 'status-probe', api_url: `http://127.0.0.1:${port}` })
      .returning({ id: caddyServers.id });
    const status = await request(app).get(`/servers/${id}/status`);
    assert.equal(status.status, 200);
    assert.equal(status.body.online, false);
    assert.equal(status.body.error, 'Caddy admin API error: HTTP 500');
    assert.doesNotMatch(JSON.stringify(status.body), /hunter2|10\.9\.8\.7|banner/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
