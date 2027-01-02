import test from 'node:test';
import assert from 'node:assert/strict';
import { describeEntries, filterEntries, formatSize, nextSort, sortEntries, toggleSelection } from './fileList.js';

const entries = [
  { name: 'b.txt', type: 'file', size: 10, modifyTime: 3 },
  { name: 'img10.jpg', type: 'file', size: 500, modifyTime: 1 },
  { name: 'img9.jpg', type: 'file', size: 700, modifyTime: 2 },
  { name: 'zeta', type: 'directory', size: 4096, modifyTime: 9 },
  { name: 'alpha', type: 'symlink', target: 'directory', size: 4096, modifyTime: 5 },
];
const sorted = (key, down) => sortEntries(entries, { key, down }).map(({ name }) => name);

test('folders stay on top and numbers sort as numbers', () => {
  assert.deepEqual(sorted('name', false), ['alpha', 'zeta', 'b.txt', 'img9.jpg', 'img10.jpg']);
  assert.deepEqual(sorted('name', true), ['zeta', 'alpha', 'img10.jpg', 'img9.jpg', 'b.txt']);
  assert.deepEqual(sorted('size', true), ['alpha', 'zeta', 'img9.jpg', 'img10.jpg', 'b.txt']);
  assert.deepEqual(sorted('modified', true), ['zeta', 'alpha', 'b.txt', 'img9.jpg', 'img10.jpg']);
  assert.equal(entries[0].name, 'b.txt', 'the list itself is left alone');
  const same = ['b', 'a', 'c'].map((name) => ({ name, type: 'file', size: 5 }));
  assert.deepEqual(sortEntries(same, { key: 'size', down: true }).map(({ name }) => name), ['a', 'b', 'c']);
});

test('a header sorts one way, then the other', () => {
  const name = { key: 'name', down: false };
  assert.deepEqual(nextSort(name, 'name'), { key: 'name', down: true });
  assert.deepEqual(nextSort(name, 'modified'), { key: 'modified', down: true });
  assert.deepEqual(nextSort({ key: 'size', down: true }, 'name'), name);
});

test('the filter looks for every word, anywhere in the name', () => {
  const names = (text) => filterEntries(entries, text).map(({ name }) => name);
  assert.deepEqual(names('IMG'), ['img10.jpg', 'img9.jpg']);
  assert.deepEqual(names(' jpg 9 '), ['img9.jpg']);
  assert.equal(names('  ').length, 5);
});

test('a checkbox selects one, and with Shift everything since the last one', () => {
  const names = ['a', 'b', 'c', 'd', 'e'];
  let selected = toggleSelection(new Set(), names, 'b');
  selected = toggleSelection(selected, names, 'd', 'b');
  assert.deepEqual([...selected], ['b', 'c', 'd']);
  // Upwards, and taking away works the same.
  assert.deepEqual([...toggleSelection(selected, names, 'b', 'c')], ['d']);
  assert.deepEqual([...toggleSelection(selected, names, 'a', 'gone')].sort(), ['a', 'b', 'c', 'd']);
});

test('what is selected, in words', () => {
  assert.equal(describeEntries(entries), '3 files and 2 folders');
  assert.equal(describeEntries(entries.slice(0, 1)), '1 file');
  assert.equal(describeEntries(entries.slice(3, 4)), '1 folder');
});

test('sizes', () => {
  assert.deepEqual([undefined, 0, 812, 1024, 1536, 5 * 1024 ** 2, 3 * 1024 ** 4].map(formatSize), ['—', '0 B', '812 B', '1.0 KB', '1.5 KB', '5.0 MB', '3.0 TB']);
});
