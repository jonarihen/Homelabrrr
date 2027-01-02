import test from 'node:test';
import assert from 'node:assert/strict';
import { heldModifiers, keySequence, modifyText, nextModifier, releaseOnce } from './touchKeys.js';

test('named keys send what a terminal expects', () => {
  assert.equal(keySequence('up'), '\x1b[A');
  assert.equal(keySequence('up', {}, true), '\x1bOA');
  assert.equal(keySequence('left', { ctrl: true }, true), '\x1b[1;5D');
  assert.equal(keySequence('left', { shift: true }, true), '\x1b[1;2D');
  assert.equal(keySequence('home'), '\x1b[H');
  assert.equal(keySequence('pageup'), '\x1b[5~');
  assert.equal(keySequence('delete', { alt: true }), '\x1b[3;3~');
  assert.equal(keySequence('f1'), '\x1bOP');
  assert.equal(keySequence('f10'), '\x1b[21~');
  assert.equal(keySequence('tab'), '\t');
  assert.equal(keySequence('tab', { shift: true }), '\x1b[Z');
  assert.equal(keySequence('escape', { alt: true }), '\x1b\x1b');
  assert.equal(keySequence('nonsense'), '');
});

test('a held modifier changes the typed character, and only the first', () => {
  assert.equal(modifyText('c', { ctrl: true }), '\x03');
  assert.equal(modifyText('C', { ctrl: true }), '\x03');
  assert.equal(modifyText('[', { ctrl: true }), '\x1b');
  assert.equal(modifyText(' ', { ctrl: true }), '\0');
  assert.equal(modifyText('/', { ctrl: true }), '\x1f');
  assert.equal(modifyText('1', { ctrl: true }), '1');
  assert.equal(modifyText('b', { alt: true }), '\x1bb');
  assert.equal(modifyText('x', { ctrl: true, alt: true }), '\x1b\x18');
  assert.equal(modifyText('ab', { ctrl: true }), '\x01b');
  assert.equal(modifyText('é', { ctrl: true }), 'é');
  assert.equal(modifyText('ls', {}), 'ls');
  assert.equal(modifyText('ab', { shift: true }), 'Ab');
  assert.equal(modifyText('c', { ctrl: true, shift: true }), '\x03');
  assert.equal(modifyText('', { ctrl: true }), '');
});

test('Shift+Enter is a new line for programs that know one, Alt+Enter goes as it is', () => {
  assert.equal(modifyText('\r', { shift: true }), '\n');
  assert.equal(modifyText('\r', { alt: true }), '\x1b\r');
  assert.equal(modifyText('\r', { alt: true, shift: true }), '\x1b\r');
  assert.equal(modifyText('\r', { ctrl: true }), '\r');
});

test('a modifier holds for one key, or until it is tapped again when locked', () => {
  assert.deepEqual(['off', 'once', 'lock', undefined].map(nextModifier), ['once', 'lock', 'off', 'once']);
  assert.deepEqual(heldModifiers({ ctrl: 'once', alt: 'off' }), { ctrl: true, alt: false });
  assert.deepEqual(releaseOnce({ ctrl: 'once', alt: 'lock' }), { ctrl: 'off', alt: 'lock' });
  const locked = { ctrl: 'lock', alt: 'off' };
  assert.equal(releaseOnce(locked), locked);
});
