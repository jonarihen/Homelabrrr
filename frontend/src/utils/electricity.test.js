import test from 'node:test';
import assert from 'node:assert/strict';
import { contractNow, contractOfMonth, oreHint, rate, validity } from './electricity.js';

const contracts = [
  { id: 1, active: true, valid_from: '2026-01-01T00:00:00Z', valid_to: '2026-06-15T00:00:00Z' },
  { id: 2, active: true, valid_from: '2026-06-15T00:00:00Z', valid_to: null },
  { id: 3, active: false, valid_from: '2026-01-01T00:00:00Z', valid_to: null },
];
const now = new Date('2026-07-01T00:00:00Z');

test('the contract that counts now and in a month', () => {
  assert.equal(contractNow(contracts, now).id, 2);
  assert.equal(contractNow([contracts[2]], now).id, 3, 'without an active one, the last one');
  assert.equal(contractNow([], now), null);
  assert.equal(contractOfMonth(contracts, '2026-03').id, 1);
  assert.equal(contractOfMonth(contracts, '2026-06').id, 1, 'a month with two contracts starts at the first');
  assert.equal(contractOfMonth(contracts, '2026-09').id, 2);
});
test('whether something dated counts', () => {
  assert.deepEqual(contracts.map((item) => validity(item, now)[1]), ['Ended', 'In force', 'Not active']);
  assert.equal(validity({ valid_from: '2026-08-01T00:00:00Z' }, now)[1], 'Starts later');
});
test('rates keep every decimal that says something, and øre are shown in kroner', () => {
  assert.equal(rate('2.452500'), '2,4525 kr./kWh');
  assert.match(oreHint('150000'), /1\.500,00/);
  assert.match(oreHint(''), /^In øre/);
});
