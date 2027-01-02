import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SERVERS, cycle, moveItem, removeServer, resizeSplit, showServer, swapSides, takeOver, freeName, hasRoom } from './workspaceLayout.js';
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

test('the divider moves within bounds, and the middle is the layout of before', () => {
  const pair = showServer(initial, 2, true);
  const wide = resizeSplit(pair, 70.4);
  assert.equal(wide.ratio, 70);
  assert.equal(resizeSplit(wide, 70), wide);
  assert.equal(resizeSplit(wide, 99).ratio, 80);
  assert.deepEqual(resizeSplit(wide, 50), pair);
  assert.equal(resizeSplit(initial, 70), initial);
  // Another server in a pane leaves the divider alone, one server alone has none.
  assert.equal(showServer(wide, 3).ratio, 70);
  assert.equal('ratio' in removeServer(wide, 2, new Set([1, 2])), false);
});

test('swapping the sides takes the widths along', () => {
  const pair = resizeSplit(showServer(initial, 2, true), 70);
  const swapped = swapSides(pair);
  assert.deepEqual([swapped.split, swapped.ratio, swapped.active], [[2, 1], 30, 2]);
  assert.deepEqual(swapSides(swapped), pair);
  assert.equal(swapSides(initial), initial);
});

test('servers added in another tab join, and nothing else of that layout does', () => {
  const two = showServer(initial, 2);
  const three = { ...showServer(two, 3), servers: [{ ...one, label: 'Theirs' }, ...showServer(two, 3).servers.slice(1)] };
  const mine = showServer({ ...two, servers: [{ ...one, label: 'Mine' }, two.servers[1]] }, 1);
  const joined = takeOver(mine, two, three);
  assert.deepEqual(joined.servers.map((s) => [s.id, s.label]), [[1, 'Mine'], [2, undefined], [3, undefined]]);
  assert.equal(joined.active, 1);
  // Closed here, or closed there: what this tab shows counts.
  assert.deepEqual(takeOver(removeServer(two, 2, new Set([1])), two, three).servers.map((s) => s.id), [1, 3]);
  assert.equal(takeOver(two, two, initial), two);
  const full = { active: null, servers: Array.from({ length: MAX_SERVERS }, (_, i) => ({ ...one, id: 100 + i })) };
  assert.equal(takeOver(full, full, three), full);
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

test('a full workspace has room only for what is in it, and the next one gets a free name', () => {
  const full = { active: 1, servers: Array.from({ length: MAX_SERVERS }, (_, i) => ({ id: i + 1 })) };
  assert.deepEqual([hasRoom(full, 3), hasRoom(full, 99), hasRoom({ servers: [] }, 99)], [true, false, true]);
  assert.equal(freeName('Quick access', []), 'Quick access');
  assert.equal(freeName('Quick access', [{ name: 'quick access' }, { name: 'Quick access 2' }]), 'Quick access 3');
});
