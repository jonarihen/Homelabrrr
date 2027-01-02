import assert from 'node:assert/strict';
import test from 'node:test';
import { describeBackupSchedule, scheduleForm } from './backupSchedule.js';

const schedule = { time: '03:00', days: 127, timezone: 'Europe/Copenhagen', storage: 'nas', keep: 7, nextRunAt: '2027-01-03T02:00:00Z', stopped: '', lastRunAt: null, lastResult: '', lastError: '' };

test('a schedule is one sentence with its next run and last result', () => {
  const { title, details } = describeBackupSchedule(schedule, 'Europe/Copenhagen');
  assert.equal(title, 'Every day at 03:00, keeps 7');
  assert.equal(details.length, 1);
  assert.match(details[0].text, /^Next: 3 Jan 2027, \d\d:\d\d, to nas$/);
  // Somewhere else the clock shows another time than the schedule.
  assert.match(describeBackupSchedule(schedule, 'Asia/Tokyo').details[0].text, / your time \(03:00 in Europe\/Copenhagen\), to nas$/);
  assert.equal(describeBackupSchedule({ ...schedule, days: 0b0101010, keep: 1 }).title, 'Mon, Wed, Fri at 03:00, keeps 1');

  const last = (extra) => describeBackupSchedule({ ...schedule, lastRunAt: '2027-01-02T02:00:00Z', ...extra }).details[1];
  assert.match(last({ lastResult: 'ok' }).text, /, worked$/);
  assert.equal(last({ lastResult: 'ok' }).bad, false);
  assert.match(last({ lastResult: 'failed', lastError: 'job errors' }).text, /, failed\. job errors$/);
  assert.equal(last({ lastResult: 'failed' }).bad, true);
  assert.equal(last({ lastResult: 'skipped' }).bad, false);
  assert.equal(last({ lastResult: 'ok', lastError: 'An older backup could not be deleted' }).bad, true);
});

test('a schedule that stopped says why', () => {
  const stopped = (why) => describeBackupSchedule({ ...schedule, nextRunAt: null, stopped: why }).details[0];
  assert.match(stopped('access').text, /can no longer use this VM\. Change it and save to go on\.$/);
  assert.match(stopped('storage').text, /closed the storage nas for users/);
  assert.equal(stopped('storage').bad, true);
});

test('the form starts with a storage that can be chosen', () => {
  assert.deepEqual(scheduleForm(schedule, [{ storage: 'pbs' }, { storage: 'nas' }]), { time: '03:00', days: 127, timezone: 'Europe/Copenhagen', keep: 7, storage: 'nas' });
  assert.equal(scheduleForm(schedule, [{ storage: 'pbs' }]).storage, 'pbs');
  assert.deepEqual(Object.values(scheduleForm(null, [])).slice(3), [7, '']);
});
