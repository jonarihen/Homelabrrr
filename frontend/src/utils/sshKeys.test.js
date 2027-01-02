import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allowKeyCommand, firstChoice } from './sshKeys.js';

test('a new VM gets the default key, or the first that can be put there', () => {
  const keys = [{ id: 1, public_key: '' }, { id: 2, public_key: 'ssh-ed25519 A a' }, { id: 3, public_key: 'ssh-ed25519 B b' }];
  assert.equal(firstChoice(keys, null).id, 2);
  assert.equal(firstChoice(keys, 3).id, 3);
  assert.equal(firstChoice(keys, 1).id, 2); // has no public half to put anywhere
  assert.equal(firstChoice([keys[0]], 1), undefined);
});

test('the line for the shell holds one key and nothing that ends its quotes', () => {
  assert.equal(allowKeyCommand('ssh-ed25519 AAAA maja@homelabrrr\n'),
    "umask 077; mkdir -p ~/.ssh; (echo; echo 'ssh-ed25519 AAAA maja@homelabrrr') >> ~/.ssh/authorized_keys");
  const odd = allowKeyCommand("ssh-rsa AAAA it's mine\nssh-rsa BBBB");
  assert.equal(odd.split("'").length - 1, 2);
  assert.doesNotMatch(odd, /BBBB/);
});

test('the line adds a key of its own, also after a last line without an end', () => {
  const home = mkdtempSync(join(tmpdir(), 'keys-'));
  mkdirSync(join(home, '.ssh'));
  const file = join(home, '.ssh/authorized_keys');
  writeFileSync(file, 'ssh-ed25519 OLD laptop');
  execFileSync('sh', ['-c', allowKeyCommand('ssh-ed25519 NEW phone')], { env: { HOME: home, PATH: process.env.PATH } });
  assert.deepEqual(readFileSync(file, 'utf8').split('\n').filter(Boolean), ['ssh-ed25519 OLD laptop', 'ssh-ed25519 NEW phone']);
  rmSync(home, { recursive: true });
});
