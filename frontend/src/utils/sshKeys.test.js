import test from 'node:test';
import assert from 'node:assert/strict';
import { allowKeyCommand, firstChoice } from './sshKeys.js';

test('a new VM gets the key the console will use', () => {
  const keys = [{ id: 1, public_key: '' }, { id: 2, public_key: 'ssh-ed25519 A a' }, { id: 3, public_key: 'ssh-ed25519 B b' }];
  assert.equal(firstChoice(keys, null).id, 2);
  assert.equal(firstChoice(keys, 3).id, 3);
  assert.equal(firstChoice(keys, 1).id, 2); // has no public half to put anywhere
  assert.equal(firstChoice([keys[0]], 1), undefined);
});

test('the line for the shell holds one key and nothing that ends its quotes', () => {
  assert.equal(allowKeyCommand('ssh-ed25519 AAAA maja@homelabrrr\n'),
    "umask 077; mkdir -p ~/.ssh; echo 'ssh-ed25519 AAAA maja@homelabrrr' >> ~/.ssh/authorized_keys");
  const odd = allowKeyCommand("ssh-rsa AAAA it's mine\nssh-rsa BBBB");
  assert.equal(odd.split("'").length - 1, 2);
  assert.doesNotMatch(odd, /BBBB/);
});
