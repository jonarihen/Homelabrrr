import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceLayout } from './sshWorkspace.ts';

const shell = { kind: 'shell' };
const first = { id: 1, selected: 0, tabs: [shell], identity: null };
const second = { ...first, id: 2, label: 'Staging', color: '#14b8a6', tabs: [{ ...shell, number: 2 }, shell] };
const layout = { active: 1, split: [2, 1], servers: [first, second] };

test('workspace layouts retain only safe presentation fields and preserve older layouts', () => {
  const legacy = { active: 1, servers: [first] };
  assert.deepEqual(workspaceLayout(legacy), legacy);
  const input = { ...layout, activity: true, servers: [first, { ...second, token: 'private', unread: 2 }] };
  assert.deepEqual(workspaceLayout(input), layout);
});

test('split panes are distinct members of the layout and include its active server', () => {
  for (const split of [null, [], [1], [1, 1], [1, 3], [1, '2'], [1, 2, 3]]) {
    assert.throws(() => workspaceLayout({ ...layout, split }), /Split view/);
  }
  assert.throws(() => workspaceLayout({ ...layout, active: null }), /Split view/);
});

test('the divider of a split has bounds, and two halves need no mention', () => {
  assert.deepEqual(workspaceLayout({ ...layout, ratio: 35 }), { ...layout, ratio: 35 });
  assert.deepEqual(workspaceLayout({ ...layout, ratio: 50 }), layout);
  for (const ratio of [0, 19, 81, 33.3, '40', null, {}]) assert.throws(() => workspaceLayout({ ...layout, ratio }), /split position/);
  // Without a split there is nothing to divide.
  assert.deepEqual(workspaceLayout({ active: 1, servers: [first], ratio: 35 }), { active: 1, servers: [first] });
});

test('workspace colors, labels and shell numbers are bounded', () => {
  for (const invalid of [{ color: 'red' }, { color: '#abcd12;' }, { label: 42 }, { label: 'a\nb' },
    { label: 'x'.repeat(25) }, { tabs: [{ ...shell, number: -1 }] }, { tabs: [second.tabs[0], second.tabs[0]] }]) {
    assert.throws(() => workspaceLayout({ ...layout, servers: [first, { ...second, ...invalid }] }), /Invalid/);
  }
});
