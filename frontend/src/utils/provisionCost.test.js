import test from 'node:test';
import assert from 'node:assert/strict';
import { costOf } from './provisionCost.js';

const quota = { limits: { maxCores: 4, maxMemoryGb: 16, maxStorageGb: null }, usage: { cores: 2, memoryGb: 4.25, diskGb: 100 } };

test('the new VM is added to what is used already, for the limits that exist', () => {
  const { limits, over } = costOf(quota, { cores: '2', memoryGb: '4', diskGb: '20' });
  assert.deepEqual(limits.map(({ key, text, percent }) => [key, text, Math.round(percent)]), [['cores', '4 of 4 cores', 100], ['memoryGb', '8.3 of 16 GB', 52]]);
  assert.equal(over, false); // all of it is still within it
  assert.equal(costOf(quota, { cores: 3 }).over, true);
});

test('without limits, and while something is being typed', () => {
  assert.deepEqual(costOf(null, { cores: 1, memoryGb: '0.5', diskGb: '20' }), { limits: [], over: false, text: '1 core, 0.5 GB memory and a disk of 20 GB' });
  assert.equal(costOf(quota, { cores: '', memoryGb: '-', diskGb: undefined }).limits[0].text, '2 of 4 cores');
});
