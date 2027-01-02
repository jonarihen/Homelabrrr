import ssh2, { Client as SSHClient } from 'ssh2';
import { createHash } from 'node:crypto';
import { assertSafePrivateKey } from './sshKeyGuard.ts';
import { normalizeSshHostFingerprint, sshHostFingerprint } from './sshHostKey.ts';
import { sshClientError } from './sshError.ts';
import { log } from './logger.ts';
import { OutputHistory, canHold, registerConsole, resumeConsole } from './consoleResume.ts';
import { wasRevoked } from './consoleSockets.ts';
import {
  attachCommand, captureCommand, createCommand, folderCommand, isTmuxSessionId, isTmuxSessionName, killCommand, layoutCommand,
  leaveScrollCommand, listCommand, parseCapture, parseFolder, parseLayout, parseScrolled, parseSessions, scrolledCommand,
} from './tmux.ts';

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
 * @param {object} [options] extra ssh2 connect options
 * @returns {Promise<import('ssh2').Client>}
 */
export function createSshConnection({ host, port, username, privateKey, passphrase, hostFingerprint }, signal?: AbortSignal, options = {}) {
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
        ...options,
        hostVerifier: (key) => {
          const presented = sshHostFingerprint(key);
          if (presented !== expectedFingerprint) {
            hostVerificationError = `SSH host key mismatch. Expected ${expectedFingerprint}, got ${presented}`;
            return false;
          }
          return true;
        },
      });
      // ssh2 writes a packet in two parts. Without this the second one waits for
      // the server to confirm the first: 40 ms for every answer, or key typed.
      conn.setNoDelay(true);
    } catch (err) {
      reject(err);
    }
  });
}

const SSH_LOW_WATER = 256 * 1024;
const SSH_HIGH_WATER = 1024 * 1024;
const SSH_HARD_LIMIT = 16 * 1024 * 1024;
const isTerminalSize = (value: unknown) => Number.isInteger(value) && (value as number) > 0 && (value as number) <= 1000;

const MAIN = 'main';
// sshd allows ten sessions per connection by default; leave room for the
// short-lived commands behind the tmux menu.
const MAX_CHANNELS = 8;
const COMMAND_TIMEOUT_MS = 10_000;
const COMMAND_MAX_OUTPUT = 64 * 1024;
const HISTORY_MAX_OUTPUT = 4 * 1024 * 1024;
const isChannelId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9-]{1,32}$/.test(value);

interface Size { rows: number; cols: number }
interface Channel { size: Size; stream: any; closing: boolean; history: OutputHistory }
const newChannel = (size: Size): Channel => ({ size, stream: null, closing: false, history: new OutputHistory() });

// Run one command on its own channel and collect its (bounded) output.
function runCommand(conn, command: string, maxOutput = COMMAND_MAX_OUTPUT): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, stream) => {
      if (err) { reject(err); return; }
      const chunks: Buffer[] = [];
      let length = 0;
      let code: number | null = null;
      const timer = setTimeout(() => { stream.close(); reject(new Error('Command timed out')); }, COMMAND_TIMEOUT_MS);
      stream.on('data', (chunk) => { if (length < maxOutput) { chunks.push(chunk); length += chunk.length; } });
      stream.stderr.on('data', () => { /* drained so the command cannot block on it */ });
      stream.on('exit', (value) => { code = value ?? null; });
      stream.on('close', () => { clearTimeout(timer); resolve({ code, output: Buffer.concat(chunks).subarray(0, maxOutput).toString('utf8') }); });
    });
  });
}

// One tmux request from the console. The actions of the menu answer with the
// current sessions, so it never shows a stale list.
async function runTmux(conn, msg) {
  let created = '';
  if (msg.action === 'layout' || msg.action === 'capture') {
    if (!isTmuxSessionId(msg.session)) return { error: 'Unknown tmux session' };
    const layout = msg.action === 'layout';
    const { code, output } = await runCommand(conn, layout ? layoutCommand(msg.session) : captureCommand(msg.session), layout ? undefined : HISTORY_MAX_OUTPUT);
    if (code !== 0) return { error: 'tmux did not answer. The session may have ended.' };
    return layout ? { panes: parseLayout(output) } : parseCapture(output);
  }
  if (msg.action === 'scrolled' || msg.action === 'leave-scroll') {
    if (!isTmuxSessionId(msg.session)) return { error: 'Unknown tmux session' };
    const ask = msg.action === 'scrolled';
    const { code, output } = await runCommand(conn, ask ? scrolledCommand(msg.session) : leaveScrollCommand(msg.session));
    if (code !== 0) return { error: 'tmux did not answer. The session may have ended.' };
    return { scrolled: ask && parseScrolled(output) };
  }
  if (msg.action === 'folder') {
    if (!isTmuxSessionId(msg.session)) return { error: 'Unknown tmux session' };
    const { code, output } = await runCommand(conn, folderCommand(msg.session));
    return code === 0 ? { folder: parseFolder(output) } : { error: 'tmux did not answer. The session may have ended.' };
  }
  if (msg.action === 'create') {
    if (!isTmuxSessionName(msg.name)) return { error: 'Use letters, digits, - and _ in the name (at most 50)' };
    const result = await runCommand(conn, createCommand(msg.name));
    if (result.code === 127) return { installed: false, sessions: [] };
    if (result.code !== 0) return { error: 'tmux could not create the session. The name may already be in use.' };
    created = result.output.trim();
  } else if (msg.action === 'kill') {
    if (!isTmuxSessionId(msg.session)) return { error: 'Unknown tmux session' };
    await runCommand(conn, killCommand(msg.session));
  } else if (msg.action !== 'list') {
    return { error: 'Unknown tmux action' };
  }
  const { code, output } = await runCommand(conn, listCommand());
  // Any other failure is tmux saying that no server, so no session, is running.
  return { installed: code !== 127, sessions: code === 0 ? parseSessions(output) : [], ...(isTmuxSessionId(created) ? { created } : {}) };
}

/**
 * Bridge a browser WebSocket (the `/api/ssh` console) to interactive terminals
 * on the target. One SSH connection carries several channels: the shell that
 * opens with the console ("main"), further shells, and attached tmux sessions.
 * Messages without a channel id mean "main".
 *
 * The client's handlers are registered before the handshake, so a tab closed
 * mid-connect still ends the SSH session.
 *
 * A browser that drops off without closing the console can come back to it with
 * the id from the "connected" message (utils/consoleResume.ts): a sign-in with
 * `resume` takes over the running connection instead of opening one.
 */
export async function proxySshShell(firstWs, sshSession) {
  const { requestId, node, vmid, port } = sshSession;
  if (sshSession.resume) {
    if (resumeConsole(sshSession.resume, sshSession, firstWs)) return;
    if (firstWs.readyState === 1) firstWs.send(JSON.stringify({ type: 'error', error: 'The shells on this connection have ended' }));
    firstWs.close();
    return;
  }
  let conn = null;
  let clientGone = false;
  let clientWs = firstWs;
  const channels = new Map<string, Channel>();
  // The browser reports its size as soon as the socket opens, long before there
  // is a shell to resize. Keep the latest one so the PTY starts at that size
  // instead of ssh2's 80x24 default.
  channels.set(MAIN, newChannel({ rows: 24, cols: 80 }));

  const send = (payload) => { if (clientWs.readyState === 1) clientWs.send(JSON.stringify(payload)); };
  const failConsole = (err) => {
    if (clientWs.readyState !== 1) return;
    send({ type: 'error', ...sshClientError(err) });
    clientWs.close();
  };

  // A browser that stops reading must not make the portal buffer the guest's
  // output without limit: pause the terminals while the socket is behind, and
  // give up on one that never drains.
  const paused = new Set<any>();
  // A browser that came back first has to say what it already has.
  let resuming = false;
  const forward = (id: string, stream) => (data) => {
    channels.get(id)?.history.push(data);
    if (clientWs.readyState !== 1 || resuming) return;
    clientWs.send(JSON.stringify({ type: 'data', ch: id, data: data.toString('base64') }), () => {
      if (clientWs.bufferedAmount >= SSH_LOW_WATER) return;
      for (const waiting of paused) waiting.resume?.();
      paused.clear();
    });
    if (clientWs.bufferedAmount > SSH_HARD_LIMIT) {
      clientWs.terminate();
      conn.end();
    } else if (clientWs.bufferedAmount > SSH_HIGH_WATER) {
      stream.pause?.();
      paused.add(stream);
    }
  };

  const channelEnded = (id: string, error?: string) => {
    if (!channels.delete(id)) return;
    send({ type: 'closed', ch: id, ...(error ? { error } : {}) });
    // The console lives as long as any of its terminals.
    if (channels.size) return;
    send({ type: 'status', status: 'disconnected' });
    if (clientWs.readyState === 1) clientWs.close();
    conn.end();
  };

  const startChannel = (id: string, command?: string) => {
    const channel = channels.get(id)!;
    const requested = channel.size;
    const pty = { term: 'xterm-256color', ...requested };
    const opened = (err, stream) => {
      if (err) {
        if (id === MAIN) { failConsole(err); conn.end(); }
        else channelEnded(id, 'The server refused another terminal on this connection');
        return;
      }
      channel.stream = stream;
      // Resized, or closed again, while it was opening.
      if (channel.size !== requested) stream.setWindow(channel.size.rows, channel.size.cols, 0, 0);
      if (channel.closing) stream.close();
      stream.on('data', forward(id, stream));
      stream.stderr.on('data', forward(id, stream));
      stream.on('close', () => { paused.delete(stream); channelEnded(id); });
      send({ type: 'opened', ch: id });
    };
    if (command) conn.exec(command, { pty }, opened);
    else conn.shell(pty, opened);
  };

  let tmuxBusy = false;
  const handleTmux = async (msg) => {
    // Ids start over on the next socket, so an answer must not end up there.
    const asker = clientWs;
    const reply = (payload) => { if (clientWs === asker) send({ type: 'tmux', id: msg.id, ...payload }); };
    if (!conn || !channels.size) return reply({ error: 'Not connected yet' });
    if (tmuxBusy) return reply({ error: 'tmux is still answering the previous request' });
    tmuxBusy = true;
    try { reply(await runTmux(conn, msg)); }
    catch { reply({ error: 'The server did not answer the tmux request' }); }
    finally { tmuxBusy = false; }
  };

  // Send what got lost with the old connection, then let the output flow again.
  const catchUp = (received) => {
    if (!resuming) return;
    resuming = false;
    for (const [id, { history, stream }] of channels) {
      const missed = history.since(received?.[id]);
      // With the position after it: if more got lost than is kept, the browser
      // cannot count its way there, and would ask for the same output again.
      if (missed.length) send({ type: 'data', ch: id, data: missed.toString('base64'), total: history.total });
      stream?.resume?.();
    }
  };

  let ready = false;
  const onMessage = (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg?.type === 'ping') { send({ type: 'pong' }); return; }
      if (msg?.type === 'resume') { catchUp(msg.received); return; }
      if (msg?.type === 'tmux') { if (Number.isInteger(msg.id)) void handleTmux(msg); return; }
      const id = msg.ch === undefined ? MAIN : msg.ch;
      if (!isChannelId(id)) return;
      const channel = channels.get(id);
      const size = isTerminalSize(msg.cols) && isTerminalSize(msg.rows) ? { rows: msg.rows, cols: msg.cols } : null;
      if (msg.type === 'open') {
        if (channel || !ready) return;
        const attach = msg.kind === 'tmux';
        if (channels.size >= MAX_CHANNELS || (attach && !isTmuxSessionId(msg.session))) {
          send({ type: 'closed', ch: id, error: attach && channels.size < MAX_CHANNELS ? 'Unknown tmux session' : `At most ${MAX_CHANNELS} terminals per connection` });
          return;
        }
        channels.set(id, newChannel(size ?? { rows: 24, cols: 80 }));
        try { startChannel(id, attach ? attachCommand(msg.session, msg.mouse !== false) : undefined); }
        catch { channelEnded(id, 'The connection to the server was lost'); }
        return;
      }
      if (!channel) return;
      // Only a string: Buffer.from treats any object with a "length" as an
      // array of that size, so a tiny message could allocate gigabytes.
      if (msg.type === 'data' && typeof msg.data === 'string') {
        channel.stream?.write(Buffer.from(msg.data, 'base64'));
      } else if (msg.type === 'resize' && size) {
        channel.size = size;
        channel.stream?.setWindow(size.rows, size.cols, 0, 0);
      } else if (msg.type === 'close') {
        channel.closing = true;
        channel.stream?.close();
      }
    } catch { /* ignore bad messages */ }
  };
  const handshake = new AbortController();
  let resumable: ReturnType<typeof registerConsole> | null = null;
  const finish = () => {
    clientGone = true;
    resumable?.forget();
    handshake.abort();
    for (const { stream } of channels.values()) stream?.close();
    conn?.end();
  };
  const listen = (ws) => {
    clientWs = ws;
    ws.on('message', (raw) => { if (ws === clientWs) onMessage(raw); });
    ws.on('close', (code) => {
      if (ws !== clientWs) return; // another socket has taken over
      if (!resumable || !channels.size || !canHold(code) || wasRevoked(ws)) { finish(); return; }
      paused.clear();
      for (const { stream } of channels.values()) stream?.pause?.();
      resumable.hold();
      log('info', 'ssh_console_held', { requestId, node, vmid });
    });
  };
  listen(clientWs);

  try {
    // Keepalives stop firewalls from dropping a terminal that sits idle.
    conn = await createSshConnection(sshSession, handshake.signal, { keepaliveInterval: 30_000, keepaliveCountMax: 4 });
  } catch (err) {
    if (clientGone) return;
    log('error', 'ssh_connection_failed', { requestId, node, vmid, code: sshClientError(err).code, errorName: err?.name || 'Error' });
    failConsole(err);
    return;
  }

  if (clientGone) {
    conn.end();
    return;
  }

  log('info', 'ssh_connected', { requestId, node, vmid, port });
  resumable = registerConsole(sshSession, {
    end: finish,
    attach(ws) {
      const old = clientWs;
      resuming = true;
      tmuxBusy = false; // whoever asked is gone
      listen(ws);
      if (old.readyState === 1) old.terminate();
      for (const { stream } of channels.values()) stream?.pause?.();
      log('info', 'ssh_console_resumed', { requestId, node, vmid });
      send({ type: 'status', status: 'connected', resume: resumable!.id, resumed: [...channels.keys()] });
    },
  });
  send({ type: 'status', status: 'connected', resume: resumable.id });

  // createSshConnection's own error listener only settles the handshake; a
  // transport failure after ready (e.g. ECONNRESET) is reported here.
  conn.on('error', (err) => {
    log('error', 'ssh_connection_failed', { requestId, node, vmid, code: sshClientError(err).code, errorName: err?.name || 'Error' });
    failConsole(err);
  });
  conn.on('close', () => {
    resumable?.forget();
    if (clientWs.readyState === 1) clientWs.close();
  });

  // ssh2 throws "Not connected" synchronously if the transport dropped right after ready.
  try {
    startChannel(MAIN);
    ready = true;
  } catch (err) {
    failConsole(err);
    conn.end();
  }
}
