import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedAgo, describeProblem, shortProblem } from './attention.js';

const now = Date.UTC(2027, 0, 2, 12);
const HOUR = 3_600_000;
const text = (problem) => describeProblem(problem, now).text;

test('problems are said in plain words with the tab that solves them', () => {
  assert.equal(text({ kind: 'disk', percent: 91, where: '/srv' }), 'Disk /srv is 91% full');
  assert.equal(text({ kind: 'disk', percent: 96, where: '' }), 'The disk is 96% full');
  assert.equal(text({ kind: 'backup', at: null }), 'There is no backup yet');
  assert.equal(text({ kind: 'backup', at: now - 20 * 24 * HOUR }), 'The last backup is 20 days old');
  assert.equal(text({ kind: 'lease', ended: false, at: now + 50 * HOUR }), 'The lease ends in 3 days');
  assert.equal(text({ kind: 'lease', ended: false, at: now + 24 * HOUR }), 'The lease ends in 1 day');
  assert.equal(text({ kind: 'lease', ended: false, at: now + 5.5 * HOUR }), 'The lease ends in 5 hours');
  assert.equal(text({ kind: 'lease', ended: false, at: now + 60_000 }), 'The lease ends in less than an hour');
  assert.equal(text({ kind: 'lease', ended: true, at: now - HOUR }), 'The lease has ended');
  assert.equal(text({ kind: 'stopped', after: 'reboot', at: now }), 'The VM did not start again after the planned reboot');
  assert.deepEqual(['disk', 'backup', 'lease', 'stopped'].map((kind) => describeProblem({ kind, at: now }, now).tab), ['settings', 'backups', '', 'power']);
  assert.equal(describeProblem({ kind: 'something new' }), null);
});

test('the card of a VM gets a few words, and leaves the lease to its badge', () => {
  assert.equal(shortProblem({ kind: 'disk', percent: 91 }, now), 'Disk 91% full');
  assert.equal(shortProblem({ kind: 'backup', at: null }, now), 'No backup');
  assert.equal(shortProblem({ kind: 'backup', at: now - 15 * 24 * HOUR }, now), 'Backup 15 days old');
  assert.equal(shortProblem({ kind: 'lease', at: now }, now), '');
});

test('the age of the check is always told', () => {
  assert.equal(checkedAgo(now, now), 'Checked just now.');
  assert.equal(checkedAgo(now - 60_000, now), 'Checked 1 minute ago.');
  assert.equal(checkedAgo(now - 14 * 60_000, now), 'Checked 14 minutes ago.');
  assert.equal(checkedAgo(now - 5 * HOUR, now), 'Checked 5 hours ago.');
});
