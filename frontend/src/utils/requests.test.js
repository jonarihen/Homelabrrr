import test from 'node:test';
import assert from 'node:assert/strict';
import { bestMatch, KINDS, LIMITS, MAX_TEXT, raisableLimits, RIGHTS, wantedFrom } from './requests.js';
import * as server from '../../../backend/src/utils/memberRequests.ts';

test('the browser offers what the server accepts', () => {
  assert.deepEqual(Object.keys(KINDS), Object.keys(server.REQUEST_KINDS));
  assert.deepEqual(Object.keys(RIGHTS), Object.keys(server.REQUESTABLE_RIGHTS));
  assert.deepEqual(LIMITS.map(({ key }) => key), server.LIMITS.map(({ key }) => key));
  assert.equal(MAX_TEXT, server.MAX_TEXT);
});

test('what the form sends passes the server\'s check', () => {
  const sent = (kind, fields) => server.parseWanted(kind, wantedFrom(kind, fields));
  assert.deepEqual(sent('quota', { storageGb: '200', cores: '' }), { storageGb: 200 });
  assert.deepEqual(sent('port_forward', { port: '25565', externalPort: '' }), { port: 25565, protocol: 'tcp', externalPort: null });
  assert.deepEqual(sent('access', { what: 'network', name: 'games' }), { what: 'network', name: 'games' });
  assert.deepEqual(sent('access', {}), { what: 'vm', name: '' });
  assert.deepEqual(sent('right', {}), { right: 'can_provision' });
  assert.deepEqual(sent('other', { subject: 'An image' }), { subject: 'An image' });
});

test('only limits that exist can be raised, and each says where it stands', () => {
  const limits = raisableLimits({ limits: { maxCores: 1, maxMemoryGb: null, maxStorageGb: 100 }, usage: { cores: 1, memoryGb: 4, diskGb: 32.25 } });
  assert.deepEqual(limits.map(({ key, hint }) => [key, hint]), [['cores', 'Now 1 core, 1 core in use.'], ['storageGb', 'Now 100 GB, 32.3 GB in use.']]);
  assert.deepEqual(raisableLimits(null), []);
});

test('the network or VM somebody described', () => {
  const list = [{ name: 'servers', tag: 300 }, { name: 'Games LAN', tag: 301 }];
  assert.equal(bestMatch(list, 'games')?.tag, 301);
  assert.equal(bestMatch(list, '300')?.tag, 300);
  assert.equal(bestMatch(list, 'the servers network')?.tag, 300);
  assert.equal(bestMatch(list, ''), undefined);
  assert.equal(bestMatch(list, 'office'), undefined);
});
