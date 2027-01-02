import test from 'node:test';
import assert from 'node:assert/strict';
import { restoredFileName } from './restoredFileName.ts';

const encoded = (path: string) => Buffer.from(path).toString('base64');

test('a file keeps its name, with or without a dot', () => {
  for (const name of ['fstab', 'hosts', 'nginx.conf', '.bashrc']) assert.equal(restoredFileName(encoded(`/root.pxar/etc/${name}`), false), name);
});

test('a folder is a zip, also when its name has a dot', () => {
  assert.equal(restoredFileName(encoded('/root.pxar/etc'), true), 'etc.zip');
  assert.equal(restoredFileName(encoded('/root.pxar/etc/cron.d'), true), 'cron.d.zip');
});

test('the name cannot break out of the header', () => {
  assert.equal(restoredFileName(encoded('/a"\r\nX: y'), false), 'a___X: y');
  assert.equal(restoredFileName(encoded('/blå.txt'), false), 'bl_.txt');
  assert.equal(restoredFileName(undefined, false), 'download');
});
