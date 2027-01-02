import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeyPair, derivePublicKey } from './sshPublicKey.ts';

test('every key made here is whole', () => {
  // ssh2 writes a useless pair about once in 256.
  for (let i = 0; i < 1500; i += 1) {
    const { privateKey, publicKey } = createKeyPair('maja@homelabrrr');
    const [type, blob, comment] = publicKey.split(' ');
    assert.deepEqual([type, Buffer.from(blob, 'base64').length, comment], ['ssh-ed25519', 51, 'maja@homelabrrr']);
    if (i < 20) assert.equal(derivePublicKey(privateKey), publicKey);
  }
});
