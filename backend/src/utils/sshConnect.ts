import ssh2, { Client as SSHClient } from 'ssh2';
import { createHash } from 'node:crypto';
import { assertSafePrivateKey } from './sshKeyGuard.ts';
import { normalizeSshHostFingerprint, sshHostFingerprint } from './sshHostKey.ts';
import { sshClientError } from './sshError.ts';
import { log } from './logger.ts';

// Decrypting a passphrase-protected key runs a deliberately slow KDF on the
// event loop, and every SFTP operation opens a new connection. Keep the parsed
// result briefly so the cost is paid once per key, not once per request. The
// session maps already hold the key and passphrase in memory for this long.
//
// ssh2 takes a parsed key only through `authHandler`: as `privateKey` it keeps
// strings and Buffers and silently drops anything else. Use keyAuthOptions().
const PARSED_TTL_MS = 10 * 60 * 1000;
const PARSED_MAX = 50;
const parsedKeys = new Map<string, { key: unknown; expires: number }>();

export function parsedPrivateKey(privateKey: string, passphrase?: string): unknown {
  // Sessions always carry the stored key as text; anything else is left to ssh2.
  if (typeof privateKey !== 'string') return privateKey;
  assertSafePrivateKey(privateKey, passphrase);
  // Unencrypted keys are cheap to parse, so ssh2 handles them itself.
  if (!passphrase) return privateKey;
  const id = createHash('sha256').update(privateKey).update('\0').update(passphrase).digest('hex');
  const now = Date.now();
  const cached = parsedKeys.get(id);
  if (cached && cached.expires > now) return cached.key;
  const result = ssh2.utils.parseKey(privateKey, passphrase);
  // Passing a failed key back as text would run the same synchronous KDF again in Client.connect().
  const key = Array.isArray(result) ? result[0] : result;
  if (!key || key instanceof Error) throw new Error('SSH authentication failed: invalid private key or passphrase');
  if (parsedKeys.size >= PARSED_MAX) parsedKeys.delete(parsedKeys.keys().next().value as string);
  parsedKeys.set(id, { key, expires: now + PARSED_TTL_MS });
  return key;
}

export function keyAuthOptions(username: string, privateKey: string, passphrase?: string) {
  const key = parsedPrivateKey(privateKey, passphrase);
  if (typeof key === 'string') return { privateKey: key, passphrase: passphrase || undefined };
  return { authHandler: [{ type: 'publickey' as const, username, key: key as never }] };
}

/**
 * Create an authenticated SSH connection with host key verification.
 *
 * @param {{host:string, port:number, username:string, privateKey:string, passphrase?:string, hostFingerprint:string}} opts
 * @param {AbortSignal} [signal] ends the client if aborted before it is ready
 * @returns {Promise<import('ssh2').Client>}
 */
export function createSshConnection({ host, port, username, privateKey, passphrase, hostFingerprint }, signal?: AbortSignal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('SSH connection aborted'));
      return;
    }
    const conn = new SSHClient();
    // Abort ends the in-progress handshake instead of waiting for ready/timeout.
    signal?.addEventListener('abort', () => {
      conn.end();
      reject(new Error('SSH connection aborted'));
    }, { once: true });
    const expectedFingerprint = normalizeSshHostFingerprint(hostFingerprint);
    let hostVerificationError = '';

    conn.on('ready', () => resolve(conn));

    conn.on('error', (err) => {
      reject(new Error(hostVerificationError || err.message));
    });

    // A clean hang-up before ready emits close/end without an error; settle
    // instead of waiting forever. (No-op once ready has resolved.)
    const closedEarly = () => reject(new Error(hostVerificationError || 'SSH connection closed during handshake'));
    conn.on('end', closedEarly);
    conn.on('close', closedEarly);

    try {
      conn.connect({
        host,
        port,
        username,
        ...keyAuthOptions(username, privateKey, passphrase),
        readyTimeout: 10000,
        hostVerifier: (key) => {
          const presented = sshHostFingerprint(key);
          if (presented !== expectedFingerprint) {
            hostVerificationError = `SSH host key mismatch. Expected ${expectedFingerprint}, got ${presented}`;
            return false;
          }
          return true;
        },
      });
    } catch (err) {
      reject(err);
    }
  });
}

const SSH_LOW_WATER = 256 * 1024;
const SSH_HIGH_WATER = 1024 * 1024;
const SSH_HARD_LIMIT = 16 * 1024 * 1024;
const isTerminalSize = (value: unknown) => Number.isInteger(value) && (value as number) > 0 && (value as number) <= 1000;

/**
 * Bridge a browser WebSocket (the `/api/ssh` console) to an interactive shell
 * on the target. The client's close handler is registered before the
 * handshake, so a tab closed mid-connect still ends the SSH session.
 */
export async function proxySshShell(clientWs, sshSession) {
  const { requestId, node, vmid, port } = sshSession;
  let conn = null;
  let clientGone = false;
  // The browser reports its size as soon as the socket opens, long before there
  // is a shell to resize. Keep the latest one so the PTY starts at that size
  // instead of ssh2's 80x24 default.
  let shell = null;
  let size = { rows: 24, cols: 80 };
  clientWs.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type !== 'resize' || !isTerminalSize(msg.cols) || !isTerminalSize(msg.rows)) return;
      size = { rows: msg.rows, cols: msg.cols };
      shell?.setWindow(size.rows, size.cols, 0, 0);
    } catch { /* ignore bad messages */ }
  });
  const handshake = new AbortController();
  clientWs.on('close', () => {
    clientGone = true;
    handshake.abort();
    conn?.end();
  });

  try {
    conn = await createSshConnection(sshSession, handshake.signal);
  } catch (err) {
    if (clientGone) return;
    const clientError = sshClientError(err);
    log('error', 'ssh_connection_failed', { requestId, node, vmid, code: clientError.code, errorName: err?.name || 'Error' });
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify({ type: 'error', ...clientError }));
      clientWs.close();
    }
    return;
  }

  if (clientGone) {
    conn.end();
    return;
  }

  log('info', 'ssh_connected', { requestId, node, vmid, port });
  clientWs.send(JSON.stringify({ type: 'status', status: 'connected' }));

  // createSshConnection's own error listener only settles the handshake; a
  // transport failure after ready (e.g. ECONNRESET) is reported here.
  conn.on('error', (err) => {
    const clientError = sshClientError(err);
    log('error', 'ssh_connection_failed', { requestId, node, vmid, code: clientError.code, errorName: err?.name || 'Error' });
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify({ type: 'error', ...clientError }));
      clientWs.close();
    }
  });
  conn.on('close', () => {
    if (clientWs.readyState === 1) clientWs.close();
  });

  const failShell = (err) => {
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify({ type: 'error', ...sshClientError(err) }));
      clientWs.close();
    }
    conn.end();
  };

  // ssh2 throws "Not connected" synchronously if the transport dropped right after ready.
  try {
    const requested = size;
    conn.shell({ term: 'xterm-256color', ...requested }, (err, stream) => {
      if (err) {
        failShell(err);
        return;
      }

      shell = stream;
      // Resized while the shell was opening.
      if (size !== requested) stream.setWindow(size.rows, size.cols, 0, 0);

      // A browser that stops reading must not make the portal buffer the
      // guest's output without limit: pause the shell while the socket is
      // behind, and give up on one that never drains.
      const forward = (data) => {
        if (clientWs.readyState !== 1) return;
        clientWs.send(JSON.stringify({ type: 'data', data: data.toString('base64') }), () => {
          if (stream.isPaused?.() && clientWs.bufferedAmount < SSH_LOW_WATER) stream.resume();
        });
        if (clientWs.bufferedAmount > SSH_HARD_LIMIT) {
          clientWs.terminate();
          conn.end();
        } else if (clientWs.bufferedAmount > SSH_HIGH_WATER) {
          stream.pause?.();
        }
      };
      stream.on('data', forward);
      stream.stderr.on('data', forward);

      stream.on('close', () => {
        if (clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({ type: 'status', status: 'disconnected' }));
          clientWs.close();
        }
      });

      clientWs.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw);
          // Only a string: Buffer.from treats any object with a "length" as an
          // array of that size, so a tiny message could allocate gigabytes.
          if (msg.type === 'data' && typeof msg.data === 'string') {
            stream.write(Buffer.from(msg.data, 'base64'));
          }
        } catch { /* ignore bad messages */ }
      });

      clientWs.on('close', () => stream.close());
    });
  } catch (err) {
    failShell(err);
  }
}
