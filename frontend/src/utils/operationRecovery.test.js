import test from 'node:test';
import assert from 'node:assert/strict';
import { operationNeedsReview, operationState, operationTitle, readyResolution, upstreamText } from './operationRecovery.js';

test('protected provisioning timeouts expose review actions rather than cleanup only', () => {
  assert.equal(operationNeedsReview({ type: 'provision', status: 'timeout' }), true);
  assert.equal(operationNeedsReview({ type: 'provision', status: 'needs_review' }), true);
  assert.equal(operationNeedsReview({ type: 'provision', status: 'ready' }), false);
  assert.equal(operationNeedsReview({ type: 'migration', status: 'timeout' }), false);
});

test('missing-task recovery requires explicit evidence while saved tasks keep their normal resolution', () => {
  assert.equal(readyResolution({ type: 'provision', upid: '' }), null);
  assert.equal(readyResolution({ type: 'provision', upid: '' }, 'short'), null);
  assert.equal(readyResolution({ type: 'provision', upid: '' }, 'x'.repeat(1001)), null);
  assert.deepEqual(readyResolution({ type: 'provision', upid: '' }, ' Verified VM disks and completion '), {
    status: 'ready', verified: true, evidence: 'Verified VM disks and completion',
  });
  assert.deepEqual(readyResolution({ type: 'provision', upid: 'UPID:test' }), { status: 'ready' });
  assert.deepEqual(readyResolution({ type: 'migration', upid: '' }), { status: 'ok' });
});

test('a job is named after what it does, and nodes without the number of their host', () => {
  assert.equal(operationTitle({ type: 'provision', label: 'web-05', vmid: 105 }), 'New VM web-05');
  assert.equal(operationTitle({ type: 'provision', label: '', vmid: 105 }), 'New VM 105');
  assert.equal(operationTitle({ type: 'migration', label: '1~pve1 → 2~edge1', vmid: 104, node: '1~pve1' }), 'Migration of VM 104 from pve1 to edge1');
  assert.equal(operationTitle({ type: 'migration', label: null, vmid: 104, node: '1~pve1' }), 'Migration of VM 104 from pve1 to the other host');
});

test('states and the answer of Proxmox are words', () => {
  assert.deepEqual(operationState({ status: 'ok' }), ['ok', 'Finished']);
  assert.deepEqual(operationState({ status: 'needs_review' }), ['warning', 'Needs attention']);
  assert.deepEqual(operationState({ status: 'configuring' }), ['busy', 'Running']);
  assert.equal(upstreamText(null), null);
  assert.equal(upstreamText('running'), 'still working on it');
  assert.equal(upstreamText('stopped:OK'), 'ended well');
  assert.equal(upstreamText('stopped:storage: full'), 'failed: storage: full');
});
