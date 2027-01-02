import assert from 'node:assert/strict';
import test from 'node:test';
import { archiveFromLog, parsePlan, retention, type Made } from './backupPlan.ts';

test('a schedule is checked before it is saved', () => {
  const good = { time: '03:00', days: 127, timezone: 'Europe/Copenhagen', storage: 'nas', keep: 3 };
  assert.deepEqual(parsePlan({ ...good, userId: 9 }), good);
  assert.equal((parsePlan({ ...good, keep: undefined }) as any).keep, 7);
  for (const [change, message] of [
    [{ time: '24:00' }, /HH:MM/], [{ days: 0 }, /day/], [{ timezone: 'Mars' }, /timezone/], [{ storage: '' }, /storage/],
    [{ storage: ['nas'] }, /storage/], [{ keep: 0 }, /between 1 and 14/], [{ keep: 15 }, /between 1 and 14/], [{ keep: '3' }, /between 1 and 14/],
  ] as const) assert.match((parsePlan({ ...good, ...change }) as any).error, message);
  assert.match((parsePlan(null) as any).error, /HH:MM/);
});

test('the log of a task names the archive it wrote', () => {
  const log = (t: string) => [{ n: 1, t: 'INFO: starting new backup job: vzdump 102 --storage nas' }, { n: 2, t }, { n: 3, t: 'INFO: archive file size: 1.2GB' }];
  assert.equal(archiveFromLog(log("INFO: creating vzdump archive '/mnt/pve/nas/dump/vzdump-qemu-102-2027_01_03-03_00_04.vma.zst'"), 'nas'), 'nas:backup/vzdump-qemu-102-2027_01_03-03_00_04.vma.zst');
  assert.equal(archiveFromLog(log("INFO: creating archive '/mnt/pve/nas/dump/vzdump-lxc-102-2027_01_03-03_00_04.tar.zst'"), 'nas'), 'nas:backup/vzdump-lxc-102-2027_01_03-03_00_04.tar.zst');
  assert.equal(archiveFromLog(log("INFO: creating Proxmox Backup Server archive 'vm/102/2027-01-03T02:00:04Z'"), 'pbs'), 'pbs:backup/vm/102/2027-01-03T02:00:04Z');
  assert.equal(archiveFromLog(log('INFO: something else'), 'nas'), null);
  assert.equal(archiveFromLog([], 'nas'), null);
});

const entry = (at: number, extra = {}): Made => ({ hostId: 1, storage: 'nas', volid: `nas:backup/vzdump-qemu-102-${at}.vma.zst`, at, ...extra });
const listed = (...entries: Made[]) => entries.map(({ volid, at }) => ({ volid, ctime: at }));
const ask = (options: Partial<Parameters<typeof retention>[0]>) => {
  const { made, remove } = retention({ made: [], listed: [], newest: entry(9), keep: 2, hostId: 1, complete: true, ...options });
  return [made.map(({ at }) => at).sort(), remove.map(({ at }) => at)];
};

test('the newest ones stay, and only what the schedule made is ever named', () => {
  const made = [entry(8), entry(7), entry(6)];
  const byHand = { volid: 'nas:backup/vzdump-qemu-102-1.vma.zst', ctime: 1 };
  assert.deepEqual(ask({ made, listed: [...listed(entry(9), ...made), byHand] }), [[6, 7, 8, 9], [7, 6]]);
  assert.deepEqual(ask({ made, listed: listed(entry(9), ...made), keep: 7 }), [[6, 7, 8, 9], []]);
});

test('nothing goes before the new one is in the list', () => {
  const made = [entry(8), entry(7), entry(6)];
  assert.deepEqual(ask({ made, listed: listed(...made) }), [[6, 7, 8, 9], []]);
  assert.deepEqual(ask({ made, listed: [], complete: false }), [[6, 7, 8, 9], []]);
});

test('archives somebody deleted are forgotten and do not cost a newer one', () => {
  const made = [entry(8), entry(7), entry(6)];
  assert.deepEqual(ask({ made, listed: listed(entry(9), entry(6)) }), [[6, 9], []]);
  // A storage that did not answer may still have them.
  assert.deepEqual(ask({ made, listed: listed(entry(9), entry(6)), complete: false }), [[6, 7, 8, 9], []]);
});

test('protected archives and those on another host are left alone', () => {
  const made = [entry(8), entry(7), entry(6, { hostId: 2 })];
  assert.deepEqual(ask({ made, listed: [...listed(entry(9), entry(8), entry(6)), { volid: entry(7).volid, ctime: 7, protected: 1 }] }), [[6, 7, 8, 9], []]);
});
