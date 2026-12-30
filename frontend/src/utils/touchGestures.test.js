import test from 'node:test';
import assert from 'node:assert/strict';
import { pinchedSize, releaseSpeed, rowsMoved, selectionBetween, slowDown, wordAt } from './touchGestures.js';

test('slow movements add up to whole rows', () => {
  assert.deepEqual(rowsMoved(8, 16), { rows: 0, carried: 0.5 });
  assert.deepEqual(rowsMoved(8, 16, 0.5), { rows: 1, carried: 0 });
  assert.deepEqual(rowsMoved(-40, 16), { rows: -2, carried: -0.5 });
  assert.ok(Object.is(rowsMoved(-1, 16).rows, 0));
});

test('momentum comes from the end of the movement and runs out', () => {
  assert.equal(releaseSpeed([{ y: 0, at: 0 }, { y: 100, at: 50 }], 60), 2);
  // Held still before lifting: no momentum.
  assert.equal(releaseSpeed([{ y: 0, at: 0 }, { y: 100, at: 50 }, { y: 100, at: 300 }], 310), 0);
  assert.equal(releaseSpeed([], 0), 0);
  let speed = 2;
  let frames = 0;
  while (speed && frames < 1000) { speed = slowDown(speed, 16); frames += 1; }
  assert.ok(frames > 20 && frames < 120, String(frames));
});

test('a pinch scales the text within limits', () => {
  const limits = { min: 7, max: 28 };
  assert.equal(pinchedSize(12, 100, 150, limits), 18);
  assert.equal(pinchedSize(12, 100, 10, limits), 7);
  assert.equal(pinchedSize(12, 100, 900, limits), 28);
  assert.equal(pinchedSize(12, 0, 100, limits), 12);
});

test('a long press finds paths and addresses as one word', () => {
  const row = 'see "/etc/nginx/nginx.conf", ok';
  assert.equal(row.slice(...wordAt(row, 10)), '/etc/nginx/nginx.conf');
  assert.equal(row.slice(...wordAt(row, 0)), 'see');
  assert.equal(wordAt(row, 3), null);
  assert.equal(wordAt(row, 99), null);
});

test('a selection can be dragged both ways and over rows', () => {
  assert.deepEqual(selectionBetween({ x: 2, y: 5 }, { x: 10, y: 5 }, 40), { column: 2, row: 5, length: 8 });
  assert.deepEqual(selectionBetween({ x: 10, y: 6 }, { x: 2, y: 5 }, 40), { column: 2, row: 5, length: 48 });
  assert.equal(selectionBetween({ x: 3, y: 1 }, { x: 3, y: 1 }, 40).length, 1);
});
