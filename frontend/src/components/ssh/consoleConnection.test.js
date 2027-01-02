import test from 'node:test';
import assert from 'node:assert/strict';
import { openConsoleConnection } from './consoleConnection.js';

globalThis.window = { location: { protocol: 'https:', host: 'lab.example.com' } };
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  sent = [];
  constructor() { FakeSocket.last = this; }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close(code) { this.closedWith = code ?? 'normal'; this.readyState = 3; }
  receive(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
}
globalThis.WebSocket = FakeSocket;
const b64 = (text) => Buffer.from(text).toString('base64');

function open(from) {
  const statuses = [];
  const connection = openConsoleConnection('token', { from, onStatus: (status) => statuses.push(status), onClosed: () => {} });
  return { connection, statuses, socket: FakeSocket.last };
}

test('a broken connection hands over what the next one needs to go on', () => {
  const first = open();
  const heard = [];
  first.connection.listen('main', (bytes) => heard.push(Buffer.from(bytes).toString()));
  first.socket.receive({ type: 'status', status: 'connected', resume: 'id-1' });
  first.socket.receive({ type: 'data', ch: 'main', data: b64('héllo') });
  first.socket.receive({ type: 'data', ch: 't1', data: b64('abc') });
  first.socket.onclose({});
  assert.deepEqual(first.statuses, ['Connected', 'Connection lost']);
  assert.deepEqual(first.connection.handover, { id: 'id-1', opened: [], received: { main: 6, t1: 3 } });

  const next = open(first.connection.handover);
  const told = {};
  next.connection.onConnected('main', (same) => { told.main = same; });
  next.connection.onConnected('t1', (same) => { told.t1 = same; });
  next.connection.input('main', 'ls'); // typed while it was still connecting
  next.socket.receive({ type: 'status', status: 'connected', resume: 'id-1', resumed: ['main'] });
  assert.deepEqual(told, { main: true, t1: false });
  assert.deepEqual(next.socket.sent, [{ type: 'resume', received: { main: 6 } }, { type: 'data', ch: 'main', data: b64('ls') }]);
  // Broken off again before a hidden terminal was looked at: its count stays.
  next.socket.receive({ type: 'data', ch: 'main', data: b64('12') });
  next.socket.onclose({});
  assert.deepEqual(next.connection.handover.received, { main: 8, t1: 3 });
  assert.deepEqual(next.connection.handover.opened, ['main']);
});

test('a replay with a gap in it sets the position instead of counting on', () => {
  const { connection, socket } = open({ id: 'id-4', opened: ['main'], received: { main: 10 } });
  socket.receive({ type: 'status', status: 'connected', resume: 'id-4', resumed: ['main'] });
  socket.receive({ type: 'data', ch: 'main', data: b64('tail'), total: 500_000 });
  socket.receive({ type: 'data', ch: 'main', data: b64('new') });
  assert.deepEqual(connection.handover.received, { main: 500_003 });
});

test('without shells to come back to, a closed connection is just closed', () => {
  const { statuses, socket, connection } = open();
  socket.receive({ type: 'status', status: 'connected' });
  socket.onclose({});
  assert.deepEqual(statuses, ['Connected', 'Disconnected']);
  assert.equal(connection.handover, null);

  // Somebody typed "exit": the portal says so, and that is no broken connection.
  const exited = open();
  exited.socket.receive({ type: 'status', status: 'connected', resume: 'id-2' });
  exited.socket.receive({ type: 'status', status: 'disconnected' });
  exited.socket.onclose({});
  assert.deepEqual(exited.statuses, ['Connected', 'Disconnected']);
});

test('a socket that only looks open is found out and given up without ending the shells', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { connection, statuses, socket } = open();
  socket.receive({ type: 'status', status: 'connected', resume: 'id-3' });
  connection.check();
  connection.check(); // one question at a time
  assert.equal(socket.sent.filter((m) => m.type === 'ping').length, 1);
  socket.receive({ type: 'pong' });
  t.mock.timers.tick(10_000);
  assert.deepEqual(statuses, ['Connected']);
  connection.check();
  t.mock.timers.tick(4000);
  assert.deepEqual(statuses, ['Connected', 'Connection lost']);
  assert.equal(socket.closedWith, 4000);
});

test('tmux requests wait for each other, and one that fails does not hold up the next', async () => {
  const { connection, socket } = open();
  const asked = () => socket.sent.filter((m) => m.type === 'tmux').map((m) => m.action);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const first = connection.tmux('scrolled', { session: '$1' });
  const second = connection.tmux('list');
  await settle();
  assert.deepEqual(asked(), ['scrolled']);
  socket.receive({ type: 'tmux', id: 1, error: 'tmux did not answer' });
  await assert.rejects(first, /did not answer/);
  await settle();
  assert.deepEqual(asked(), ['scrolled', 'list']);
  socket.receive({ type: 'tmux', id: 2, sessions: [] });
  assert.deepEqual((await second).sessions, []);
});
