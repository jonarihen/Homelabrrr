// Run with:  node --test src/utils/guestAgent.test.ts   (from backend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agentFromPending, buildAgentConfig, normalizeFilesystems, normalizeHostName, normalizeInterfaces,
  normalizeOsInfo, normalizeTimezone, normalizeUsers, parseAgentConfig, parseAgentSettings,
} from './guestAgent.ts';

const on = { enabled: true, freezeFs: true, fstrim: false, type: 'virtio' as const };

test('parseAgentConfig reads every spelling Proxmox stores', () => {
  assert.deepEqual(parseAgentConfig(undefined), { ...on, enabled: false });
  assert.deepEqual(parseAgentConfig('1'), on);
  assert.deepEqual(parseAgentConfig('0'), { ...on, enabled: false });
  assert.deepEqual(parseAgentConfig('enabled=1,fstrim_cloned_disks=1,type=isa'), { ...on, fstrim: true, type: 'isa' });
  for (const key of ['freeze-fs', 'freeze-fs-on-backup', 'guest-fsfreeze']) {
    assert.equal(parseAgentConfig(`1,${key}=0`).freezeFs, false, key);
    assert.equal(parseAgentConfig(`1,${key}=1`).freezeFs, true, key);
  }
});

test('buildAgentConfig only names what differs from the defaults', () => {
  assert.equal(buildAgentConfig(undefined, on), 'enabled=1');
  assert.equal(buildAgentConfig('1', { ...on, enabled: false }), 'enabled=0');
  assert.equal(buildAgentConfig('1', { ...on, fstrim: true, type: 'isa' }), 'enabled=1,fstrim_cloned_disks=1,type=isa');
});

test('buildAgentConfig keeps the freeze spelling in use and settings it does not manage', () => {
  // A second spelling of the same setting would be rejected as a duplicate.
  assert.equal(buildAgentConfig('1,freeze-fs=1', { ...on, freezeFs: false }), 'enabled=1,freeze-fs=0');
  assert.equal(buildAgentConfig('1,guest-fsfreeze=0', on), 'enabled=1,guest-fsfreeze=1');
  // Old hosts only know this one; new hosts accept it as an alias.
  assert.equal(buildAgentConfig('1', { ...on, freezeFs: false }), 'enabled=1,freeze-fs-on-backup=0');
  assert.equal(buildAgentConfig('enabled=1,sync-time-on-resume=1', { ...on, enabled: false }), 'enabled=0,sync-time-on-resume=1');
});

test('settings survive a round trip through the config line', () => {
  for (const enabled of [true, false]) for (const freezeFs of [true, false]) for (const fstrim of [true, false]) for (const type of ['virtio', 'isa'] as const) {
    const settings = { enabled, freezeFs, fstrim, type };
    for (const current of [undefined, '1', 'enabled=0,freeze-fs=0,fstrim_cloned_disks=1,type=isa']) {
      assert.deepEqual(parseAgentConfig(buildAgentConfig(current, settings)), settings);
    }
  }
});

test('parseAgentSettings accepts only complete, typed settings', () => {
  assert.deepEqual(parseAgentSettings(on), { settings: on });
  for (const bad of [undefined, null, [], 'x', {}, { ...on, enabled: 1 }, { ...on, freezeFs: 'true' }, { ...on, type: 'virtio,enabled=0' }]) {
    assert.ok('error' in parseAgentSettings(bad), JSON.stringify(bad));
  }
});

test('agentFromPending tells the running settings from the staged ones', () => {
  const none = agentFromPending([{ key: 'cores', value: 2 }]);
  assert.equal(none.configured.enabled, false);
  assert.equal(none.staged, false);

  const applied = agentFromPending([{ key: 'agent', value: '1' }]);
  assert.deepEqual([applied.configured.enabled, applied.active.enabled, applied.staged], [true, true, false]);

  const switchedOn = agentFromPending([{ key: 'agent', pending: '1' }]);
  assert.deepEqual([switchedOn.configured.enabled, switchedOn.active.enabled, switchedOn.staged], [true, false, true]);

  const removed = agentFromPending([{ key: 'agent', value: '1', delete: 1 }]);
  assert.deepEqual([removed.configured.enabled, removed.active.enabled, removed.staged], [false, true, true]);

  assert.equal(agentFromPending(null).configured.enabled, false);
});

test('filesystems: one row per device, images skipped, sizes optional', () => {
  const rows = normalizeFilesystems({ result: [
    { name: 'sda1', mountpoint: '/var/lib/docker', type: 'ext4', 'used-bytes': 5, 'total-bytes': 10 },
    { name: 'sda1', mountpoint: '/', type: 'ext4', 'used-bytes': 5, 'total-bytes': 10 },
    { name: 'loop3', mountpoint: '/snap/core', type: 'squashfs', 'used-bytes': 7, 'total-bytes': 7 },
    { name: 'sdb1', mountpoint: '/data', type: 'xfs' },
    { name: 'sdc1', mountpoint: '/str', type: 'xfs', 'used-bytes': '3', 'total-bytes': -4 },
    null, 'junk',
  ] });
  assert.deepEqual(rows, [
    { mountpoint: '/', device: 'sda1', type: 'ext4', usedBytes: 5, totalBytes: 10 },
    { mountpoint: '/data', device: 'sdb1', type: 'xfs', usedBytes: null, totalBytes: null },
    { mountpoint: '/str', device: 'sdc1', type: 'xfs', usedBytes: 3, totalBytes: null },
  ]);
});

test('interfaces: loopback and link-local addresses are dropped, then empty interfaces', () => {
  const rows = normalizeInterfaces({ result: [
    { name: 'lo', 'hardware-address': '00:00:00:00:00:00', 'ip-addresses': [{ 'ip-address': '127.0.0.1', prefix: 8 }, { 'ip-address': '::1', prefix: 128 }] },
    { name: 'eth0', 'hardware-address': 'bc:24:11:00:00:01', 'ip-addresses': [{ 'ip-address': '10.0.0.5', prefix: 24 }, { 'ip-address': 'fe80::1', prefix: 64 }, { 'ip-address': '2001:db8::5', prefix: 64 }] },
    { name: 'veth1', 'ip-addresses': [{ 'ip-address': 'fe80::2', prefix: 64 }] },
    { name: 'eth1' },
  ] });
  assert.deepEqual(rows, [{ name: 'eth0', mac: 'bc:24:11:00:00:01', addresses: [{ ip: '10.0.0.5', prefix: 24 }, { ip: '2001:db8::5', prefix: 64 }] }]);
});

test('os, timezone, users and host name are read from the agent envelope', () => {
  assert.deepEqual(normalizeOsInfo({ result: { 'pretty-name': 'Ubuntu 26.04 LTS', 'kernel-release': '7.0.0-12-generic', machine: 'x86_64' } }), { name: 'Ubuntu 26.04 LTS', kernel: '7.0.0-12-generic', arch: 'x86_64' });
  assert.deepEqual(normalizeOsInfo({ result: { name: 'Debian', version: '13' } }), { name: 'Debian 13', kernel: '', arch: '' });
  assert.equal(normalizeOsInfo({ result: {} }), null);
  assert.deepEqual(normalizeTimezone({ result: { zone: 'CET', offset: 3600 } }), { zone: 'CET', offsetSeconds: 3600 });
  assert.equal(normalizeTimezone({ result: {} }), null);
  assert.deepEqual(normalizeUsers({ result: [{ user: 'root' }, { user: 'root' }, { user: 'Admin', domain: 'LAB' }] }), ['root', 'LAB\\Admin']);
  assert.equal(normalizeHostName({ result: { 'host-name': 'web-01' } }), 'web-01');
});

test('guest-supplied values are cut, capped and stripped of control characters', () => {
  assert.equal(normalizeHostName({ result: { 'host-name': `a\u0000\u001b[31mb\u202e${'x'.repeat(999)}` } }).length, 253);
  assert.doesNotMatch(normalizeHostName({ result: { 'host-name': 'a\u001b\u202eb' } }), /[\u001b\u202e]/);
  const many = Array.from({ length: 5000 }, (_, i) => ({ name: `sd${i}`, mountpoint: `/m${i}`, type: 'ext4', user: `u${i}`, 'ip-addresses': [{ 'ip-address': `10.0.0.${i}`, prefix: 24 }] }));
  assert.equal(normalizeFilesystems({ result: many }).length, 64);
  assert.equal(normalizeInterfaces({ result: many }).length, 64);
  assert.equal(normalizeUsers({ result: many }).length, 64);
  for (const junk of [null, undefined, '', 5, [], { result: null }, { result: { a: 1 } }, { result: [[], 1, null] }]) {
    assert.deepEqual(normalizeFilesystems(junk), []);
    assert.deepEqual(normalizeInterfaces(junk), []);
    assert.deepEqual(normalizeUsers(junk), []);
    assert.equal(normalizeOsInfo(junk), null);
    assert.equal(normalizeTimezone(junk), null);
    assert.equal(normalizeHostName(junk), '');
  }
});
