import test from 'node:test';
import assert from 'node:assert/strict';
import { freeName, planUploads, takenNames } from './sftpUpload.js';

const files = (...names) => names.map((name) => ({ file: { name }, name }));
const plan = (...args) => planUploads(...args).map(({ name, replace }) => [name, replace]);

test('a free name keeps the ending and skips numbers in use', () => {
  assert.equal(freeName('photo.jpg', new Set(['photo.jpg'])), 'photo (1).jpg');
  assert.equal(freeName('photo.jpg', new Set(['photo (1).jpg', 'photo (2).jpg'])), 'photo (3).jpg');
  assert.equal(freeName('backup.tar.gz', new Set()), 'backup.tar (1).gz');
  assert.equal(freeName('Makefile', new Set()), 'Makefile (1)');
  assert.equal(freeName('.env', new Set()), '.env (1)');
});

test('only names the folder has are taken', () => {
  assert.deepEqual(takenNames(files('a.txt', 'b.txt'), [{ name: 'b.txt', type: 'file' }, { name: 'c' }]), ['b.txt']);
});

test('taken names are replaced, kept beside each other or skipped', () => {
  const entries = [{ name: 'a.txt' }, { name: 'a (1).txt' }];
  assert.deepEqual(plan(files('a.txt', 'b.txt'), entries, 'replace'), [['a.txt', true], ['b.txt', false]]);
  assert.deepEqual(plan(files('a.txt', 'b.txt'), entries, 'keep'), [['a (2).txt', false], ['b.txt', false]]);
  assert.deepEqual(plan(files('a.txt', 'b.txt'), entries, 'skip'), [['b.txt', false]]);
});

test('two picked files with one name do not replace each other', () => {
  assert.deepEqual(plan(files('a.txt', 'a.txt'), [], 'keep'), [['a.txt', false], ['a (1).txt', false]]);
});

test('a name chosen by "keep both" that is taken by now is the one to decide about', () => {
  const again = [{ file: { name: 'a.txt' }, name: 'a (1).txt' }];
  const entries = [{ name: 'a.txt' }, { name: 'a (1).txt' }];
  assert.deepEqual(takenNames(again, entries), ['a (1).txt']);
  assert.deepEqual(plan(again, entries, 'replace'), [['a (1).txt', true]]);
  assert.deepEqual(plan(again, entries, 'keep'), [['a (2).txt', false]]);
});
