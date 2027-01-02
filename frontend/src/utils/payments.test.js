import test from 'node:test';
import assert from 'node:assert/strict';
import { isOver, money, postingKind, subscriptionStatus, toAmount, toOre, transferStatus } from './payments.js';

test('an amount can be typed the Danish way and is sent the way the API wants it', () => {
  assert.deepEqual(['50', '50,5', ' 50.50 ', '0', '37,25'].map(toAmount), ['50.00', '50.50', '50.50', '0.00', '37.25']);
  assert.deepEqual(['', 'abc', '1.234,50', '-5', '05', '1,234', null, undefined].map(toAmount), Array(8).fill(null));
  assert.deepEqual(['37,25', '0', '60', 'x'].map(toOre), [3725, 0, 6000, null]);
});
test('unknown amounts are a dash, never zero', () => {
  assert.equal(money(null), '—');
  assert.match(money(0), /0,00/);
});
test('every status has a word, also one the page does not know', () => {
  assert.deepEqual(subscriptionStatus('ACTIVE'), ['ok', 'Active']);
  assert.deepEqual(subscriptionStatus('SOMETHING_NEW'), ['off', 'Something new']);
  assert.equal(transferStatus('reported')[1], 'Waits for the owner');
  assert.equal(postingKind('fee_credit'), 'Fee returned');
  assert.equal(postingKind('gross_receipt'), 'Gross receipt');
  assert.deepEqual(['ACTIVE', 'CANCELLED', 'EXPIRED'].map(isOver), [false, true, true]);
});
