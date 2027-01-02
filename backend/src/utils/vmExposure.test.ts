import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedAddresses } from './vmExposure.ts';

const known = { recorded: [], detected: [], granted: [], networks: ['10.0.20.0/24'], elsewhere: new Set<string>() };

test('saved, granted and firewall addresses count wherever they are', () => {
  assert.deepEqual(confirmedAddresses({
    ...known, recorded: ['192.0.2.5'], granted: ['192.0.2.6'], detected: [{ ip: '192.0.2.7', source: 'dhcp_lease' }, { ip: '192.0.2.8', source: 'dhcp_reservation' }],
  }), ['192.0.2.5', '192.0.2.6', '192.0.2.7', '192.0.2.8']);
});

test('what the guest or its cloud-init claims only counts inside the networks of the person', () => {
  for (const source of ['guest_agent', 'cloud_init', '']) {
    assert.deepEqual(confirmedAddresses({ ...known, detected: [{ ip: '192.0.2.7', source }, { ip: '10.0.20.9', source }] }), ['10.0.20.9'], source);
  }
});

test('an address that another VM has as well counts for neither', () => {
  const elsewhere = new Set(['10.0.20.5', '10.0.20.6', '10.0.20.7']);
  assert.deepEqual(confirmedAddresses({
    ...known, elsewhere, recorded: ['10.0.20.5'], granted: ['10.0.20.6'], detected: [{ ip: '10.0.20.7', source: 'dhcp_lease' }],
  }), []);
});
