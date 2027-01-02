import test from 'node:test';
import assert from 'node:assert/strict';
import { describeChanges, RIGHTS_IN_WORDS, type Access } from './accessChanges.ts';
import { PERMISSION_KEYS } from './permissionKeys.ts';

const access = (over: Partial<Access> = {}): Access => ({ isAdmin: false, role: null, rights: {}, limits: { cores: 4, memoryGb: null, storageGb: 100 }, vms: ['1/100'], networks: [{ id: 1, name: 'servers' }], ...over });
const name = (vm: string) => `vm-${vm.split('/')[1]}`;

test('every permission has words', () => {
  assert.deepEqual(Object.keys(RIGHTS_IN_WORDS).sort(), [...PERMISSION_KEYS].sort());
});

test('each change is one line, and no change is none', () => {
  assert.deepEqual(describeChanges(access(), access(), name), []);
  assert.deepEqual(describeChanges(access({ role: { id: 2, name: 'Member' } }), access({ role: { id: 2, name: 'Friend' } }), name), []);
  assert.deepEqual(describeChanges(access({ rights: { can_provision: true } }), access({
    role: { id: 2, name: 'Member' }, rights: { see_all_vms: true, can_view_audit_log: true }, limits: { cores: null, memoryGb: 16, storageGb: 200 }, vms: ['1/101'], networks: [{ id: 2, name: 'games' }],
  }), name), [
    'Your role is now "Member".',
    'You may now: see all VMs, read the audit log.',
    'You may no longer: create VMs from images and templates.',
    'Your limit of 4 cores is gone.',
    'Your limit is now 16 GB memory.',
    'Your limit is now 200 GB storage.',
    'vm-101 is your VM now.',
    'vm-100 is no longer your VM.',
    'You can now use the network games.',
    'You can no longer use the network servers.',
  ]);
});

test('switches and limits mean nothing to an administrator', () => {
  assert.deepEqual(describeChanges(access(), access({ isAdmin: true, limits: { cores: 99 } }), name), ['You are an administrator now.']);
  assert.deepEqual(describeChanges(access({ isAdmin: true }), access({ isAdmin: true, rights: { see_all_vms: true } }), name), []);
});
