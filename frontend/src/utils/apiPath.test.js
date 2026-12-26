import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeApiPath, isValidVmRoute } from './apiPath.js';

test('ordinary API paths, queries and volume ids are accepted', () => {
  for (const url of [
    '/vms/1~pve/100/config', '/admin/users', '/vms/1~pve/100/rrddata?timeframe=hour',
    '/vms/pve/100/backup-files/local/local:backup/vzdump-qemu-100.vma.zst', '/x/..y/.z', '/a?next=../b',
  ]) assert.equal(isSafeApiPath(url), true, url);
});

test('paths a URL parser would rewrite are refused', () => {
  for (const url of ['/vms/../admin/users', '/vms/x/./y', '/vms/%2e%2e/y', '/vms/.%2E/y', '/vms\\..\\admin', '/a/..', '/..?x', '/a/b#/c']) {
    assert.equal(isSafeApiPath(url), false, url);
  }
});

test('only a node reference and a numeric VM id are usable in a console or VM page URL', () => {
  assert.equal(isValidVmRoute('1~pve', '100'), true);
  assert.equal(isValidVmRoute('pve-node2.lan', '105'), true);
  // What React Router hands the page for an encoded slash, hash or query.
  for (const node of ['1~pve/105/snapshots/clean/rollback#', '1~pve/105?', 'a#', 'a\\b', '..', '.', '', '~pve']) {
    assert.equal(isValidVmRoute(node, '100'), false, node);
  }
  for (const vmid of ['100/..', '100#', '1e2', '', undefined]) assert.equal(isValidVmRoute('pve', vmid), false, String(vmid));
});
