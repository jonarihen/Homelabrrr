import test from 'node:test';
import assert from 'node:assert/strict';
import { describeServices, ownServices, servicePorts } from './services.js';

test('own service objects come first, without the common ones and those of port forwards', () => {
  const offered = ownServices([
    { name: 'FTP', category: 'File Access' },
    { name: 'SSH', category: 'Remote Access' },
    { name: 'postgres', category: '' },
    { name: 'VMM-PF-TCP-80-web', category: '', managed: true },
    { name: 'minecraft' },
  ]);
  assert.deepEqual(offered.map((o) => o.name), ['minecraft', 'postgres', 'FTP']);
});

test('ports are described by protocol', () => {
  assert.equal(servicePorts({ protocol: 'TCP/UDP/SCTP', tcpPortrange: '5432' }), 'TCP 5432');
  assert.equal(servicePorts({ tcpPortrange: '53', udpPortrange: '53' }), 'TCP 53, UDP 53');
  assert.equal(servicePorts({ protocol: 'ICMP' }), 'ICMP');
});

test('services read well in the middle of a sentence', () => {
  assert.equal(describeServices([]), 'all traffic');
  assert.equal(describeServices(['ALL']), 'all traffic');
  assert.equal(describeServices(['ALL_TCP', 'postgres']), 'all TCP and postgres');
  assert.equal(describeServices(['HTTPS', 'SSH', 'PING']), 'HTTPS, SSH, and Ping');
});
