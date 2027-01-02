import test from 'node:test';
import assert from 'node:assert/strict';
import { imageType, indentLines, indentUnit, readText, saveProblem, writeText } from './fileText.js';

const bytes = (text) => new TextEncoder().encode(text);
const plain = (data) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(data);
/** Open, change as somebody would in a text field, and save. */
const edit = (content, change = (text) => text) => {
  const { text, original } = readText(bytes(content));
  return plain(writeText(change(text), original));
};

test('a file nobody changed is saved as it was, whatever its line endings', () => {
  for (const content of ['', 'a', 'a\n', 'a\nb', 'a\r\nb\r\n', '\ufeffa\r\nb', 'a\rb\r', 'a\r\nb\nc\rd', '\n\n', 'æøå € 🙂\n', '\r\n\n\r\n']) {
    assert.equal(edit(content), content, JSON.stringify(content));
  }
});

test('line endings, the final newline and the byte order mark survive a change', () => {
  assert.equal(edit('a\r\nb\r\n', (text) => `${text}c\n`), 'a\r\nb\r\nc\r\n');
  assert.equal(edit('a\r\nb', (text) => text.replace('a', 'x\ny')), 'x\r\ny\r\nb');
  assert.equal(edit('\ufeffa\n', (text) => text.replace('a', 'b')), '\ufeffb\n');
  assert.equal(edit('a', (text) => `${text}\nb\n`), 'a\nb\n');
});

test('in a file with mixed line endings only the changed lines get the usual one', () => {
  const content = 'one\ntwo\r\nthree\r\nfour\r\nfive\nsix';
  assert.equal(edit(content, (text) => text.replace('three', 'THREE\nnew')), 'one\ntwo\r\nTHREE\r\nnew\r\nfour\r\nfive\nsix');
  assert.equal(edit(content, (text) => text.replace('three\n', '')), 'one\ntwo\r\nfour\r\nfive\nsix');
  assert.equal(edit(content, (text) => `zero\n${text}`), 'zero\r\none\ntwo\r\nthree\r\nfour\r\nfive\nsix');
  assert.equal(edit(content, (text) => `${text}\n`), 'one\ntwo\r\nthree\r\nfour\r\nfive\nsix\r\n');
  assert.equal(edit('a\r\na\na\r\na', () => 'a\na'), 'a\r\na');
  assert.equal(edit(content, () => ''), '');
});

test('what is not UTF-8 text is not opened', () => {
  assert.deepEqual(readText(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 1])), { problem: 'binary' });
  assert.deepEqual(readText(new Uint8Array([0x62, 0x6c, 0xe5, 0x62])), { problem: 'encoding' }); // Latin-1
  assert.deepEqual(readText(new Uint8Array([0xff, 0xfe, 0x61, 0])), { problem: 'binary' }); // UTF-16
});

test('images are recognised by their content, SVG also by its name', () => {
  assert.equal(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]), 'notes.txt'), 'image/png');
  assert.equal(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'a.jpg'), 'image/jpeg');
  assert.equal(imageType(bytes('GIF89a'), 'a.gif'), 'image/gif');
  assert.equal(imageType(bytes('RIFF1234WEBPVP8 '), 'a.webp'), 'image/webp');
  assert.equal(imageType(bytes('RIFF1234WAVEfmt '), 'a.webp'), '');
  assert.equal(imageType(bytes('<?xml version="1.0"?>\n<svg xmlns="x">'), 'logo.svg'), 'image/svg+xml');
  assert.equal(imageType(bytes('<svg>'), 'page.html'), '');
  assert.equal(imageType(bytes('not an image'), 'a.png'), '');
});

test('Tab inserts what the file is indented with', () => {
  assert.equal(indentUnit('a:\n  b:\n    c: 1\n', 'x.yml'), '  ');
  assert.equal(indentUnit('def f():\n    return 1\n', 'x.py'), '    ');
  assert.equal(indentUnit('all:\n\tmake\n', 'Makefile'), '\t');
  assert.equal(indentUnit('/**\n * text\n */\nif (x) {\n\treturn;\n}\n', 'x.c'), '\t');
  assert.equal(indentUnit('a: 1\n', 'x.yaml'), '  ');
  assert.equal(indentUnit('', 'notes'), '\t');
});

const apply = (text, start, end, unit, back) => {
  const change = indentLines(text, start, end, unit, back);
  if (!change) return null;
  const next = text.slice(0, change.from) + change.insert + text.slice(change.to);
  return [next, next.slice(change.start, change.end), change.start];
};

test('Tab indents the selected lines instead of replacing them', () => {
  assert.deepEqual(apply('ab', 1, 1, '  '), ['a  b', '', 3]);
  assert.deepEqual(apply('a\nb\n\nc', 0, 6, '  '), ['  a\n  b\n\n  c', 'a\n  b\n\n  c', 2]);
  assert.deepEqual(apply('a\nb\nc', 0, 4, '\t'), ['\ta\n\tb\nc', 'a\n\tb\n', 1]);
});

test('Shift+Tab takes one step back, and nothing that is not indentation', () => {
  assert.deepEqual(apply('    a\n  b\nc', 0, 11, '  ', true), ['  a\nb\nc', '  a\nb\nc', 0]);
  assert.deepEqual(apply('\ta', 2, 2, '    ', true), ['a', '', 1]);
  assert.equal(apply('a', 1, 1, '  ', true), null);
});

test('a failed save says what can be done', () => {
  const problem = (code, error = 'x') => saveProblem({ response: { data: { code, error } } });
  assert.equal(problem('SFTP_DESTINATION_CHANGED').kind, 'changed');
  assert.equal(problem('SFTP_PERMISSION_DENIED').kind, 'refused');
  assert.deepEqual([problem('SSH_TIMEOUT', 'The server did not respond').kind, problem('SSH_TIMEOUT', 'The server did not respond').title], ['', 'The server did not respond']);
  assert.match(saveProblem(new Error('Network Error')).title, /reach the portal/);
});
