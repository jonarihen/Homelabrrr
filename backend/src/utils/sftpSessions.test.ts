import test from 'node:test';
import assert from 'node:assert/strict';
import { keepConnection, revokeUserSftpSessions, sftpSessions, takeConnection, type SftpSession } from './sftpSessions.ts';

const session = (token: string, userId = 1) => {
  sftpSessions.set(token, { userId, sessionId: 'sid' } as SftpSession);
  return sftpSessions.get(token)!;
};
const connection = () => {
  const made = { ended: 0, conn: { end: () => { made.ended += 1; } } as any, sftp: {} };
  return made;
};
test.afterEach(() => sftpSessions.clear());

test('a kept connection serves one operation, and ends after ten idle seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sess = session('a');
  const first = connection();
  keepConnection(sess, first);
  assert.equal(takeConnection(sess)?.conn, first.conn);
  assert.equal(takeConnection(sess), undefined);
  t.mock.timers.tick(20_000);
  assert.equal(first.ended, 0, 'an operation is using it');
  keepConnection(sess, first);
  const second = connection();
  keepConnection(sess, second);
  assert.deepEqual([first.ended, second.ended], [0, 1]);
  t.mock.timers.tick(10_000);
  assert.equal(first.ended, 1);
  assert.equal(takeConnection(sess), undefined);
});

test('a session that ends takes its connection with it, in use or not', () => {
  const idle = connection();
  const busy = connection();
  keepConnection(session('a'), idle);
  const working = session('b');
  const other = connection();
  keepConnection(session('c', 2), other);
  revokeUserSftpSessions(1);
  assert.equal(idle.ended, 1);
  keepConnection(working, busy); // its operation finishes after the session is gone
  assert.equal(busy.ended, 1);
  assert.equal(other.ended, 0);
});
