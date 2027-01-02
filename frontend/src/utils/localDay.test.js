import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Europe/Copenhagen';
const { localDayStart } = await import('./localDay.js');

test('a day starts and ends at local midnight, also when the clocks change', () => {
  assert.equal(localDayStart('2027-01-02'), '2027-01-01T23:00:00.000Z');
  assert.equal(localDayStart('2026-12-31', 1), '2026-12-31T23:00:00.000Z');
  // 28 March 2027 is 23 hours long there.
  assert.equal(localDayStart('2027-03-28'), '2027-03-27T23:00:00.000Z');
  assert.equal(localDayStart('2027-03-28', 1), '2027-03-28T22:00:00.000Z');
});
