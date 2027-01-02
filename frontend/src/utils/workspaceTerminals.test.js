import test from 'node:test';
import assert from 'node:assert/strict';
import { MAIN, resolveSessions, restoreTabs, terminalLayout } from './workspaceTerminals.js';

test('workspace terminals round-trip in order without credentials, data or channel IDs', () => {
  const tabs = [MAIN, { id: 't7', kind: 'tmux', session: '$5', title: 'work', output: 'private' }, { id: 't9', kind: 'shell', title: 'Shell 2' }];
  const saved = terminalLayout(tabs, 't7', 'account');
  assert.deepEqual(saved, { selected: 1, identity: 'account', tabs: [{ kind: 'shell' }, { kind: 'tmux', name: 'work' }, { kind: 'shell' }] });
  const restored = restoreTabs(saved);
  assert.equal(restored.tabs[0], MAIN);
  assert.equal(restored.tabs[1].id, restored.view);
  assert.equal(restored.tabs[1].session, undefined);
  assert.equal(restored.tabs[2].title, 'Shell 2');
});

test('only shells that were open before count as renewed', () => {
  const tabs = [{ kind: 'shell' }, { kind: 'tmux', name: 'work' }, { kind: 'shell', number: 2 }];
  assert.deepEqual(restoreTabs({ identity: 'account', selected: 0, tabs }).renewed, ['main', 'saved2']);
  // Added to the workspace but never signed in to.
  assert.deepEqual(restoreTabs({ selected: 0, tabs: [{ kind: 'shell' }] }).renewed, []);
  // The login shell had been closed: the one that opens anyway replaces nothing.
  assert.deepEqual(restoreTabs({ identity: 'account', selected: 0, tabs: [{ kind: 'tmux', name: 'work' }] }).renewed, []);
  assert.deepEqual(restoreTabs(undefined).renewed, []);
});

test('each server resolves names against its own current tmux list, never an old numeric ID', () => {
  const tabs = [{ id: 't3', kind: 'tmux', title: 'logs', session: '$0' }];
  const list = [{ name: 'other', id: '$0' }, { name: 'logs', id: '$7' }];
  assert.equal(resolveSessions(tabs, list, true)[0].session, '$7');
  assert.equal(resolveSessions(tabs, [{ name: 'logs', id: '$8' }], true)[0].session, '$8');
  assert.equal(resolveSessions(tabs, [list[0]], false)[0].session, null);
  assert.equal(resolveSessions(tabs, [...list, { name: 'logs', id: '$9' }], true)[0].session, null);
});

test('a session saved after exiting the initial shell keeps its focus', () => {
  const restored = restoreTabs({ tabs: [{ kind: 'tmux', name: 'work' }], selected: 0 });
  assert.equal(restored.tabs[0], MAIN);
  assert.equal(restored.tabs[1].id, restored.view);
});
