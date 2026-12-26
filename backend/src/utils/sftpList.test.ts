import test from 'node:test';
import assert from 'node:assert/strict';
import ssh2 from 'ssh2';
import { MAX_LIST_ENTRIES, readDirectory } from './sftpList.ts';

const EOF = ssh2.utils.sftp.STATUS_CODE.EOF;
const handle = Buffer.from('h');

// A guest that answers READDIR but never answers CLOSE.
function fakeSftp(batches: (unknown[] | Error)[]) {
  let closed = 0;
  return {
    opendir: (_path: string, cb) => cb(null, handle),
    readdir: (_handle: Buffer, cb) => {
      const batch = batches.shift();
      if (!batch) return cb(Object.assign(new Error('end'), { code: EOF }));
      return batch instanceof Error ? cb(batch) : cb(null, batch);
    },
    close: () => { closed += 1; },
    get closed() { return closed; },
  };
}

test('a listing does not wait for the guest to acknowledge CLOSE', async () => {
  const sftp = fakeSftp([['a', 'b']]);
  assert.deepEqual(await readDirectory(sftp, '/'), { entries: ['a', 'b'], truncated: false });
  assert.equal(sftp.closed, 1);
});

test('a failed or oversized listing settles without CLOSE too', async () => {
  await assert.rejects(readDirectory(fakeSftp([new Error('boom')]), '/'), /boom/);
  const big = await readDirectory(fakeSftp([new Array(MAX_LIST_ENTRIES + 5).fill('x')]), '/');
  assert.equal(big.entries.length, MAX_LIST_ENTRIES);
  assert.equal(big.truncated, true);
});
