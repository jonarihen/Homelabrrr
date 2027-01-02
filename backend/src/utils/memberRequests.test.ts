import test from 'node:test';
import assert from 'node:assert/strict';
import { grantedText, parseWanted, requestTitle, type RequestKind } from './memberRequests.ts';
import { ValidationError } from './validation.ts';

test('every kind keeps only what it needs', () => {
  const cases: [RequestKind, unknown, unknown][] = [
    ['quota', { storageGb: '200', cores: '' }, { storageGb: 200 }],
    ['port_forward', { port: 25565 }, { port: 25565, protocol: 'tcp', externalPort: null }],
    ['port_forward', { port: '53', protocol: 'udp', externalPort: '5353' }, { port: 53, protocol: 'udp', externalPort: 5353 }],
    ['access', { what: 'network', name: ' games\n lan ' }, { what: 'network', name: 'games lan' }],
    ['access', { what: 'vm' }, { what: 'vm', name: '' }],
    ['right', { right: 'can_provision' }, { right: 'can_provision' }],
    ['other', { subject: 'A new image' }, { subject: 'A new image' }],
  ];
  for (const [kind, input, expected] of cases) assert.deepEqual(parseWanted(kind, input), expected);
});

test('what cannot be meant is refused', () => {
  const cases: [RequestKind, unknown][] = [
    ['quota', {}], ['quota', { storageGb: -5 }], ['quota', { storageGb: 1.5 }], ['quota', { storageGb: 200, is_admin: true }], ['quota', null],
    ['port_forward', { port: 0 }], ['port_forward', { port: 80, protocol: 'icmp' }], ['port_forward', { port: 80, mappedIp: '192.0.2.1' }],
    ['access', { what: 'host' }], ['access', { what: 'vm', name: 'x'.repeat(81) }],
    // Only what members use themselves: nobody asks for the right to manage users.
    ['right', { right: 'can_manage_users' }], ['right', { right: 'is_admin' }], ['right', { right: 'toString' }],
    ['other', { subject: '  ' }], ['other', 'words'],
  ];
  for (const [kind, input] of cases) assert.throws(() => parseWanted(kind, input), ValidationError, `${kind} ${JSON.stringify(input)}`);
});

test('a request and its answer read as one line', () => {
  const title = (kind: RequestKind, wanted: Record<string, unknown>) => requestTitle({ kind, wanted });
  assert.equal(title('quota', { cores: 1, storageGb: 200 }), 'Higher limit: 1 core, 200 GB storage');
  assert.equal(title('port_forward', { port: 25565, protocol: 'tcp', externalPort: null, vm: 'web-01', vmid: 100 }), 'Port forward: 25565/tcp to web-01 (100)');
  assert.equal(title('access', { what: 'vm', name: '' }), 'Access to a VM');
  assert.equal(title('right', { right: 'can_provision' }), 'Permission: create VMs from images and templates');
  assert.equal(grantedText({ kind: 'quota', granted: { storageGb: 120 } }), 'Your limit is now 120 GB storage.');
  assert.equal(grantedText({ kind: 'port_forward', granted: { address: '203.0.113.10', externalPort: 2222, protocol: 'tcp' } }), 'Reachable at 203.0.113.10:2222/tcp.');
  assert.equal(grantedText({ kind: 'right', granted: { right: 'can_provision' } }), '');
});
