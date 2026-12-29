// Cost limits for member-supplied private keys, applied before any library is
// allowed to parse one.
//
// ssh2 parses keys synchronously on the event loop. An encrypted OpenSSH key
// states its own bcrypt round count (a 32-bit number, roughly 16 ms per round),
// and its legacy PEM pattern backtracks quadratically on large malformed input.
// Either one lets a single uploaded key freeze the whole portal. puttygen reads
// the Argon2 cost of a PPK v3 file from the file itself in the same way.

// An RSA-16384 key is about 13 KB.
export const MAX_PRIVATE_KEY_BYTES = 24 * 1024;
export const MAX_PASSPHRASE_BYTES = 1024;
// ssh-keygen defaults to 16 (24 on newer releases); 128 costs about 2 s once.
export const MAX_BCRYPT_ROUNDS = 128;
const MAX_ARGON2_MEMORY_KB = 131_072;
const MAX_ARGON2_PASSES = 64;
const MAX_ARGON2_PARALLELISM = 4;

export class SshKeyRejected extends Error {
  status = 400;
  statusCode = 400;
  code = 'SSH_KEY_REJECTED';
}

// Same extraction ssh2 uses (protocol/keyParser.js), so the block measured here
// is the block it would decode.
const OPENSSH_RE = /-----BEGIN OPENSSH PRIVATE KEY-----(?:\r\n|\n)([\s\S]+)(?:\r\n|\n)-----END OPENSSH PRIVATE KEY-----/;

function readString(data: Buffer, offset: number): { value: Buffer; next: number } | null {
  if (offset + 4 > data.length) return null;
  const length = data.readUInt32BE(offset);
  if (offset + 4 + length > data.length) return null;
  return { value: data.subarray(offset + 4, offset + 4 + length), next: offset + 4 + length };
}

/** Does this private key need a passphrase? Reads the key's own header, without parsing it. */
export function isPassphraseProtected(privateKey: string): boolean {
  const match = OPENSSH_RE.exec(privateKey.trim());
  if (match) {
    // The cipher is named inside the base64 body; "none" means unprotected.
    const data = Buffer.from(match[1], 'base64');
    const cipher = data.subarray(0, 15).toString('utf8') === 'openssh-key-v1\0' ? readString(data, 15) : null;
    return !!cipher && cipher.value.toString('utf8') !== 'none';
  }
  return /^(-----BEGIN ENCRYPTED PRIVATE KEY-----|Proc-Type: 4,ENCRYPTED|Encryption: aes)/m.test(privateKey);
}

// bcrypt rounds stated by an OpenSSH key, or null when it has none (or is not one).
function openSshBcryptRounds(key: string): number | null {
  const match = OPENSSH_RE.exec(key);
  if (!match) return null;
  const data = Buffer.from(match[1], 'base64');
  if (data.subarray(0, 15).toString('utf8') !== 'openssh-key-v1\0') return null;
  const cipher = readString(data, 15);
  const kdf = cipher && readString(data, cipher.next);
  if (!kdf || kdf.value.toString('utf8') !== 'bcrypt') return null;
  const options = readString(data, kdf.next);
  const salt = options && readString(options.value, 0);
  if (!options || !salt || salt.next + 4 > options.value.length) return null;
  return options.value.readUInt32BE(salt.next);
}

function checkPpkCost(key: string): void {
  const limits: Record<string, number> = {
    'Argon2-Memory': MAX_ARGON2_MEMORY_KB,
    'Argon2-Passes': MAX_ARGON2_PASSES,
    'Argon2-Parallelism': MAX_ARGON2_PARALLELISM,
  };
  for (const [header, max] of Object.entries(limits)) {
    const found = [...key.matchAll(new RegExp(`^${header}:[ \\t]*(.*?)[ \\t]*\\r?$`, 'gm'))];
    if (!found.length) continue;
    const value = Number(found[0][1]);
    if (found.length > 1 || !Number.isInteger(value) || value < 1 || value > max) {
      throw new SshKeyRejected(`PuTTY key ${header} must be a single value no greater than ${max}`);
    }
  }
}

/** Throws SshKeyRejected when parsing this key could stall the server. */
export function assertSafePrivateKey(privateKey: unknown, passphrase: unknown = ''): void {
  if (typeof privateKey !== 'string') throw new SshKeyRejected('Private key must be text');
  if (Buffer.byteLength(privateKey) > MAX_PRIVATE_KEY_BYTES) {
    throw new SshKeyRejected(`Private key is larger than ${MAX_PRIVATE_KEY_BYTES / 1024} KB`);
  }
  if (passphrase !== undefined && passphrase !== null && typeof passphrase !== 'string') {
    throw new SshKeyRejected('Passphrase must be text');
  }
  if (typeof passphrase === 'string' && Buffer.byteLength(passphrase) > MAX_PASSPHRASE_BYTES) {
    throw new SshKeyRejected('Passphrase is too long');
  }
  const trimmed = privateKey.trim();
  const rounds = openSshBcryptRounds(trimmed);
  if (rounds !== null && rounds > MAX_BCRYPT_ROUNDS) {
    throw new SshKeyRejected(`This key uses ${rounds} KDF rounds; the limit is ${MAX_BCRYPT_ROUNDS} (re-encrypt it with "ssh-keygen -p -a 64")`);
  }
  if (trimmed.startsWith('PuTTY-User-Key-File')) checkPpkCost(trimmed);
}
