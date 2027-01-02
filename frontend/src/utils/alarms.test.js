import test from 'node:test';
import assert from 'node:assert/strict';
import { ALARM_KINDS } from '../../../backend/src/utils/vmAlarms.ts';
import { KINDS, describeAlarm, discordProblem, mailProblem, noChannel } from './alarms.js';

test('the same kinds as in the backend', () => {
  assert.deepEqual(KINDS.map(({ key }) => key), [...ALARM_KINDS]);
});

test('an alarm is described with its limit, its state and where it goes', () => {
  const base = { threshold: 85, minutes: null, mountpoint: '', byMail: true, byDiscord: true, firing: false, percent: 41.6, note: '' };
  assert.deepEqual(describeAlarm({ ...base, kind: 'disk' }), { title: 'Any disk above 85%', status: 'Now at 42%.', channels: 'mail and Discord', tone: 'ok' });
  assert.equal(describeAlarm({ ...base, kind: 'disk', mountpoint: '/srv' }).title, 'Disk /srv above 85%');
  assert.equal(describeAlarm({ ...base, kind: 'cpu', minutes: 10 }).title, 'Processor above 85% for 10 minutes');
  assert.equal(describeAlarm({ ...base, kind: 'memory', minutes: 1, percent: null }).status, 'Not measured yet.');
  assert.deepEqual(describeAlarm({ ...base, kind: 'stopped', byMail: false, percent: null }), { title: 'VM was stopped', status: '', channels: 'Discord', tone: 'ok' });
  assert.equal(describeAlarm({ ...base, kind: 'disk', firing: true }).tone, 'firing');
  assert.match(describeAlarm({ ...base, kind: 'disk', note: 'agent' }).status, /guest agent does not answer/);
});

test('a channel that would not work says why', () => {
  assert.equal(mailProblem('ready'), '');
  assert.match(mailProblem('no_address'), /not added/);
  assert.equal(discordProblem({ names: ['#a'], optedOut: false }), '');
  assert.match(discordProblem({ names: [], optedOut: true }), /administrator/);
  assert.match(discordProblem({ names: ['#a'], optedOut: true }), /asked not/);
});

test('without any channel it says why, and who can change that', () => {
  const discord = { names: [], optedOut: false };
  assert.equal(noChannel({ mail: 'ready', discord }), null);
  assert.equal(noChannel({ mail: 'no_server', discord: { ...discord, names: ['#a'] } }), null);
  assert.deepEqual(noChannel({ mail: 'no_server', discord }), { why: 'Mail is not set up on this portal, and no Discord channel takes VM alarms. Ask an administrator for one of the two.', own: false });
  assert.equal(noChannel({ mail: 'no_address', discord }).own, true);
  assert.equal(noChannel({ mail: 'off', discord }).own, true);
  assert.equal(noChannel({ mail: 'no_server', discord: { names: ['#a'], optedOut: true } }).own, true);
});
