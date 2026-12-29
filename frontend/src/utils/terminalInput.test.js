// Run with:  node --test src/utils/terminalInput.test.js   (from frontend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { clipboardFromOsc52, clipboardShortcut, isNanoTitle, wheelKeys, wheelLines } from './terminalInput.js';

test('one mouse notch scrolls the chosen number of lines in every browser', () => {
  assert.equal(wheelLines({ deltaY: 100, deltaMode: 0 }, 3).lines, 3); // Chrome
  assert.equal(wheelLines({ deltaY: 3, deltaMode: 1 }, 3).lines, 3); // Firefox
  assert.equal(wheelLines({ deltaY: -120, deltaMode: 0 }, 5).lines, -6);
  assert.equal(wheelLines({ deltaY: 1, deltaMode: 2 }, 3).lines, 9);
});

test('small trackpad steps add up, and turning around starts afresh', () => {
  let carried = 0; let total = 0;
  for (let i = 0; i < 25; i += 1) { const step = wheelLines({ deltaY: 4, deltaMode: 0 }, 3, carried); carried = step.carried; total += step.lines; }
  assert.ok(total === 3 || total === 2, String(total));
  assert.equal(wheelLines({ deltaY: -10, deltaMode: 0 }, 3, 0.9).lines, 0);
  assert.ok(wheelLines({ deltaY: -10, deltaMode: 0 }, 3, 0.9).carried < 0);
});

test('the wheel becomes the keys that scroll the program at hand', () => {
  assert.equal(wheelKeys(2), '\x1b[B\x1b[B');
  assert.equal(wheelKeys(-1, { applicationCursor: true }), '\x1bOA');
  assert.equal(wheelKeys(3, { nano: true, applicationCursor: true }), '\x1b[1;3B'.repeat(3));
  assert.equal(wheelKeys(-3, { mode: 'pages', nano: true }), '\x1b[5~');
  assert.equal(wheelKeys(3, { mode: 'off' }), '');
  assert.equal(wheelKeys(0), '');
  assert.equal(wheelKeys(9999).length, 150);
});

test('nano is recognised by its title bar only', () => {
  assert.ok(isNanoTitle('  GNU nano 7.2            docker-compose.yml'));
  assert.ok(isNanoTitle('GNU nano 2.9.3'));
  for (const other of ['', undefined, '# how to use GNU nano 7', 'nanometer 5', 'vim']) assert.ok(!isNanoTitle(other), String(other));
});

const press = (key, mods = {}) => ({ type: 'keydown', key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });
test('copy and paste keys leave Ctrl+C alone unless text is selected', () => {
  const on = { enabled: true, mac: false, hasSelection: false };
  const selected = { ...on, hasSelection: true };
  assert.equal(clipboardShortcut(press('c', { ctrlKey: true }), on), null);
  assert.equal(clipboardShortcut(press('c', { ctrlKey: true }), selected), 'copy');
  assert.equal(clipboardShortcut(press('v', { ctrlKey: true }), on), 'paste');
  assert.equal(clipboardShortcut(press('V', { ctrlKey: true, shiftKey: true }), { ...on, enabled: false }), 'paste');
  assert.equal(clipboardShortcut(press('c', { ctrlKey: true }), { ...selected, enabled: false }), null);
  assert.equal(clipboardShortcut(press('Insert', { shiftKey: true }), on), 'paste');
  assert.equal(clipboardShortcut(press('Insert', { ctrlKey: true }), selected), 'copy');
  assert.equal(clipboardShortcut(press('v', { ctrlKey: true, altKey: true }), on), null);
  assert.equal(clipboardShortcut(press('v', { metaKey: true }), { ...on, mac: true }), null);
  assert.equal(clipboardShortcut({ ...press('v', { ctrlKey: true }), type: 'keyup' }, on), null);
});

test('programs can set the clipboard but never read it', () => {
  const b64 = (text) => Buffer.from(text).toString('base64');
  assert.equal(clipboardFromOsc52(`c;${b64('https://x.dev/å')}`), 'https://x.dev/å');
  assert.equal(clipboardFromOsc52(`;${b64('hi')}`), 'hi');
  for (const no of ['c;?', 'c;', 'c', 'c;%%%', `c;${Buffer.from([0xff, 0xfe]).toString('base64')}`]) assert.equal(clipboardFromOsc52(no), null, no);
});
