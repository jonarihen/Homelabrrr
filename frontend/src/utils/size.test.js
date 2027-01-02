import test from 'node:test';
import assert from 'node:assert/strict';
import { size, sizeOf } from './size.js';

test('sizes are short, and parts of a whole share the unit', () => {
  const GB = 1024 ** 3;
  assert.deepEqual([0, undefined, 620 * 1024 ** 2, 4 * GB, 1.62 * GB, 384.4 * GB].map(size), ['0 GB', '0 GB', '620 MB', '4 GB', '1.6 GB', '384 GB']);
  assert.equal(sizeOf(1.62 * GB, 4 * GB), '1.6 of 4 GB');
  assert.equal(sizeOf(undefined, 4 * GB), '0 of 4 GB');
  assert.equal(sizeOf(100 * 1024 ** 2, 512 * 1024 ** 2), '100 of 512 MB');
});
