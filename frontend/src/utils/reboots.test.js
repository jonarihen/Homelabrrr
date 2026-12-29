import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultRebootTime, describeReboot } from './reboots.js';

test('a repeating reboot shows its rule, the next time and how the last one went', () => {
  const at = new Date(2026, 11, 31, 3, 0).toISOString();
  const last = new Date(2026, 11, 30, 3, 0).toISOString();
  const { title, details, failed } = describeReboot({ repeats: true, days: 127, time: '03:00', timezone: 'Europe/Copenhagen', nextRunAt: at, lastRunAt: last, lastResult: 'failed', lastError: 'got timeout', force: true });
  assert.equal(title, 'Every day at 03:00');
  assert.match(details[0], /^Next: Thu,? 31 Dec,? 03:00 your time \(set in Europe\/Copenhagen\)$/);
  assert.match(details[1], /^Last: Wed,? 30 Dec,? 03:00, failed: got timeout$/);
  assert.equal(details[2], 'Resets the VM if it does not shut down');
  assert.equal(failed, true);
});

test('a one-off shows its time, and later its result', () => {
  const at = new Date(2026, 11, 31, 3, 0).toISOString();
  assert.match(describeReboot({ nextRunAt: at, lastResult: '' }).title, /^Once, Thu,? 31 Dec/);
  assert.deepEqual(describeReboot({ nextRunAt: at, lastResult: '' }).details, []);
  const done = describeReboot({ nextRunAt: null, lastRunAt: at, lastResult: 'ok', lastError: '', force: true });
  assert.match(done.title, /^Once, Thu,? 31 Dec/);
  assert.deepEqual(done.details, ['Rebooted']);
  assert.equal(done.failed, false);
});

test('the suggested time is the coming night, also over the end of a year', () => {
  assert.equal(defaultRebootTime(new Date(2026, 11, 31, 14, 20)), '2027-01-01T03:00');
});
