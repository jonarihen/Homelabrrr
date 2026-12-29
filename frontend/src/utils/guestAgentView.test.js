// Run with:  node --test src/utils/guestAgentView.test.js   (from frontend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { INSTALL_STEPS, primaryIp, timezoneText, usedPercent } from './guestAgentView.js';

test('time zones are written with their UTC offset', () => {
  assert.equal(timezoneText({ zone: 'CET', offsetSeconds: 3600 }), 'CET (UTC+1)');
  assert.equal(timezoneText({ zone: 'IST', offsetSeconds: 19800 }), 'IST (UTC+5:30)');
  assert.equal(timezoneText({ zone: 'NST', offsetSeconds: -12600 }), 'NST (UTC−3:30)');
  assert.equal(timezoneText({ zone: 'UTC', offsetSeconds: 0 }), 'UTC');
  assert.equal(timezoneText({ zone: '', offsetSeconds: 0 }), 'UTC');
  assert.equal(timezoneText(null), '');
});

test('disk usage needs both numbers', () => {
  assert.equal(usedPercent({ usedBytes: 25, totalBytes: 100 }), 25);
  assert.equal(usedPercent({ usedBytes: 0, totalBytes: 100 }), 0);
  assert.equal(usedPercent({ usedBytes: 120, totalBytes: 100 }), 100);
  assert.equal(usedPercent({ usedBytes: null, totalBytes: 100 }), null);
  assert.equal(usedPercent({ usedBytes: 5, totalBytes: 0 }), null);
});

test('the primary address skips container bridges and IPv6', () => {
  const nic = (name, ...ips) => ({ name, addresses: ips.map((ip) => ({ ip, prefix: 24 })) });
  assert.equal(primaryIp({ interfaces: [nic('docker0', '172.17.0.1'), nic('eth0', '2001:db8::5', '10.0.0.5')] }), '10.0.0.5');
  assert.equal(primaryIp({ interfaces: [nic('br-1a2b', '172.18.0.1')] }), '');
  assert.equal(primaryIp(undefined), '');
});

test('every install option has either a command or an instruction', () => {
  for (const step of INSTALL_STEPS) assert.ok(step.command || step.text, step.key);
});
