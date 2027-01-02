import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_KEYS, KEYS, keyBar, placeKey } from './keyBar.js';
import { keySequence, modifyText } from './touchKeys.js';

const at = (id) => DEFAULT_KEYS.indexOf(id);

test('every key is on the bar or behind it, once, and sends something', () => {
  const { bar, rest } = keyBar(DEFAULT_KEYS);
  assert.equal(bar.length, 16);
  assert.ok(bar.every(Boolean));
  assert.deepEqual([...bar, ...rest].map((key) => key.id).sort(), KEYS.map((key) => key.id).sort());
  assert.equal(new Set(KEYS.map((key) => key.name)).size, KEYS.length);
  for (const { id, send, held = {} } of KEYS) {
    if (id.startsWith('+')) continue;
    assert.ok(send.length === 1 ? modifyText(send, held) : keySequence(send, held), id);
  }
  // What used to take a long way: F-keys and the keys of nano.
  for (const id of ['f1', 'f12', 'ctrl+o', 'ctrl+x', '+alt']) assert.ok(rest.some((key) => key.id === id), id);
});

test('a key takes a place, and one that is on the bar trades with it', () => {
  const placed = placeKey(DEFAULT_KEYS, at('|'), 'ctrl+o');
  assert.equal(placed[at('|')], 'ctrl+o');
  assert.equal(placed.length, 16);
  assert.ok(!placed.includes('|'));
  const swapped = placeKey(DEFAULT_KEYS, at('escape'), 'right');
  assert.deepEqual([swapped[at('escape')], swapped[at('right')]], ['right', 'escape']);
  assert.equal(placeKey(DEFAULT_KEYS, 0, 'escape'), DEFAULT_KEYS);
});

test('the way to the other keys can move but not go away', () => {
  assert.equal(placeKey(DEFAULT_KEYS, at('+more'), 'f1'), DEFAULT_KEYS);
  assert.equal(placeKey(DEFAULT_KEYS, at('+more'), 'tab')[at('tab')], '+more');
});

test('a screen without saved commands gets the next key instead', () => {
  const { bar, rest } = keyBar(DEFAULT_KEYS, '+commands');
  assert.equal(bar[at('+commands')].id, '+alt');
  assert.ok(![...bar, ...rest].some((key) => key.id === '+commands'));
  assert.equal(rest.some((key) => key.id === '+alt'), false);
});
