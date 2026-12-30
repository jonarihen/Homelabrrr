import test from 'node:test';
import assert from 'node:assert/strict';
import { cycle, moveItem, removeServer, showServer } from './workspaceLayout.js';
import { restoreTabs, terminalLayout } from './workspaceTerminals.js';

const one = { id: 1, selected: 0, tabs: [{ kind: 'shell' }], identity: null, color: '#818cf8', label: 'Test' };
const initial = { active: 1, servers: [one] };

test('pane focus and pane order survive reordering the sidebar', () => {
  const pair = showServer(initial, 2, true);
  assert.deepEqual(pair.split, [1, 2]);
  const focused = showServer(pair, 1);
  assert.deepEqual(focused.split, [1, 2]);
  assert.equal(focused.active, 1);
  const servers = moveItem(focused.servers, 1, 1);
  assert.equal(servers[1], one);
  assert.deepEqual(focused.servers.map((s) => s.id), [1, 2]);
  const third = showServer({ ...focused, servers }, 3);
  assert.deepEqual(third.split, [3, 2]);
  assert.equal(third.active, 3);
  assert.equal(third.servers[1], one);
  const closed = removeServer(third, 3, new Set([1, 2, 3]));
  assert.equal(closed.active, 2);
  assert.equal(closed.split, undefined);
  assert.equal(showServer(initial, 1), initial);
});

test('server and tab navigation wraps while drag targets stay within their group', () => {
  assert.equal(cycle([1, 2], 1, -1), 2);
  assert.equal(cycle([1, 2], 2, 1), 1);
  assert.equal(moveItem(initial.servers, 999, 0), initial.servers);
  assert.equal(moveItem(initial.servers, 1, -1), initial.servers);
});

test('closing a pane on a phone does not launch a saved desktop companion', () => {
  const pair = showServer(initial, 2, true);
  const closed = removeServer(pair, 2, new Set([2]));
  assert.equal(closed.active, null);
  assert.deepEqual(closed.servers, [one]);
});

test('a dragged shell retains its number and selection ahead of the login shell', () => {
  const { tabs } = restoreTabs({ tabs: [{ kind: 'shell' }, { kind: 'shell' }], selected: 1 });
  const reordered = moveItem(tabs, tabs[1].id, 0);
  const saved = terminalLayout(reordered, tabs[1].id, null);
  const next = restoreTabs(saved);
  assert.deepEqual(next.tabs.map((t) => t.title), ['Shell 2', 'Shell']);
  assert.equal(next.tabs[1].id, 'main');
  assert.equal(next.view, next.tabs[0].id);
});
