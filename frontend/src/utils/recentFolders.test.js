import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetRecentFolders, readRecentFolders, saveRecentFolders, visitFolder } from './recentFolders.js';

const walk = (...paths) => paths.reduce(visitFolder, []);

test('walking into a folder keeps where you arrived, not every step', () => {
  assert.deepEqual(walk('/', '/etc', '/etc/nginx', '/etc/nginx/sites-available'), ['/etc/nginx/sites-available']);
  // Back up and down into another one.
  assert.deepEqual(walk('/etc/nginx', '/etc', '/', '/var', '/var/www'), ['/var/www', '/etc/nginx']);
  assert.deepEqual(walk('/etc', '/etcetera'), ['/etcetera', '/etc']);
});

test('the newest comes first, once, and five are kept', () => {
  assert.deepEqual(walk('/a', '/b', '/a'), ['/a', '/b']);
  assert.deepEqual(walk('/a', '/b', '/c', '/d', '/e', '/f'), ['/f', '/e', '/d', '/c', '/b']);
});

test('lists are separate per user and VM, and signing out removes them', (t) => {
  const store = {};
  const methods = { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: (key) => { delete store[key]; } };
  for (const [name, value] of Object.entries(methods)) Object.defineProperty(store, name, { value });
  globalThis.localStorage = store;
  t.after(() => { delete globalThis.localStorage; });
  saveRecentFolders(1, '1~pve/101', ['/etc']);
  saveRecentFolders(1, '1~pve/102', ['/srv']);
  store.other = 'kept';
  assert.deepEqual(readRecentFolders(1, '1~pve/101'), ['/etc']);
  assert.deepEqual(readRecentFolders(2, '1~pve/101'), []);
  store[Object.keys(store)[0]] = '{"broken"';
  assert.deepEqual(readRecentFolders(1, '1~pve/101'), []);
  forgetRecentFolders();
  assert.deepEqual(Object.keys(store), ['other']);
});

test('blocked storage is no reason to fail', () => {
  assert.deepEqual(readRecentFolders(1, 'x'), []);
  saveRecentFolders(1, 'x', ['/etc']);
  forgetRecentFolders();
});
