import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import ssh2 from 'ssh2';
import { createSshConnection, proxySshShell } from './sshConnect.ts';
import { HOLD_MS, MAX_HELD_PER_USER, OutputHistory, canResume, endHeldConsoles, registerConsole } from './consoleResume.ts';
import { closeSessionConsoles, revalidateConsoles, trackConsoleSocket } from './consoleSockets.ts';
import { fixtureKeyPair } from '../testUtils/sshKeys.ts';

const { Server, utils } = ssh2;

const hostKey = fixtureKeyPair();
const clientKey = fixtureKeyPair();
const hostFingerprint = `SHA256:${createHash('sha256')
  .update(Buffer.from(String(hostKey.public).split(' ')[1], 'base64'))
  .digest('base64')}`;

let liveConnections = 0;
let authDelayMs = 0;
let refuseShell = false;
let shellDelayMs = 0;
/** Terminal sizes the guest was told about, oldest first. */
let guestSizes: string[] = [];
/** Commands run on their own channel, and what the guest answers to them. */
let guestCommands: string[] = [];
let answer: (command: string) => { code: number; output?: string } | 'interactive' = () => ({ code: 0 });
let guestTerminals: any[] = [];

const server = new Server({ hostKeys: [hostKey.private] }, (client) => {
  liveConnections += 1;
  let closed = false;
  client.on('close', () => { closed = true; liveConnections -= 1; });
  client.on('error', () => { /* the proxy hangs up mid-handshake on purpose */ });
  // Accepting on a connection the proxy already dropped arms ssh2's 60s keepalive timer.
  client.on('authentication', (ctx) => setTimeout(() => { if (!closed) ctx.accept(); }, authDelayMs));
  client.on('ready', () => {
    client.on('session', (accept) => {
      const session = accept();
      session.on('pty', (accept, _reject, { cols, rows }) => { guestSizes.push(`pty ${cols}x${rows}`); accept?.(); });
      session.on('window-change', (accept, _reject, { cols, rows }) => { guestSizes.push(`resize ${cols}x${rows}`); accept?.(); });
      session.on('shell', (accept, reject) => {
        if (refuseShell) { reject(); return; }
        setTimeout(() => { if (!closed) guestTerminals.push(accept()); }, shellDelayMs);
      });
      session.on('exec', (accept, _reject, { command }) => {
        guestCommands.push(command);
        const reply = answer(command);
        const stream = accept();
        if (reply === 'interactive') { guestTerminals.push(stream); return; }
        if (reply.output) stream.write(reply.output);
        stream.exit(reply.code);
        stream.end();
      });
    });
  });
});

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const { port } = server.address() as { port: number };
test.after(() => server.close());

/** Minimal stand-in for the `ws` socket the console proxy writes to. */
function fakeClient() {
  const ws = new EventEmitter() as EventEmitter & { readyState: number; sent: Array<Record<string, unknown>>; send: (m: string) => void; close: () => void };
  ws.readyState = 1;
  ws.sent = [];
  ws.send = (m) => { ws.sent.push(JSON.parse(m)); };
  ws.close = () => {
    if (ws.readyState !== 1) return;
    ws.readyState = 3;
    ws.emit('close');
  };
  return ws;
}

const session = () => ({
  host: '127.0.0.1', port, username: 'tester', privateKey: clientKey.private, passphrase: '', hostFingerprint,
  requestId: 'req', node: 'host1~pve1', vmid: 101,
});

async function waitForConnectionsToClose() {
  for (let attempt = 0; attempt < 100 && liveConnections > 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(liveConnections, 0, 'SSH connection was left open');
}

test('a client that leaves during the SSH handshake does not leak the connection', async () => {
  authDelayMs = 150;
  const ws = fakeClient();
  const done = proxySshShell(ws, session());
  setTimeout(() => ws.close(), 50);
  await done;
  authDelayMs = 0;
  assert.ok(!ws.sent.some((m) => m.status === 'connected'));
  await waitForConnectionsToClose();
});

test('a client that leaves mid-handshake aborts it instead of waiting for ready', async () => {
  authDelayMs = 5000;
  const ws = fakeClient();
  const started = Date.now();
  const done = proxySshShell(ws, session());
  setTimeout(() => ws.close(), 50);
  await done;
  await waitForConnectionsToClose();
  authDelayMs = 0;
  assert.ok(Date.now() - started < 2000, 'the pending handshake was not aborted');
  assert.equal(ws.sent.length, 0);
});

test('a refused shell ends the SSH connection and reports an error', async () => {
  refuseShell = true;
  const ws = fakeClient();
  await proxySshShell(ws, session());
  await waitForConnectionsToClose();
  refuseShell = false;
  assert.equal(ws.readyState, 3);
  assert.ok(ws.sent.some((m) => m.type === 'error' && typeof m.code === 'string'));
});

test('closing the console ends an established shell', async () => {
  const ws = fakeClient();
  await proxySshShell(ws, session());
  for (let attempt = 0; attempt < 100 && !ws.sent.some((m) => m.status === 'connected'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await new Promise((resolve) => setTimeout(resolve, 50)); // let the shell open
  ws.close();
  await waitForConnectionsToClose();
});

async function waitForGuestSizes(count: number) {
  for (let attempt = 0; attempt < 100 && guestSizes.length < count; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('a terminal size sent before the shell exists is the size the shell opens at', async (t) => {
  // The browser sends its size once, when the socket opens. Losing it left
  // full-screen programs (vim, nano) drawing in an 80x24 corner of the console.
  guestSizes = [];
  const ws = fakeClient();
  t.after(() => ws.close());
  const done = proxySshShell(ws, session());
  ws.emit('message', JSON.stringify({ type: 'resize', cols: 182, rows: 36 }));
  await done;
  await waitForGuestSizes(1);
  assert.deepEqual(guestSizes, ['pty 182x36']);
  ws.close();
  await waitForConnectionsToClose();
});

test('a terminal resized while the shell is opening, and after, reaches the guest', async (t) => {
  guestSizes = [];
  shellDelayMs = 100;
  const ws = fakeClient();
  t.after(() => { shellDelayMs = 0; ws.close(); });
  await proxySshShell(ws, session()); // resolves once the shell is requested
  ws.emit('message', JSON.stringify({ type: 'resize', cols: 182, rows: 36 }));
  await waitForGuestSizes(2);
  assert.deepEqual(guestSizes, ['pty 80x24', 'resize 182x36']);
  ws.emit('message', JSON.stringify({ type: 'resize', cols: 120, rows: 40 }));
  await waitForGuestSizes(3);
  assert.deepEqual(guestSizes.slice(2), ['resize 120x40']);
  ws.close();
  await waitForConnectionsToClose();
});

async function until(check: () => unknown, what: string) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`timed out waiting for ${what}`);
}
const text = (value: string) => Buffer.from(value).toString('base64');

async function openConsole(t) {
  guestSizes = []; guestCommands = []; guestTerminals = [];
  const ws = fakeClient();
  t.after(() => { answer = () => ({ code: 0 }); ws.close(); });
  await proxySshShell(ws, session());
  await until(() => ws.sent.some((m) => m.type === 'opened' && m.ch === 'main'), 'the shell');
  const say = (msg: unknown) => ws.emit('message', JSON.stringify(msg));
  const got = (type: string, ch: string) => ws.sent.filter((m) => m.type === type && m.ch === ch);
  return { ws, say, got };
}

test('a second terminal shares the connection and is kept apart from the first', async (t) => {
  const { say, got, ws } = await openConsole(t);
  say({ type: 'open', ch: 't1', kind: 'shell', cols: 100, rows: 30 });
  await until(() => got('opened', 't1').length, 'the second terminal');
  assert.equal(guestSizes.at(-1), 'pty 100x30');
  assert.equal(liveConnections, 1);

  const heard: string[] = [];
  guestTerminals[0].on('data', (d) => heard.push(`main:${d}`));
  guestTerminals[1].on('data', (d) => heard.push(`t1:${d}`));
  say({ type: 'data', data: text('a') });
  say({ type: 'data', ch: 't1', data: text('b') });
  await until(() => heard.length === 2, 'input');
  assert.deepEqual(heard.sort(), ['main:a', 't1:b']);
  guestTerminals[1].write('hello');
  await until(() => got('data', 't1').length, 'output');
  assert.equal(got('data', 'main').length, 0);

  // Closing one leaves the console open; closing the last one ends it.
  say({ type: 'close', ch: 't1' });
  await until(() => got('closed', 't1').length, 'the second terminal to close');
  assert.equal(ws.readyState, 1);
  say({ type: 'close', ch: 'main' });
  await until(() => ws.readyState !== 1, 'the console to end');
  assert.ok(ws.sent.some((m) => m.status === 'disconnected'));
  await waitForConnectionsToClose();
});

test('the console survives its first shell while another terminal is open', async (t) => {
  const { say, got, ws } = await openConsole(t);
  say({ type: 'open', ch: 't1', kind: 'shell' });
  await until(() => got('opened', 't1').length, 'the second terminal');
  guestTerminals[0].exit(0); guestTerminals[0].end();
  await until(() => got('closed', 'main').length, 'the shell to exit');
  assert.equal(ws.readyState, 1);
});

test('the number of terminals is limited, and bad channel ids are ignored', async (t) => {
  const { say, got, ws } = await openConsole(t);
  for (let i = 1; i <= 8; i += 1) say({ type: 'open', ch: `t${i}`, kind: 'shell' });
  await until(() => got('opened', 't7').length && got('closed', 't8').length, 'the terminals');
  assert.match(String(got('closed', 't8')[0].error), /At most 8/);
  const before = ws.sent.length;
  for (const ch of ['../x', 'a b', '', 5, null, {}]) say({ type: 'open', ch, kind: 'shell' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(ws.sent.length, before);
});

test('tmux sessions are listed, created, ended and attached beside the shell', async (t) => {
  let sessions = '$0|1|0|1798583000|0|bash|work\n';
  answer = (command) => {
    if (command.includes('attach-session')) return 'interactive';
    if (command.includes('new-session')) { sessions += '$1|1|0|1798583100|0|bash|fresh\n'; return { code: 0, output: '$1\n' }; }
    if (command.includes('kill-session')) { sessions = '$1|1|0|1798583100|0|bash|fresh\n'; return { code: 0 }; }
    return { code: 0, output: sessions };
  };
  const { say, got, ws } = await openConsole(t);
  const ask = async (msg: Record<string, unknown>) => {
    say({ type: 'tmux', ...msg });
    await until(() => ws.sent.some((m) => m.type === 'tmux' && m.id === msg.id), `tmux ${msg.action}`);
    return ws.sent.find((m) => m.type === 'tmux' && m.id === msg.id) as any;
  };
  const names = (reply: any) => reply.sessions.map((s: any) => s.name);

  assert.deepEqual(names(await ask({ id: 1, action: 'list' })), ['work']);
  const created = await ask({ id: 2, action: 'create', name: 'fresh' });
  assert.equal(created.created, '$1');
  assert.deepEqual(names(created), ['fresh', 'work']);
  assert.deepEqual(names(await ask({ id: 3, action: 'kill', session: '$0' })), ['fresh']);

  say({ type: 'open', ch: 'x1', kind: 'tmux', session: '$1', cols: 120, rows: 40 });
  await until(() => got('opened', 'x1').length, 'the session');
  assert.match(guestCommands.at(-1)!, /mouse on.*attach-session/);
  assert.equal(guestSizes.at(-1), 'pty 120x40');
  // Detaching ends the client on the guest, which closes only that terminal.
  guestTerminals.at(-1).exit(0); guestTerminals.at(-1).end();
  await until(() => got('closed', 'x1').length, 'the session to detach');
  assert.equal(ws.readyState, 1);
});

test('the panes, the history and the folder of a tmux session can be read', async (t) => {
  const euro = Buffer.from('x€');
  answer = (command) => (command.includes('list-panes') ? { code: 0, output: 'on|top\n0|0|79|19\n0|21|79|39\n' }
    : command.includes('pane_current_path') ? { code: 0, output: '/srv/My site\n' }
    : command.includes('$2') ? { code: 1 } : { code: 0, output: `0\none  \n${euro.toString()}\n\n\n` });
  const { say, ws } = await openConsole(t);
  const ask = async (msg: Record<string, unknown>) => {
    say({ type: 'tmux', ...msg });
    await until(() => ws.sent.some((m) => m.type === 'tmux' && m.id === msg.id), 'an answer');
    return ws.sent.find((m) => m.type === 'tmux' && m.id === msg.id) as any;
  };
  assert.deepEqual((await ask({ id: 1, action: 'layout', session: '$1' })).panes, [{ left: 0, top: 1, right: 79, bottom: 20 }, { left: 0, top: 22, right: 79, bottom: 40 }]);
  assert.deepEqual(await ask({ id: 2, action: 'capture', session: '$1' }), { type: 'tmux', id: 2, fullScreen: false, text: 'one\nx€' });
  assert.match((await ask({ id: 3, action: 'capture', session: '$2' })).error, /may have ended/);
  assert.match((await ask({ id: 4, action: 'capture', session: '$1; reboot' })).error, /Unknown/);
  assert.equal((await ask({ id: 5, action: 'folder', session: '$1' })).folder, '/srv/My site');
  assert.match((await ask({ id: 6, action: 'folder', session: '$1; reboot' })).error, /Unknown/);
});

test('the console can ask whether tmux is scrolled back, and leave that', async (t) => {
  let mode = '1|copy-mode\n';
  answer = (command) => {
    if (command.includes('$2')) return { code: 1 };
    if (command.includes('cancel')) { mode = '0|\n'; return { code: 0 }; }
    return { code: 0, output: mode };
  };
  const { say, ws } = await openConsole(t);
  const ask = async (msg: Record<string, unknown>) => {
    say({ type: 'tmux', ...msg });
    await until(() => ws.sent.some((m) => m.type === 'tmux' && m.id === msg.id), 'an answer');
    return ws.sent.find((m) => m.type === 'tmux' && m.id === msg.id) as any;
  };
  assert.equal((await ask({ id: 1, action: 'scrolled', session: '$1' })).scrolled, true);
  assert.equal((await ask({ id: 2, action: 'leave-scroll', session: '$1' })).scrolled, false);
  assert.equal((await ask({ id: 3, action: 'scrolled', session: '$1' })).scrolled, false);
  for (const [i, action] of ['scrolled', 'leave-scroll'].entries()) {
    assert.match((await ask({ id: 10 + i, action, session: '$2' })).error, /may have ended/);
    assert.match((await ask({ id: 20 + i, action, session: '$1; reboot' })).error, /Unknown/);
  }
});

test('a guest without tmux, one without sessions, and malformed requests are told apart', async (t) => {
  const { say, ws, got } = await openConsole(t);
  let id = 0;
  const ask = async (msg: Record<string, unknown>) => {
    id += 1; const mine = id;
    say({ type: 'tmux', id: mine, ...msg });
    await until(() => ws.sent.some((m) => m.type === 'tmux' && m.id === mine), 'an answer');
    return ws.sent.find((m) => m.type === 'tmux' && m.id === mine) as any;
  };
  answer = () => ({ code: 127 });
  assert.deepEqual(await ask({ action: 'list' }), { type: 'tmux', id: 1, installed: false, sessions: [] });
  answer = () => ({ code: 1 });
  assert.deepEqual(await ask({ action: 'list' }), { type: 'tmux', id: 2, installed: true, sessions: [] });

  guestCommands = [];
  assert.match((await ask({ action: 'create', name: 'a; reboot' })).error, /letters/);
  assert.match((await ask({ action: 'kill', session: '$1; reboot' })).error, /Unknown/);
  assert.match((await ask({ action: 'reboot' })).error, /Unknown/);
  say({ type: 'open', ch: 'x1', kind: 'tmux', session: '$1 $(reboot)' });
  await until(() => got('closed', 'x1').length, 'the refusal');
  assert.deepEqual(guestCommands, []);
});

test('a host key mismatch is reported without connecting', async () => {
  const ws = fakeClient();
  await proxySshShell(ws, { ...session(), hostFingerprint: `SHA256:${'A'.repeat(43)}` });
  assert.equal(ws.readyState, 3);
  assert.ok(ws.sent.some((m) => m.type === 'error'));
  await waitForConnectionsToClose();
});

test('a shell that cannot open because the transport dropped is reported, not thrown', async () => {
  // ssh2 throws synchronously ("Not connected") when the server hangs up right
  // after ready; force that branch deterministically.
  const originalShell = ssh2.Client.prototype.shell;
  ssh2.Client.prototype.shell = function () { throw new Error('Not connected'); };
  try {
    const ws = fakeClient();
    await proxySshShell(ws, session()); // must resolve, not reject
    assert.equal(ws.readyState, 3);
    assert.ok(ws.sent.some((m) => m.type === 'error' && typeof m.code === 'string'));
    await waitForConnectionsToClose();
  } finally {
    ssh2.Client.prototype.shell = originalShell;
  }
});

test('a target that hangs up cleanly during the handshake rejects instead of hanging', async () => {
  // Completes the key exchange, then hangs up during auth: ssh2 emits only
  // end/close here, never error.
  const silent = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on('error', () => { /* hanging up is the point */ });
    client.on('authentication', () => client.end());
  });
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', () => resolve()));
  try {
    const { port: silentPort } = silent.address() as { port: number };
    const started = Date.now();
    await assert.rejects(() => createSshConnection({ ...session(), port: silentPort }), /closed during handshake/);
    assert.ok(Date.now() - started < 5000, 'settled before the ready timeout');
  } finally {
    silent.close();
  }
});

test('a transport error after ready reaches the browser as an error frame', async () => {
  const clients = [];
  const originalConnect = ssh2.Client.prototype.connect;
  ssh2.Client.prototype.connect = function (...args) { clients.push(this); return originalConnect.apply(this, args); };
  try {
    const ws = fakeClient();
    await proxySshShell(ws, session());
    assert.ok(ws.sent.some((m) => m.status === 'connected'));
    const [client] = clients;
    client.emit('error', Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }));
    assert.equal(ws.readyState, 3);
    assert.ok(ws.sent.some((m) => m.type === 'error' && typeof m.code === 'string'));
    client.end();
    await waitForConnectionsToClose();
  } finally {
    ssh2.Client.prototype.connect = originalConnect;
  }
});

test('a mistyped passphrase fails after one key parse, before the SSH client connects', async (t) => {
  const pair = fixtureKeyPair('ed25519', { passphrase: 'key-pass', cipher: 'aes256-cbc', rounds: 4 });
  const parse = t.mock.method(utils, 'parseKey');
  const connect = t.mock.method(ssh2.Client.prototype, 'connect');
  await assert.rejects(createSshConnection({ ...session(), privateKey: pair.private, passphrase: 'mistyped' }), /authentication failed/);
  assert.equal(parse.mock.callCount(), 1);
  assert.equal(connect.mock.callCount(), 0);
});

// The server above accepts any method, including `none`, so it cannot show that
// the key was actually used. This one only accepts a verified signature.
async function strictServer(t, publicKey: string) {
  const allowed = utils.parseKey(publicKey) as ssh2.ParsedKey;
  const strict = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      if (ctx.method !== 'publickey' || !ctx.key.data.equals(allowed.getPublicSSH())) return ctx.reject(['publickey']);
      if (ctx.signature && allowed.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(['publickey']);
      return ctx.accept();
    });
  });
  await new Promise<void>((resolve) => strict.listen(0, '127.0.0.1', resolve));
  t.after(() => { strict.close(); });
  return (strict.address() as { port: number }).port;
}

for (const [type, options] of [['ed25519', {}], ['rsa', { bits: 2048 }]] as const) {
  test(`a passphrase-protected ${type} key authenticates, on the first use and from the parsed cache`, async (t) => {
    const pair = fixtureKeyPair(type, { ...options, passphrase: 'key-pass', cipher: 'aes256-cbc', rounds: 16 });
    const port = await strictServer(t, pair.public);
    for (let attempt = 0; attempt < 2; attempt++) {
      const conn = await createSshConnection({
        host: '127.0.0.1', port, username: 'operator', privateKey: pair.private, passphrase: 'key-pass', hostFingerprint,
      }) as ssh2.Client;
      conn.end();
    }
  });
}

// A browser that vanished: no goodbye, so the socket ends with code 1006.
const login = { ...session(), userId: 7, sessionId: 'sid-7', op: 'vm.ssh.connect', username: 'tester' };
const vanish = (ws) => { ws.readyState = 3; ws.emit('close', 1006); };
const heardFrom = (ws, ch = 'main') => ws.sent.filter((m) => m.type === 'data' && m.ch === ch).map((m) => Buffer.from(String(m.data), 'base64').toString()).join('');

async function openHeld(t, who = login) {
  guestSizes = []; guestCommands = []; guestTerminals = [];
  const ws = fakeClient();
  await proxySshShell(ws, who);
  await until(() => ws.sent.some((m) => m.type === 'opened' && m.ch === 'main'), 'the shell');
  const resume = ws.sent.find((m) => m.status === 'connected')!.resume;
  const back = async (as = who) => {
    const next = fakeClient();
    t.after(() => next.close());
    await proxySshShell(next, { ...as, resume });
    return next;
  };
  t.after(() => { ws.close(); endHeldConsoles(); });
  return { ws, resume, back };
}

test('a console whose browser vanished is picked up again, with the output it missed', async (t) => {
  const { ws, back } = await openHeld(t);
  ws.emit('message', JSON.stringify({ type: 'open', ch: 't1', kind: 'shell' }));
  await until(() => ws.sent.some((m) => m.type === 'opened' && m.ch === 't1'), 'the second terminal');
  guestTerminals[0].write('one ');
  await until(() => heardFrom(ws) === 'one ', 'the first output');
  // Sent, but the phone never got it.
  guestTerminals[0].write('two ');
  await until(() => heardFrom(ws) === 'one two ', 'the output that gets lost');
  vanish(ws);
  guestTerminals[0].write('three');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(liveConnections, 1);

  const next = await back();
  assert.deepEqual(next.sent[0], { type: 'status', status: 'connected', resume: ws.sent[0].resume, resumed: ['main', 't1'] });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(heardFrom(next), '', 'nothing before the browser said what it has');
  next.emit('message', JSON.stringify({ type: 'resume', received: { main: 4, t1: 0 } }));
  await until(() => heardFrom(next) === 'two three', 'the missing output');

  const typed: string[] = [];
  guestTerminals[0].on('data', (d) => typed.push(String(d)));
  next.emit('message', JSON.stringify({ type: 'data', data: text('ls') }));
  await until(() => typed.join('') === 'ls', 'input over the new socket');
  assert.equal(liveConnections, 1);
  next.close(); // on purpose
  await waitForConnectionsToClose();
});

test('after more lost output than is kept, the browser is told where it is', async (t) => {
  const { ws, back } = await openHeld(t);
  const sent = 400 * 1024;
  guestTerminals[0].write('x'.repeat(sent));
  await until(() => heardFrom(ws).length === sent, 'the output');
  vanish(ws); // and the phone received none of it
  const next = await back();
  next.emit('message', JSON.stringify({ type: 'resume', received: { main: 0 } }));
  await until(() => heardFrom(next).length, 'what is left of it');
  const [replay] = next.sent.filter((m) => m.type === 'data');
  assert.ok(heardFrom(next).length < sent);
  assert.equal(replay.total, sent);

  // With that position nothing is repeated the next time.
  vanish(next);
  const again = await back();
  again.emit('message', JSON.stringify({ type: 'resume', received: { main: replay.total } }));
  guestTerminals[0].write('new');
  await until(() => heardFrom(again).includes('new'), 'new output');
  assert.equal(heardFrom(again), 'new');
});

test('an answer from tmux never reaches a socket that did not ask', async (t) => {
  const { ws, back } = await openHeld(t);
  answer = () => 'interactive'; // it hangs
  t.after(() => { answer = () => ({ code: 0 }); });
  ws.emit('message', JSON.stringify({ type: 'tmux', id: 1, action: 'list' }));
  await until(() => guestTerminals.length === 2, 'the command');
  vanish(ws);
  const next = await back();
  next.emit('message', JSON.stringify({ type: 'resume', received: {} }));
  answer = () => ({ code: 127 });
  next.emit('message', JSON.stringify({ type: 'tmux', id: 1, action: 'list' }));
  const answers = () => next.sent.filter((m) => m.type === 'tmux');
  await until(() => answers().length, 'the answer');
  assert.deepEqual(answers(), [{ type: 'tmux', id: 1, installed: false, sessions: [] }]);
  guestTerminals[1].exit(0); guestTerminals[1].end(); // the old one, at last
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(answers().length, 1);
});

test('a browser that comes back before its old socket is missed takes the console over', async (t) => {
  const { ws, back } = await openHeld(t);
  let dropped = false;
  (ws as any).terminate = () => { dropped = true; vanish(ws); };
  const next = await back();
  assert.equal(dropped, true);
  assert.equal(next.readyState, 1);
  next.emit('message', JSON.stringify({ type: 'resume', received: { main: 0 } }));
  guestTerminals[0].write('hello');
  await until(() => heardFrom(next) === 'hello', 'output');
  assert.equal(heardFrom(ws), '');
});

test('only the same login to the same server can pick up a console', async (t) => {
  const { ws, resume, back } = await openHeld(t);
  vanish(ws);
  for (const other of [{ userId: 8 }, { sessionId: 'sid-8' }, { username: 'root' }, { host: '127.0.0.2' }, { vmid: 102 }, { op: 'vm.ssh.workspace' }]) {
    assert.equal(canResume(resume, { ...login, ...other }), false, JSON.stringify(other));
    const refused = await back({ ...login, ...other });
    assert.match(String(refused.sent[0].error), /have ended/);
    assert.equal(refused.readyState, 3);
  }
  assert.equal(canResume('made-up', login), false);
  assert.equal(canResume({ toString: () => resume }, login), false);
  assert.equal(canResume(resume, login), true);
  assert.equal(liveConnections, 1);
});

test('losing access ends a held console, and a revoked one is never held', async (t) => {
  const first = await openHeld(t);
  vanish(first.ws);
  assert.equal(closeSessionConsoles('someone-else'), 0);
  assert.equal(await revalidateConsoles(async () => true), 0);
  assert.equal(await revalidateConsoles(async (userId, { vmid }) => !(userId === 7 && vmid === 101)), 1);
  await waitForConnectionsToClose();
  assert.equal(canResume(first.resume, login), false);

  const second = await openHeld(t);
  vanish(second.ws);
  assert.equal(closeSessionConsoles('sid-7'), 1);
  await waitForConnectionsToClose();

  const third = await openHeld(t);
  (third.ws as any).terminate = () => vanish(third.ws);
  third.ws.close = () => { /* the close frame, which the peer never answers */ };
  await trackConsoleSocket(third.ws as any, 'sid-7', 7, { hasLiveSession: async () => true });
  assert.equal(closeSessionConsoles('sid-7'), 1);
  await waitForConnectionsToClose();
  assert.equal(canResume(third.resume, login), false);
});

test('a held console ends after a while, and when a user leaves too many behind', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ended: string[] = [];
  const hold = (name: string, userId = 7) => {
    const entry = registerConsole({ ...login, userId }, { attach() {}, end() { ended.push(name); entry.forget(); } });
    entry.hold();
    return entry;
  };
  hold('other', 8);
  for (let i = 0; i < MAX_HELD_PER_USER; i += 1) hold(`c${i}`);
  assert.deepEqual(ended, []);
  const last = hold('last');
  assert.deepEqual(ended, ['c0']);
  assert.equal(canResume(last.id, login), true);
  t.mock.timers.tick(HOLD_MS - 1);
  assert.deepEqual(ended, ['c0']);
  t.mock.timers.tick(1);
  assert.equal(ended.length, MAX_HELD_PER_USER + 2);
  assert.equal(canResume(last.id, login), false);
});

test('the kept output is bounded and answers nonsense with nothing', () => {
  const history = new OutputHistory();
  history.push(Buffer.from('abc')); history.push(Buffer.from('def'));
  assert.equal(history.since(0).toString(), 'abcdef');
  assert.equal(history.since(4).toString(), 'ef');
  for (const bad of [6, 7, -1, 1.5, NaN, '0', null, undefined, {}]) assert.equal(history.since(bad).length, 0);
  for (let i = 0; i < 100; i += 1) history.push(Buffer.alloc(10_000, i));
  const kept = history.since(0);
  assert.ok(kept.length >= 256 * 1024 && kept.length < 280 * 1024, String(kept.length));
  assert.equal(kept.at(-1), 99);
});

test('a ping is answered, so a browser can tell a dead connection', async (t) => {
  const { ws, say } = await openConsole(t);
  say({ type: 'ping' });
  assert.deepEqual(ws.sent.at(-1), { type: 'pong' });
});
