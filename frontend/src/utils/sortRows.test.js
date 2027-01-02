import test from 'node:test';
import assert from 'node:assert/strict';
import { sortRows } from './sortRows.js';

const columns = [{ key: 'name', sort: (row) => row.name }, { key: 'at', sort: (row) => row.at }, { key: 'note' }];
const rows = [{ name: 'web-10', at: new Date(3) }, { name: 'Web-2', at: null }, { name: 'api', at: new Date(1) }];
const names = (order) => sortRows(rows, columns, order).map((row) => row.name);

test('names are sorted as people count, dates by time', () => {
  assert.deepEqual(names({ key: 'name' }), ['api', 'Web-2', 'web-10']);
  assert.deepEqual(names({ key: 'name', desc: true }), ['web-10', 'Web-2', 'api']);
  assert.deepEqual(names({ key: 'at' }), ['api', 'web-10', 'Web-2']);
});

test('what has no value stays last, and without a sortable column nothing moves', () => {
  assert.deepEqual(names({ key: 'at', desc: true }), ['web-10', 'api', 'Web-2']);
  for (const order of [null, { key: 'note' }, { key: 'gone' }]) assert.deepEqual(names(order), ['web-10', 'Web-2', 'api']);
});
