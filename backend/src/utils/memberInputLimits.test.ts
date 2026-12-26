// Limits on what a member can make the single backend process do: parsing an
// uploaded SSH key, listing their own guest's directories and feeding the SSH
// console. Run with:  node --test src/utils/memberInputLimits.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import ssh2 from 'ssh2';
import {
  assertSafePrivateKey, MAX_BCRYPT_ROUNDS, MAX_PRIVATE_KEY_BYTES,
} from './sshKeyGuard.ts';
import { derivePublicKey } from './sshPublicKey.ts';
import { MAX_LIST_ENTRIES, MAX_LIST_ROUNDS, readDirectory } from './sftpList.ts';
import { proxySshShell } from './sshConnect.ts';
import { Client as SSHClient } from 'ssh2';

const encryptedKey = (rounds: number) => ssh2.utils.generateKeyPairSync('ed25519', {
  passphrase: 'pw', cipher: 'aes256-ctr', rounds,
}).private;

test('keys with an ordinary KDF cost are accepted and still parse', () => {
  const key = encryptedKey(16);
  assert.doesNotThrow(() => assertSafePrivateKey(key, 'pw'));
  assert.match(derivePublicKey(key, 'pw'), /^ssh-ed25519 /);
  assert.doesNotThrow(() => assertSafePrivateKey(ssh2.utils.generateKeyPairSync('ed25519').private));
});

test('a key that states an excessive KDF cost is refused before it is parsed', () => {
  // Built with a small cost, then only the stated round count is rewritten, so
  // the test never pays for the KDF either.
  const pem = encryptedKey(16);
  const body = Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
  const at = body.indexOf(Buffer.from([0, 0, 0, 16]), body.indexOf('bcrypt'));
  // The rounds field follows the 16-byte salt inside kdfoptions.
  const rounds = body.indexOf(Buffer.from([0, 0, 0, 16]), at + 4);
  body.writeUInt32BE(MAX_BCRYPT_ROUNDS + 1, rounds);
  const edited = `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.toString('base64').match(/.{1,70}/g)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
  assert.throws(() => assertSafePrivateKey(edited, 'pw'), /KDF rounds/);
  assert.equal(derivePublicKey(edited, 'pw'), '');
});

test('oversized keys and non-text input are refused', () => {
  const big = `-----BEGIN RSA PRIVATE KEY-----\n${'a: b\n'.repeat(MAX_PRIVATE_KEY_BYTES / 4)}`;
  assert.throws(() => assertSafePrivateKey(big), /larger than/);
  assert.throws(() => assertSafePrivateKey({ length: 1e9 }), /must be text/);
  assert.throws(() => assertSafePrivateKey('x', ['y']), /Passphrase must be text/);
  assert.equal(derivePublicKey(big), '');
});

test('PuTTY keys may not state an excessive Argon2 cost', () => {
  const ppk = (extra: string) => `PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: aes256-cbc\n${extra}\n`;
  assert.doesNotThrow(() => assertSafePrivateKey(ppk('Argon2-Memory: 8192\nArgon2-Passes: 13\nArgon2-Parallelism: 1')));
  for (const extra of ['Argon2-Memory: 4194304', 'Argon2-Passes: 100000', 'Argon2-Parallelism: 255', 'Argon2-Passes: 1\nArgon2-Passes: 100000']) {
    assert.throws(() => assertSafePrivateKey(ppk(extra)), /PuTTY key Argon2/, extra);
  }
});

function fakeSftp(batch: unknown[]) {
  const calls = { readdir: 0, closed: 0 };
  return {
    calls,
    opendir: (_path: string, cb: (err: null, handle: Buffer) => void) => cb(null, Buffer.from('h')),
    readdir: (_handle: Buffer, cb: (err: null, list: unknown[]) => void) => { calls.readdir += 1; setImmediate(() => cb(null, batch)); },
    close: (_handle: Buffer, cb: () => void) => { calls.closed += 1; cb(); },
  };
}

test('a directory listing that never ends is cut off', async () => {
  const many = fakeSftp(Array.from({ length: 500 }, (_, i) => ({ filename: String(i) })));
  const full = await readDirectory(many, '/');
  assert.equal(full.truncated, true);
  assert.equal(full.entries.length, MAX_LIST_ENTRIES);
  assert.equal(many.calls.closed, 1);
  const empty = fakeSftp([]);
  const stalled = await readDirectory(empty, '/');
  assert.equal(stalled.truncated, true);
  assert.equal(empty.calls.readdir, MAX_LIST_ROUNDS);
});

test('the SSH console ignores input that is not a string and sizes that are not terminal sizes', async (t) => {
  const writes: Buffer[] = [];
  const windows: number[][] = [];
  const stream = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    write: (data: Buffer) => writes.push(data),
    setWindow: (rows: number, cols: number) => windows.push([rows, cols]),
    close() {},
  });
  t.mock.method(SSHClient.prototype, 'connect', function (this: EventEmitter) { queueMicrotask(() => this.emit('ready')); return this; });
  t.mock.method(SSHClient.prototype, 'shell', (_opts: unknown, cb: (err: null, s: unknown) => void) => cb(null, stream));
  t.mock.method(SSHClient.prototype, 'end', function (this: unknown) { return this; });
  const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send() {}, close() {} });
  await proxySshShell(ws, {
    host: '10.0.0.5', port: 22, username: 'u', privateKey: 'k', hostFingerprint: 'SHA256:x',
  });
  const send = (msg: unknown) => ws.emit('message', JSON.stringify(msg));
  send({ type: 'data', data: { length: 100_000_000 } });
  send({ type: 'data', data: 12 });
  send({ type: 'data' });
  send({ type: 'resize', cols: '80', rows: 24 });
  send({ type: 'resize', cols: 80, rows: 1e9 });
  assert.equal(writes.length, 0);
  assert.equal(windows.length, 0);
  send({ type: 'data', data: Buffer.from('ls\n').toString('base64') });
  send({ type: 'resize', cols: 80, rows: 24 });
  assert.equal(String(writes[0]), 'ls\n');
  assert.deepEqual(windows, [[24, 80]]);
});
