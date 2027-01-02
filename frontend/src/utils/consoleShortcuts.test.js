import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYS_FOR, SHORTCUTS, consoleShortcut } from './consoleShortcuts.js';

const press = (key, more) => consoleShortcut({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, isComposing: false, key, code: `Key${key.toUpperCase()}`, ...more });

test('only Alt and Shift with a letter is ours, by letter on every layout', () => {
  assert.equal(press('S'), 'split');
  assert.equal(press('s'), 'split'); // with Caps Lock
  assert.equal(press('S', { code: 'KeyO' }), 'split'); // Dvorak
  assert.equal(press('Í', { code: 'KeyS' }), 'split'); // a Mac
  for (const more of [{ shiftKey: false }, { altKey: false }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }]) assert.equal(press('S', more), '');
  assert.equal(press('Z'), '');
  assert.equal(press('ArrowLeft', { code: 'ArrowLeft' }), ''); // moves a tab
});

test('the list names every shortcut once', () => {
  const listed = SHORTCUTS.flatMap(({ keys }) => keys.map(([, combination]) => combination));
  for (const combination of Object.values(KEYS_FOR)) assert.equal(listed.filter((item) => item === combination).length, 1, combination);
  for (const combination of ['Ctrl + K', 'Ctrl + Shift + F', 'Ctrl + Shift + ← / →']) assert.ok(listed.includes(combination), combination);
});
