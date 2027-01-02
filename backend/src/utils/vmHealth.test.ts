import assert from 'node:assert/strict';
import test from 'node:test';
import { createdAt, fullDisk, newestGoodBackup, problemsOf, type Seen } from './vmHealth.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.UTC(2027, 0, 2, 12);
const fine: Seen = { disks: null, backup: null, lease: null, failedStart: null };
const kinds = (seen: Partial<Seen>) => problemsOf({ ...fine, ...seen }, now).map(({ kind, urgent }) => `${kind}${urgent ? '!' : ''}`);
const lease = (status: string, hours: number, reclaimable = false) => ({ status, expiresAt: new Date(now + hours * HOUR), reclaimable });

const GB = 2 ** 30;
const disk = (percent: number, size = 100, mountpoint = '/') => ({ mountpoint, usedBytes: percent / 100 * size * GB, totalBytes: size * GB });

test('a disk counts from 85 percent and is urgent from 95', () => {
  assert.deepEqual(kinds({ disks: [disk(84.9)] }), []);
  assert.deepEqual(kinds({ disks: [disk(85)] }), ['disk']);
  assert.deepEqual(kinds({ disks: [disk(94.9)] }), ['disk']);
  assert.deepEqual(kinds({ disks: [disk(95)] }), ['disk!']);
  assert.deepEqual(kinds({ disks: [{ mountpoint: '/mnt', usedBytes: null, totalBytes: null }] }), []);
});

test('a very large disk with plenty of room is not full, and does not hide a small one that is', () => {
  const media = (percent: number) => disk(percent, 14_000, '/mnt/media');
  assert.deepEqual([89, 94.9, 96, 99.5].map((percent) => kinds({ disks: [media(percent)] })), [[], [], ['disk'], ['disk!']]);
  assert.equal(fullDisk([media(94), disk(90)])?.where, '/');
  assert.equal(fullDisk([media(98), disk(95)])?.where, '/'); // the urgent one first
  assert.equal(fullDisk([disk(88), disk(91, 50, '/var')])?.where, '/var');
});

test('a backup counts when there is none or the last one is older than two weeks', () => {
  assert.deepEqual(kinds({ backup: { at: null } }), ['backup']);
  assert.deepEqual(kinds({ backup: { at: now - 15 * DAY } }), ['backup']);
  assert.deepEqual(kinds({ backup: { at: now - 13 * DAY } }), []);
  assert.deepEqual(kinds({ backup: null }), []); // not known, or no storage to put one on
});

test('a lease counts shortly before and after its end', () => {
  assert.deepEqual(kinds({ lease: lease('active', 200) }), []);
  assert.deepEqual(kinds({ lease: lease('expiring', 60) }), ['lease']);
  assert.deepEqual(kinds({ lease: lease('expiring', 20) }), ['lease!']);
  assert.deepEqual(kinds({ lease: lease('expired', -5) }), ['lease!']);
  assert.deepEqual(kinds({ lease: lease('expired', -400, true) }), ['lease']);
  assert.deepEqual(kinds({ lease: { status: 'unlimited', expiresAt: null, reclaimable: false } }), []);
});

test('a start that failed is not held against a VM whose lease has ended', () => {
  const failedStart = { after: 'off_hours' as const, at: now - HOUR };
  assert.deepEqual(kinds({ failedStart }), ['stopped!']);
  assert.deepEqual(kinds({ failedStart, lease: lease('expired', -1) }), ['lease!']);
});

test('the most urgent problem comes first', () => {
  assert.deepEqual(kinds({ backup: { at: null }, lease: lease('expiring', 60), disks: [disk(97)] }), ['disk!', 'lease', 'backup']);
  assert.deepEqual(kinds({ backup: { at: null }, lease: lease('expiring', 3), disks: [disk(88)] }), ['lease!', 'disk', 'backup']);
});

test('only archives that are complete and intact count as a backup', () => {
  const start = 1_800_000_000;
  const archive = (ctime: number, extra = {}) => ({ storage: 'nas', ctime, ...extra });
  const task = (status: string, started_epoch = start) => ({ status, storage: 'nas', upid: 'x', started_epoch });
  assert.equal(newestGoodBackup([], []), null);
  assert.equal(newestGoodBackup([archive(start), archive(start - 500)], []), start * 1000);
  // Still being written, or cut short.
  assert.equal(newestGoodBackup([archive(start + 2), archive(start - 500)], [task('running')]), (start - 500) * 1000);
  assert.equal(newestGoodBackup([archive(start + 2), archive(start - 500)], [task('failed')]), (start - 500) * 1000);
  // One that worked after the failed run.
  assert.equal(newestGoodBackup([archive(start + 7200)], [task('failed')]), (start + 7200) * 1000);
  assert.equal(newestGoodBackup([archive(start, { verification: { state: 'failed' } })], []), null);
  assert.equal(newestGoodBackup([archive(start, { verification: { state: 'ok' } })], []), start * 1000);
});

test('the creation date is read from the configuration', () => {
  assert.equal(createdAt({ meta: 'creation-qemu=9.0.2,ctime=1700000000' }), 1_700_000_000_000);
  assert.equal(createdAt({}), null);
  assert.equal(createdAt(null), null);
});
