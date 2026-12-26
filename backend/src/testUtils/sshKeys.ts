import ssh2 from 'ssh2';

// ssh2 1.17 writes a malformed ed25519 pair about once in 300 (both halves
// together), so a test using a freshly generated key fails at random without
// this check. Checking the public half avoids decrypting protected keys.
export function fixtureKeyPair(type: 'ed25519' | 'rsa' = 'ed25519', options: Record<string, unknown> = {}) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const key = ssh2.utils.generateKeyPairSync(type as 'ed25519', options as never);
    if (!(ssh2.utils.parseKey(key.public) instanceof Error)) return key;
  }
  throw new Error('Could not generate a parseable SSH fixture key');
}
