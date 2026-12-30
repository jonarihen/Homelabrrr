import test from 'node:test';
import assert from 'node:assert/strict';
import { FILLER, needsRefill, typedKeys } from './touchTyping.js';

const type = (...values) => values.slice(1).map((value, i) => typedKeys(FILLER + values[i], FILLER + value)).join('|');

test('every letter of a composed word is typed at once', () => {
  assert.equal(type('', 'd', 'do', 'doc'), 'd|o|c');
  assert.equal(type('doc', 'doc '), ' ');
});

test('a picked suggestion or a correction replaces what was typed', () => {
  assert.equal(type('dokc', 'docker '), '\x7f\x7fcker ');
  assert.equal(type('teh', 'the'), '\x7f\x7fhe');
  assert.equal(type('ls -la', 'ls -a'), '\x7f\x7fa');
  assert.equal(type('', 'systemctl '), 'systemctl '); // one swipe
});

test('Backspace deletes characters, also when nothing was typed here before', () => {
  assert.equal(type('ab', 'a'), '\x7f');
  assert.equal(type('ab cd', ''), '\x7f'.repeat(5));
  assert.equal(typedKeys(FILLER, FILLER.slice(0, -1)), '\x7f');
  assert.equal(type('a🙂', 'a'), '\x7f'); // one character, two code units
});

test('two spaces stay two spaces, and a new line is Enter', () => {
  assert.equal(type('ls ', 'ls. '), ' ');
  assert.equal(type('ls', 'ls\n'), '\r');
  assert.equal(type('', 'a\r\nb\n'), 'a\rb\r');
  assert.equal(type('same', 'same'), '');
});

test('the field starts over when it runs empty or gets long', () => {
  assert.equal(needsRefill(FILLER), false);
  assert.equal(needsRefill(FILLER.slice(0, 5)), true);
  assert.equal(needsRefill(FILLER + 'x'.repeat(1000)), true);
});
