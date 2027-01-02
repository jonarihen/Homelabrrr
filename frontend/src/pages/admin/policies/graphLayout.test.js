import test from 'node:test';
import assert from 'node:assert/strict';
import { NODE_HEIGHT, NODE_WIDTH, buildLineModels, buildNodePositions, meshHeight } from './graphLayout.js';

const vlan = (tag) => ({ tag, name: `net-${tag}` });
const rule = (policyid, a, b, service = ['ALL'], action = 'accept') => ({ policyid, srcVlan: vlan(a), dstVlan: vlan(b), service, action });

test('a line says whether its rule allows everything, some of it, or blocks', () => {
  const positions = { 10: { x: 100, y: 100 }, 20: { x: 600, y: 100 } };
  const lines = buildLineModels([rule(1, 10, 20), rule(2, 10, 20, ['SSH']), rule(3, 10, 20, ['ALL'], 'deny')], positions, null);
  assert.deepEqual(lines.map((line) => line.kind), ['all', 'some', 'blocked']);
});

test('the two directions between a pair do not cover each other, and point their way', () => {
  const positions = { 10: { x: 100, y: 100 }, 20: { x: 600, y: 100 } };
  const [there, back] = buildLineModels([rule(1, 10, 20), rule(2, 20, 10)], positions, null);
  assert.ok(Math.abs(there.arrow.y - back.arrow.y) > 20, `${there.arrow.y} and ${back.arrow.y}`);
  assert.ok(Math.abs(there.arrow.angle) < 20);
  assert.ok(Math.abs(back.arrow.angle) > 160);
});

test('an arrow stands where no network covers it', () => {
  // The middle of the line is under the lower one.
  const positions = { 10: { x: 100, y: 100 }, 20: { x: 160, y: 200 } };
  const [{ arrow }] = buildLineModels([rule(1, 10, 20)], positions, null);
  for (const { x, y } of Object.values(positions)) assert.ok(Math.abs(arrow.x - x) >= NODE_WIDTH / 2 || Math.abs(arrow.y - y) >= NODE_HEIGHT / 2);
});

test('many networks get a higher map, and none lies on another', () => {
  for (const [count, width] of [[3, 640], [12, 640], [30, 640], [40, 1400]]) {
    const vlans = Array.from({ length: count }, (_, i) => vlan(10 + i));
    const policies = vlans.slice(1).map((v, i) => rule(i, 10, v.tag));
    for (const source of [null, 10]) {
      const at = Object.entries(buildNodePositions(vlans, policies, source, width, meshHeight(count, width)));
      for (const [tag, a] of at) for (const [other, b] of at) {
        assert.ok(tag === other || Math.abs(a.x - b.x) >= NODE_WIDTH || Math.abs(a.y - b.y) >= NODE_HEIGHT, `${count} at ${width}, from ${source}: ${tag} on ${other}`);
      }
    }
  }
});
