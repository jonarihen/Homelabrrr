import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesVm, OWNER_FILTERS } from './vmOwners.js';

const api = { name: 'api-01', vmid: 103, detectedIp: '10.10.10.23', owners: [{ name: 'maja' }] };
const own = { name: 'web-01', vmid: 104, mine: true, owners: [{ name: 'root', you: true }] };
const left = { name: 'old-db', vmid: 105, owners: [] };
const template = { name: 'debian', vmid: 900, owners: [], template: 1 };
const member = { name: 'shop', vmid: 106, mine: true };

test('a VM is found by name, number, address and owner', () => {
  for (const query of ['API', '103', '10.10.10.23', ' maja ', '']) assert.equal(matchesVm(api, query), true, query);
  assert.equal(matchesVm(api, 'tobias'), false);
  assert.equal(matchesVm(member, 'maja'), false);
});

test('the filters know mine, and nobody’s without the templates', () => {
  const all = [api, own, left, template, member];
  const names = (filter) => all.filter(OWNER_FILTERS[filter]).map((vm) => vm.name);
  assert.deepEqual(names('Mine'), ['web-01', 'shop']);
  assert.deepEqual(names('Nobody’s'), ['old-db']);
  assert.equal(names('All').length, 5);
});
