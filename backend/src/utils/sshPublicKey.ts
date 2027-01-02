import ssh2 from 'ssh2';
import { assertSafePrivateKey } from './sshKeyGuard.ts';

// ssh2 is CommonJS; `utils` isn't picked up as a named ESM export, so reach it
// through the default (module.exports) object.
const { parseKey, generateKeyPairSync } = ssh2.utils;

// Derive the OpenSSH `authorized_keys` public-key line from a private key, so a
// key added with only its private half can still be used for cloud-init
// provisioning (which injects the public key into the guest).
//
// Returns '' when the public key can't be derived — most commonly an encrypted
// private key added without its passphrase, or an unsupported key format. The
// caller treats '' as "no public key" and warns the user.
export function derivePublicKey(privateKey, passphrase = '') {
  try {
    // Refuse keys whose parse would stall the event loop (also for keys stored
    // before this limit existed). '' is the same answer as an unusable key.
    assertSafePrivateKey(privateKey, passphrase);
    const result = parseKey(privateKey, passphrase ? passphrase : undefined);
    const key = Array.isArray(result) ? result[0] : result;
    if (!key || key instanceof Error || typeof key.getPublicSSH !== 'function') return '';
    const type = key.type;
    const blob = key.getPublicSSH();
    if (!type || !blob || !blob.length) return '';
    const comment = typeof key.comment === 'string' ? key.comment.trim() : '';
    return `${type} ${blob.toString('base64')}${comment ? ` ${comment}` : ''}`;
  } catch {
    return '';
  }
}

// A new Ed25519 pair in OpenSSH format. ssh2 drops a leading zero byte from the
// public key, which makes about one pair in 256 useless, so those are thrown
// away. Only then does the public half differ in length.
const ED25519_BLOB_BYTES = 51;

export function createKeyPair(comment: string): { privateKey: string; publicKey: string } {
  for (;;) {
    const pair = generateKeyPairSync('ed25519', { comment });
    const publicKey = pair.public.trim();
    if (Buffer.from(publicKey.split(' ')[1], 'base64').length === ED25519_BLOB_BYTES) return { privateKey: pair.private, publicKey };
  }
}
