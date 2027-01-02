import test from 'node:test';
import assert from 'node:assert/strict';
import { manyQuestion, powerOutcome, powerQuestion } from './powerAction.js';

test('everything that interrupts the VM is asked first, naming it', () => {
  for (const action of ['reboot', 'shutdown', 'stop']) assert.match(powerQuestion(action, 'web-01').message, /web-01/);
  assert.equal(powerQuestion('start', 'web-01'), undefined);
  // Only Stop loses something, so only there Enter takes the safe choice.
  assert.deepEqual(['reboot', 'shutdown', 'stop'].map((action) => !!powerQuestion(action, 'x').danger), [false, false, true]);
});

test('for several VMs the question names every one', () => {
  assert.equal(manyQuestion('shutdown', ['web-01', 'db-01', 'mail-01']).message, 'Shut down web-01, db-01 and mail-01? They cannot be reached until someone starts them again.');
  assert.equal(manyQuestion('stop', ['web-01', 'db-01']).danger, true);
  assert.equal(manyQuestion('start', ['web-01', 'db-01']), undefined);
});

test('a reboot is over when the VM has been up for less time than has passed', () => {
  const at = (elapsed, vm) => powerOutcome('reboot', vm, elapsed, 'web-01');
  assert.deepEqual(at(3, { status: 'running', uptime: 86403 }), {});
  assert.deepEqual(at(9, { status: 'stopped', uptime: 0 }), {});
  assert.match(at(15, { status: 'running', uptime: 2 }).ok, /^web-01 has rebooted/);
  // Started less than a minute ago, and not rebooted yet.
  assert.deepEqual(at(3, { status: 'running', uptime: 43 }), {});
  assert.deepEqual(at(3, { status: 'running' }), {});
  assert.deepEqual(at(3, null), {});
  assert.match(at(201, { status: 'running', uptime: 86600 }).error, /has not rebooted after 3 minutes.*use Stop/);
});

test('the others are over when the status says so', () => {
  for (const [action, before, after] of [['start', 'stopped', 'running'], ['shutdown', 'running', 'stopped'], ['stop', 'running', 'stopped']]) {
    assert.deepEqual(powerOutcome(action, { status: before }, 3, 'web-01'), {}, action);
    assert.ok(powerOutcome(action, { status: after }, 3, 'web-01').ok, action);
    assert.ok(powerOutcome(action, { status: before }, 300, 'web-01').error, action);
  }
});
