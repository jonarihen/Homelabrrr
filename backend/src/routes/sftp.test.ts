import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { Socket } from 'node:net';
import express from 'express';
import request from 'supertest';
import ssh2 from 'ssh2';
import { sshClientError } from '../utils/sshError.ts';
import { requestContext } from '../utils/logger.ts';
import { createTestDatabase } from '../testUtils/pgTestDb.ts';
import { sessions, users, vmAssignments } from '../db/schema/index.ts';
import { fixtureKeyPair } from '../testUtils/sshKeys.ts';

const { Server, utils } = ssh2;
const { STATUS_CODE } = utils.sftp;

process.env.SECRET_ENCRYPTION_KEY = '44'.repeat(32);
const testDb = await createTestDatabase();
process.env.DATABASE_URL = testDb.url;
const { default: sftpRouter, sftpSessions } = await import('./sftp.ts');

const USER_ID = 7;
await testDb.db.insert(users).values({ id: USER_ID, username: 'operator', password: 'unused' });
await testDb.db.insert(sessions).values({ sid: 'test-session', sess: { userId: USER_ID }, expire: new Date(Date.now() + 60 * 60 * 1000) });
await testDb.db.insert(vmAssignments).values({ user_id: USER_ID, node: 'host1~pve1', vmid: 101 });

/**
 * An SFTP subsystem that answers every request with a chosen status. Real
 * servers return these for an absent path, a directory that already exists, a
 * denied operation or a directory that still has children — the exact cases
 * where the route's error callbacks run.
 */
let plan: Record<string, { code: number; message?: string }> = {};
/** Per-event replies that replace the status answer (used to serve real file data). */
let replies: Record<string, (sftp: any, reqid: number, ...args: any[]) => void> = {};
let liveConnections = 0;
let signIns = 0;
let lastClient;
let authDelayMs = 0;
let transportFailure: { category: string; name: string; code: string } | undefined;
const originalConnect = ssh2.Client.prototype.connect;
ssh2.Client.prototype.connect = function (...args) {
  this.once('error', (err) => {
    transportFailure = {
      category: sshClientError(err).code,
      name: String(err?.name || '').replace(/[^a-zA-Z]/g, '').slice(0, 40),
      code: String(err?.code || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40),
    };
  });
  try {
    return originalConnect.apply(this, args);
  } catch (err) {
    transportFailure = {
      category: /parse privateKey|private key/i.test(String(err?.message)) ? 'SSH_KEY_PARSE_FAILED' : sshClientError(err).code,
      name: String(err?.name || '').replace(/[^a-zA-Z]/g, '').slice(0, 40),
      code: String(err?.code || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40),
    };
    throw err;
  }
};

const hostKey = fixtureKeyPair();
const clientKey = fixtureKeyPair();
const hostFingerprint = `SHA256:${createHash('sha256')
  .update(Buffer.from(String(hostKey.public).split(' ')[1], 'base64'))
  .digest('base64')}`;

const server = new Server({ hostKeys: [hostKey.private] }, (client) => {
  liveConnections += 1;
  signIns += 1;
  lastClient = client;
  let closed = false;
  client.on('close', () => { closed = true; liveConnections -= 1; });
  client.on('error', () => { /* the route hangs up mid-session on failure */ });
  // Accepting on a connection the route already dropped arms ssh2's 60s keepalive timer.
  client.on('authentication', (ctx) => setTimeout(() => { if (!closed) ctx.accept(); }, authDelayMs));
  client.on('ready', () => {
    client.on('session', (accept) => {
      const session = accept();
      session.on('sftp', (accept) => {
        const sftp = accept();
        // REALPATH always fails: the listing route deliberately swallows that
        // one and falls back to the requested path, which keeps this fixture
        // honest about which promise is under test.
        const answer = (event: string) => (reqid: number, ...args: any[]) => {
          if (replies[event]) return replies[event](sftp, reqid, ...args);
          const { code, message } = plan[event] || { code: STATUS_CODE.NO_SUCH_FILE };
          sftp.status(reqid, code, message);
        };
        for (const event of ['REALPATH', 'OPENDIR', 'READDIR', 'STAT', 'LSTAT', 'OPEN', 'MKDIR', 'REMOVE', 'RMDIR', 'RENAME', 'READ', 'CLOSE']) {
          sftp.on(event, answer(event));
        }
      });
    });
  });
});

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const { port } = server.address() as { port: number };

const TOKEN = 'sftp-error-path-token';
sftpSessions.set(TOKEN, {
  userId: USER_ID,
  sessionId: 'test-session',
  node: 'host1~pve1',
  vmid: '101',
  host: '127.0.0.1',
  port,
  username: 'tester',
  hostFingerprint,
  privateKey: clientKey.private,
  passphrase: '',
  expires: Date.now() + 60 * 60 * 1000,
  absoluteExpires: Date.now() + 8 * 60 * 60 * 1000,
});

test.after(async () => {
  sftpSessions.delete(TOKEN);
  ssh2.Client.prototype.connect = originalConnect;
  server.close();
  await testDb.drop();
});

function app() {
  const instance = express();
  instance.use(requestContext, express.json());
  instance.use((req, _res, next) => {
    (req as express.Request & { session: unknown }).session = { userId: USER_ID, username: 'operator', isAdmin: false };
    req.sessionID = 'test-session';
    next();
  });
  instance.use('/api/sftp', sftpRouter);
  return instance;
}

/** The route closes the SSH connection in its `finally`; give the FIN a tick. */
async function waitForConnectionsToClose() {
  for (let attempt = 0; attempt < 100 && liveConnections > 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(liveConnections, 0, 'SSH connection was left open after a failed SFTP operation');
}

const REMOTE_PATH = '/srv/private/missing';

// Each case is an upstream SFTP failure that reaches an asynchronous error
// callback. Before the fix these threw `ReferenceError: reject is not defined`
// out of the ssh2 callback, past the route's try/catch, and took the process
// down instead of answering.
const cases = [
  {
    name: 'listing a directory that does not exist',
    plan: { OPENDIR: { code: STATUS_CODE.NO_SUCH_FILE } },
    send: () => request(app()).post('/api/sftp/ls').send({ token: TOKEN, path: REMOTE_PATH }),
    status: 404,
    code: 'SFTP_PATH_NOT_FOUND',
  },
  {
    name: 'listing a directory the remote user may not read',
    plan: { OPENDIR: { code: STATUS_CODE.PERMISSION_DENIED } },
    send: () => request(app()).post('/api/sftp/ls').send({ token: TOKEN, path: REMOTE_PATH }),
    status: 403,
    code: 'SFTP_PERMISSION_DENIED',
  },
  {
    name: 'downloading a file that does not exist',
    plan: { STAT: { code: STATUS_CODE.NO_SUCH_FILE } },
    send: () => request(app()).get('/api/sftp/download').query({ token: TOKEN, path: REMOTE_PATH }),
    status: 404,
    code: 'SFTP_PATH_NOT_FOUND',
  },
  {
    name: 'creating a directory that already exists',
    plan: { MKDIR: { code: STATUS_CODE.FAILURE, message: 'File already exists' } },
    send: () => request(app()).post('/api/sftp/mkdir').send({ token: TOKEN, path: REMOTE_PATH }),
    status: 409,
    code: 'SFTP_PATH_EXISTS',
  },
  {
    name: 'deleting a file that does not exist',
    plan: { REMOVE: { code: STATUS_CODE.NO_SUCH_FILE } },
    send: () => request(app()).post('/api/sftp/delete').send({ token: TOKEN, path: REMOTE_PATH }),
    status: 404,
    code: 'SFTP_PATH_NOT_FOUND',
  },
  {
    name: 'deleting a directory that is not empty',
    plan: { RMDIR: { code: STATUS_CODE.FAILURE, message: 'Directory not empty' } },
    send: () => request(app()).post('/api/sftp/delete').send({ token: TOKEN, path: REMOTE_PATH, isDirectory: true }),
    status: 500,
    code: 'SFTP_OPERATION_FAILED',
  },
];

for (const scenario of cases) {
  test(`SFTP error callbacks answer instead of crashing when ${scenario.name}`, async (t) => {
    plan = scenario.plan;
    transportFailure = undefined;
    const response = await scenario.send();
    if (response.status !== scenario.status) t.diagnostic(JSON.stringify({ transportFailure, responseCode: response.body.code, liveConnections }));

    assert.equal(response.status, scenario.status);
    assert.equal(response.body.code, scenario.code);
    assert.ok(response.body.requestId, 'sanitized SFTP errors carry a request ID');

    // Bounded and sanitized: no upstream text, no target, no key material.
    const body = JSON.stringify(response.body);
    assert.ok(body.length < 512, 'error payload stays bounded');
    assert.doesNotMatch(body, /127\.0\.0\.1|srv|private|missing|OPENSSH|tester/i);

    await waitForConnectionsToClose();
  });
}

test('the SFTP routes keep serving after an upstream failure', async () => {
  plan = { OPENDIR: { code: STATUS_CODE.NO_SUCH_FILE } };
  assert.equal((await request(app()).post('/api/sftp/ls').send({ token: TOKEN, path: REMOTE_PATH })).status, 404);
  // Same process, same session, a second time — a crash path would never get here.
  assert.equal((await request(app()).post('/api/sftp/ls').send({ token: TOKEN, path: REMOTE_PATH })).status, 404);
  await waitForConnectionsToClose();
});

test('a cancelled download releases the SSH connection', async () => {
  replies = {
    STAT: (sftp, id) => sftp.attrs(id, { mode: 0o100644, size: 64 * 1024 * 1024, uid: 0, gid: 0, atime: 0, mtime: 0 }),
    OPEN: (sftp, id) => sftp.handle(id, Buffer.from('h')),
    READ: (sftp, id, _handle, _offset, length) => sftp.data(id, Buffer.alloc(length)),
    CLOSE: (sftp, id) => sftp.status(id, STATUS_CODE.OK),
  };
  const listener = app().listen(0, '127.0.0.1');
  await new Promise((resolve) => listener.once('listening', resolve));
  try {
    const { port: appPort } = listener.address() as { port: number };
    const url = `http://127.0.0.1:${appPort}/api/sftp/download?token=${TOKEN}&path=${encodeURIComponent('/srv/big.bin')}`;
    await new Promise<void>((resolve, reject) => {
      const req = http.get(url, (res) => {
        assert.equal(res.statusCode, 200);
        res.once('data', () => { req.destroy(); resolve(); });
      });
      req.on('error', (err) => { if (!req.destroyed) reject(err); });
    });
    await waitForConnectionsToClose();
  } finally {
    replies = {};
    listener.close();
  }
});

test('a download cancelled during the SSH handshake releases the connection', async () => {
  // Far longer than the test waits: only aborting the pending handshake passes.
  authDelayMs = 5000;
  replies = {
    STAT: (sftp, id) => sftp.attrs(id, { mode: 0o100644, size: 64 * 1024 * 1024, uid: 0, gid: 0, atime: 0, mtime: 0 }),
    OPEN: (sftp, id) => sftp.handle(id, Buffer.from('h')),
    READ: (sftp, id, _handle, _offset, length) => sftp.data(id, Buffer.alloc(length)),
    CLOSE: (sftp, id) => sftp.status(id, STATUS_CODE.OK),
  };
  const listener = app().listen(0, '127.0.0.1');
  await new Promise((resolve) => listener.once('listening', resolve));
  try {
    const { port: appPort } = listener.address() as { port: number };
    const url = `http://127.0.0.1:${appPort}/api/sftp/download?token=${TOKEN}&path=${encodeURIComponent('/srv/big.bin')}`;
    const req = http.get(url);
    req.on('error', () => { /* destroyed on purpose */ });
    // Wait until the route has started the SSH handshake, then leave.
    for (let attempt = 0; attempt < 100 && liveConnections === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const started = Date.now();
    req.destroy();
    await waitForConnectionsToClose();
    assert.ok(Date.now() - started < 2000, 'the pending handshake was not aborted');
  } finally {
    authDelayMs = 0;
    replies = {};
    listener.close();
  }
});

test('listing, mkdir and delete succeed, even when the guest never acknowledges CLOSE', async () => {
  let reads = 0;
  replies = {
    REALPATH: (sftp, id) => sftp.name(id, [{ filename: '/home/operator', longname: '', attrs: {} }]),
    OPENDIR: (sftp, id) => sftp.handle(id, Buffer.from('h')),
    READDIR: (sftp, id) => (reads++ === 0
      ? sftp.name(id, [{ filename: 'notes.txt', longname: '', attrs: { mode: 0o100644, size: 5, uid: 0, gid: 0, atime: 0, mtime: 0 } }])
      : sftp.status(id, STATUS_CODE.EOF)),
    CLOSE: () => {},
    MKDIR: (sftp, id) => sftp.status(id, STATUS_CODE.OK),
    REMOVE: (sftp, id) => sftp.status(id, STATUS_CODE.OK),
  };
  const listing = await request(app()).post('/api/sftp/ls').send({ token: TOKEN, path: '.' });
  assert.equal(listing.status, 200, JSON.stringify(listing.body));
  assert.equal(listing.body.path, '/home/operator');
  assert.deepEqual(listing.body.entries.map((entry) => entry.name), ['notes.txt']);
  assert.equal((await request(app()).post('/api/sftp/mkdir').send({ token: TOKEN, path: '/tmp/new' })).status, 200);
  assert.equal((await request(app()).post('/api/sftp/delete').send({ token: TOKEN, path: '/tmp/new' })).status, 200);
  replies = {};
});

const keepSession = (token = 'reuse-token') => { sftpSessions.set(token, { ...sftpSessions.get(TOKEN)!, kept: undefined }); return token; };
const ok = (sftp, id) => sftp.status(id, STATUS_CODE.OK);
const mkdir = (token) => request(app()).post('/api/sftp/mkdir').send({ token, path: '/tmp/new' });

test('operations after one that worked use its connection, and it ends with the session', async () => {
  sftpSessions.get(TOKEN)!.kept?.conn.end();
  await waitForConnectionsToClose();
  const token = keepSession();
  replies = { MKDIR: ok, RMDIR: (sftp, id) => sftp.status(id, STATUS_CODE.PERMISSION_DENIED) };
  const before = signIns;
  for (let i = 0; i < 4; i += 1) assert.equal((await mkdir(token)).status, 200);
  assert.equal(signIns, before + 1);
  assert.equal(liveConnections, 1);
  // At the same time each needs its own, and only one stays.
  replies.MKDIR = (sftp, id) => { setTimeout(() => ok(sftp, id), 200); };
  await Promise.all([mkdir(token), mkdir(token), mkdir(token)]);
  assert.equal(signIns, before + 3);
  for (let attempt = 0; attempt < 100 && liveConnections > 1; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(liveConnections, 1);
  replies.MKDIR = ok;
  // One that failed is not trusted any further.
  assert.equal((await request(app()).post('/api/sftp/delete').send({ token, path: '/x', isDirectory: true })).status, 403);
  await waitForConnectionsToClose();
  await mkdir(token);
  assert.equal(liveConnections, 1);
  sftpSessions.delete(token); // what logging out, losing the VM or a deleted user do
  await waitForConnectionsToClose();
  replies = {};
});

test('requests are not held back to be sent together', async (t) => {
  const noDelay = t.mock.method(Socket.prototype, 'setNoDelay');
  const token = keepSession();
  replies = { MKDIR: ok };
  assert.equal((await mkdir(token)).status, 200);
  const ours = noDelay.mock.calls.filter((call) => (call.this as Socket).remotePort === port);
  assert.deepEqual(ours.map((call) => call.arguments[0]), [true]);
  sftpSessions.delete(token);
  await waitForConnectionsToClose();
  replies = {};
});

test('a kept connection that the server ended is not used again', async () => {
  const token = keepSession();
  replies = { MKDIR: ok };
  assert.equal((await mkdir(token)).status, 200);
  const before = signIns;
  lastClient.end();
  await waitForConnectionsToClose();
  assert.equal(sftpSessions.get(token)!.kept, undefined);
  assert.equal((await mkdir(token)).status, 200);
  assert.equal(signIns, before + 1);
  sftpSessions.delete(token);
  await waitForConnectionsToClose();
  replies = {};
});

test('a listing says where links lead', async () => {
  const token = keepSession();
  const at = (mode, size) => ({ mode, size, uid: 0, gid: 0, atime: 0, mtime: 7 });
  const link = (filename) => ({ filename, longname: '', attrs: at(0o120777, 4) });
  let reads = 0;
  replies = {
    REALPATH: (sftp, id) => sftp.name(id, [{ filename: '/srv', longname: '', attrs: {} }]),
    OPENDIR: (sftp, id) => sftp.handle(id, Buffer.from('h')),
    READDIR: (sftp, id) => (reads++ ? sftp.status(id, STATUS_CODE.EOF) : sftp.name(id, [link('bin'), link('site.conf'), link('broken')])),
    STAT: (sftp, id, path) => {
      if (path === '/srv/bin') return sftp.attrs(id, at(0o040755, 4096));
      if (path === '/srv/site.conf') return sftp.attrs(id, at(0o100644, 812));
      return sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
    },
    CLOSE: ok,
  };
  const { body } = await request(app()).post('/api/sftp/ls').send({ token, path: '/srv' });
  assert.deepEqual(body.entries.map(({ name, type, target, size }) => [name, type, target, size]), [
    ['bin', 'symlink', 'directory', 4096], ['broken', 'symlink', undefined, 4], ['site.conf', 'symlink', 'file', 812],
  ]);
  sftpSessions.delete(token);
  await waitForConnectionsToClose();
  replies = {};
});

test('a small file is read with its hash, and only a regular one up to the limit', async () => {
  const token = keepSession();
  const content = Buffer.from('port = 8080\n');
  const state = { mode: 0o100644, size: 0 }; // as /proc has it: made up while it is read
  replies = {
    STAT: (sftp, id) => sftp.attrs(id, { ...state, uid: 0, gid: 0, atime: 0, mtime: 0 }),
    OPEN: (sftp, id) => sftp.handle(id, Buffer.from('h')),
    READ: (sftp, id, _handle, offset) => (offset < content.length ? sftp.data(id, content.subarray(offset)) : sftp.status(id, STATUS_CODE.EOF)),
    CLOSE: ok,
  };
  const read = (max?: number) => request(app()).post('/api/sftp/read').send({ token, path: '/etc/app.conf', max }).buffer(true).parse((res, done) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  });
  const response = await read();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, content);
  assert.equal(response.headers['x-file-hash'], createHash('sha256').update(content).digest('hex'));
  assert.match(response.headers['content-type'], /octet-stream/);
  const refusal = async (pending) => { const { status, body } = await pending; return [status, JSON.parse(body).code]; };
  assert.deepEqual(await refusal(read(5)), [413, 'SFTP_FILE_TOO_LARGE']);
  state.size = 1e12;
  assert.deepEqual(await refusal(read()), [413, 'SFTP_FILE_TOO_LARGE']);
  state.mode = 0o010644; // a pipe
  assert.deepEqual(await refusal(read()), [400, 'SFTP_NOT_A_FILE']);
  sftpSessions.delete(token);
  await waitForConnectionsToClose();
  replies = {};
});

test('a bare "Failure" is explained by what is there', async () => {
  const attrs = { mode: 0o100644, size: 5, uid: 0, gid: 0, atime: 0, mtime: 0 };
  let reads = 0;
  const refuse = (sftp, id) => sftp.status(id, STATUS_CODE.FAILURE, 'Failure');
  replies = {
    MKDIR: refuse, RMDIR: refuse, RENAME: refuse, REMOVE: refuse,
    LSTAT: (sftp, id) => sftp.attrs(id, attrs),
    OPENDIR: (sftp, id) => sftp.handle(id, Buffer.from('h')),
    READDIR: (sftp, id) => (reads++ === 0 ? sftp.name(id, [{ filename: 'notes.txt', longname: '', attrs }]) : sftp.status(id, STATUS_CODE.EOF)),
    CLOSE: (sftp, id) => sftp.status(id, STATUS_CODE.OK),
  };
  const send = (action, body) => request(app()).post(`/api/sftp/${action}`).send({ token: TOKEN, ...body });
  const mkdir = await send('mkdir', { path: '/srv/photos' });
  assert.deepEqual([mkdir.status, mkdir.body.code, mkdir.body.error], [409, 'SFTP_PATH_EXISTS', 'photos already exists in this folder']);
  const rename = await send('rename', { path: '/srv/a.txt', name: 'b.txt' });
  assert.deepEqual([rename.status, rename.body.code, rename.body.error], [409, 'SFTP_PATH_EXISTS', 'b.txt already exists in this folder']);
  const rmdir = await send('delete', { path: '/srv/photos', isDirectory: true });
  assert.deepEqual([rmdir.status, rmdir.body.code], [409, 'SFTP_DIRECTORY_NOT_EMPTY']);
  const remove = await send('delete', { path: '/srv/a.txt' });
  assert.deepEqual([remove.status, remove.body.code], [500, 'SFTP_OPERATION_FAILED']);
  replies.LSTAT = (sftp, id) => sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
  assert.equal((await send('rename', { path: '/srv/a.txt', name: 'b.txt' })).body.code, 'SFTP_OPERATION_FAILED');
  await waitForConnectionsToClose();
  replies = {};
});
