import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, dateTime, day, relative, toDate } from './dates.js';

const CPH = { timeZone: 'Europe/Copenhagen' };

test('dates are written one way, in the zone that is asked for', () => {
  assert.equal(dateTime('2027-01-02T12:15:00Z', CPH), '2 Jan 2027, 13:15');
  assert.equal(day('2027-01-02T23:30:00Z', CPH), '3 Jan 2027');
  assert.equal(clock('2027-07-02T22:05:00Z', CPH), '00:05');
  assert.equal(day(new Date('2027-01-02T12:00:00Z').getTime(), CPH), '2 Jan 2027');
});

test('nothing, and what is not a date, is empty', () => {
  for (const value of [null, undefined, '', 'soon']) { assert.equal(dateTime(value), ''); assert.equal(relative(value), ''); assert.equal(toDate(value), null); }
  assert.ok(toDate(0));
});

test('near dates are told from now, far ones by their day', () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  const at = (seconds) => relative(now + seconds * 1000, now);
  assert.equal(at(-20), 'just now');
  assert.equal(at(-60), '1 minute ago');
  assert.equal(at(-5 * 60), '5 minutes ago');
  assert.equal(at(-59 * 60), '1 hour ago');
  assert.equal(at(3 * 3600), 'in 3 hours');
  assert.equal(at(24 * 3600), 'in 1 day');
  assert.equal(at(3 * 86_400), 'in 3 days');
  assert.equal(at(-14 * 86_400), '14 days ago');
  assert.match(at(-15 * 86_400), /^1[78] Dec 2026$/);
});
