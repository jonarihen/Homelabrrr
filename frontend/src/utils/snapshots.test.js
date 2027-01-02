import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotNameProblem, snapshotOutcome, snapshotRows } from './snapshots.js';

test('a name that cannot be used is refused with the rule', () => {
  for (const name of ['pre-update', 'v2', 'Before_2027-01', 'a'.repeat(40)]) assert.equal(snapshotNameProblem(name), '', name);
  for (const name of ['', 'pre update', '1st', 'a', 'æble', 'a'.repeat(41)]) assert.match(snapshotNameProblem(name), /2 to 40 letters, digits, - and _, starting with a letter/, name);
  assert.match(snapshotNameProblem('current'), /Choose another name/);
  assert.match(snapshotNameProblem('v2', [{ name: 'v2' }]), /already a snapshot called “v2”/);
});

test('a snapshot is listed while it is being made, and only once', () => {
  const work = { kind: 'create', name: 'new', description: 'Before the update' };
  assert.deepEqual(snapshotRows([{ name: 'old' }], work), [{ name: 'new', description: 'Before the update', doing: 'Being made…' }, { name: 'old', doing: '' }]);
  assert.deepEqual(snapshotRows([{ name: 'new', snapstate: 'prepare' }], work).map((row) => [row.name, row.doing]), [['new', 'Being made…']]);
});

test('work that was started elsewhere shows too', () => {
  const rows = snapshotRows([{ name: 'a', snapstate: 'prepare' }, { name: 'b', snapstate: 'delete' }, { name: 'c' }], { kind: 'rollback', name: 'c' });
  assert.deepEqual(rows.map((row) => row.doing), ['Being made…', 'Being deleted…', 'Rolling back…']);
});

test('the end is told as it was', () => {
  const work = { kind: 'create', name: 'v2' };
  assert.deepEqual(snapshotOutcome(work, { status: 'ok' }), { ok: 'Snapshot “v2” is ready.' });
  assert.deepEqual(snapshotOutcome(work, { status: 'failed', detail: 'no space left' }), { error: 'Snapshot “v2” could not be made. Proxmox says: no space left' });
  assert.deepEqual(snapshotOutcome({ kind: 'rollback', name: 'v2' }, { status: 'failed', detail: '' }, 'web-01'), { error: 'web-01 could not go back to “v2”.' });
  assert.deepEqual(snapshotOutcome(work, { status: 'unknown' }), {});
});
