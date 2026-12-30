import test from 'node:test';
import assert from 'node:assert/strict';
import { keysymOf, pressInVnc } from './vncPaste.js';

test('keys of the phone key bar reach the VM as X11 keysyms', () => {
  assert.deepEqual(['a', '/', 'escape', 'up', 'f1', 'f12', 'delete'].map(keysymOf), [0x61, 0x2f, 0xff1b, 0xff52, 0xffbe, 0xffc9, 0xffff]);
  assert.equal(keysymOf('€'), 0x010020ac);
  assert.equal(keysymOf('nonsense'), null);
});

test('modifiers are held around the key and always let go', () => {
  const sent = [];
  const rfb = { sendKey: (keysym, _code, down) => sent.push([keysym, down]) };
  pressInVnc(rfb, 'c', { ctrl: true, alt: false, shift: true });
  assert.deepEqual(sent, [[0xffe3, true], [0xffe1, true], [0x63, undefined], [0xffe1, false], [0xffe3, false]]);
  pressInVnc(rfb, 'nonsense', { ctrl: true });
  pressInVnc(null, 'c');
  assert.equal(sent.length, 5);
});
