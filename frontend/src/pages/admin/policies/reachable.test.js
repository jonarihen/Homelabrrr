import test from 'node:test';
import assert from 'node:assert/strict';
import { reachFrom } from './reachable.js';

const vlan = (tag, name) => ({ tag, name });
const [servers, lab, iot, dmz] = [vlan(10, 'servers'), vlan(20, 'lab'), vlan(30, 'iot'), vlan(40, 'dmz')];
const policy = (policyid, src, dst, extra = {}) => ({ policyid, srcVlan: src, dstVlan: dst, isInternet: false, dstintf: dst ? `vl${dst.tag}` : '', ...extra });

test('a source lists the internet, then what it reaches, then the rest', () => {
  const policies = [
    policy(1, servers, lab),
    policy(2, lab, servers),
    policy(3, servers, null, { isInternet: true }),
    policy(4, servers, null, { dstintf: 'vpn-office' }),
  ];
  const rows = reachFrom(servers, [servers, lab, iot, dmz], policies);
  assert.deepEqual(rows.map((r) => [r.name, r.policies.map((p) => p.policyid), !!r.vlan]), [
    ['Internet', [3], false],
    ['lab', [1], true],
    ['vpn-office', [4], false],
    ['dmz', [], true],
    ['iot', [], true],
  ]);
});

test('without any policy every network is still offered', () => {
  assert.deepEqual(reachFrom(lab, [servers, lab], []).map((r) => [r.key, r.policies.length]), [['internet', 0], ['vlan-10', 0]]);
});
