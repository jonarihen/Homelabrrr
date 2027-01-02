// Run with:  node --test src/utils/terminalLinks.test.js   (from frontend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { findLinks, safeUrl, trimUrl } from './terminalLinks.js';

const row = (text, wrapped = false) => ({ text, wrapped, columns: Array.from(text, (_, i) => i) });
const screen = (...rows) => (y) => (rows[y] === undefined ? null : typeof rows[y] === 'string' ? row(rows[y]) : rows[y]);
const urls = (get, y, cols = 80) => findLinks(get, y, cols).map((link) => link.url);

test('an address inside a sentence loses the punctuation around it', () => {
  const line = '■ Failed to open browser for https://github.com/acme/app/issues/589: No valid browsers detected.';
  assert.deepEqual(urls(screen(line), 0, 180), ['https://github.com/acme/app/issues/589']);
  assert.equal(trimUrl('https://x.dev/a).'), 'https://x.dev/a');
  assert.equal(trimUrl('https://en.wikipedia.org/wiki/Foo_(bar)'), 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.equal(trimUrl('https://x.dev/?q=1&'), 'https://x.dev/?q=1');
  assert.deepEqual(urls(screen('see [docs](https://x.dev/a) and <https://y.dev/b> or "https://z.dev/c"'), 0), ['https://x.dev/a', 'https://y.dev/b', 'https://z.dev/c']);
});

test('the range covers exactly the address, in cells', () => {
  const [link] = findLinks(screen('go to https://x.dev/ab, ok'), 0, 80);
  assert.deepEqual([link.start, link.end], [{ x: 6, y: 0 }, { x: 21, y: 0 }]);
  // A wide character before it shifts the cells, not the text.
  const wide = { text: '✅ https://x.dev', wrapped: false, columns: [0, 2, ...Array.from({ length: 13 }, (_, i) => i + 3)] };
  assert.equal(findLinks(() => wide, 0, 80).at(-1).start.x, 3);
});

test('an address the terminal wrapped is one link, found from either row', () => {
  const get = screen('https://github.com/', row('acme/app/pull/7 done', true));
  for (const y of [0, 1]) {
    const [link] = findLinks(get, y, 19);
    assert.equal(link.url, 'https://github.com/acme/app/pull/7');
    assert.deepEqual([link.start.y, link.end], [0, { x: 14, y: 1 }]);
  }
});

test('an address a program broke across rows itself is joined at the edge', () => {
  const get = screen('  PR: https://github.com/acme/a', '  pp/pull/504', '  Next step');
  assert.deepEqual(urls(get, 0, 31), ['https://github.com/acme/app/pull/504']);
  assert.deepEqual(urls(get, 1, 31), ['https://github.com/acme/app/pull/504']);
  assert.deepEqual(urls(get, 2, 31), []);
});

test('an address broken after a slash or hyphen is one link from every row, if the next piece had no room', () => {
  const rows = ['Failed to open browser for https://github.com/', 'operators/store-app/', 'blob/1ae5780400e826e3e65a19b3c769917b9a383209/docs/', 'listening-experience.md#stopped-books: No valid', 'browsers detected.'];
  const whole = 'https://github.com/operators/store-app/blob/1ae5780400e826e3e65a19b3c769917b9a383209/docs/listening-experience.md#stopped-books';
  for (const y of [0, 1, 2, 3]) assert.deepEqual(urls(screen(...rows), y, 53), [whole], `row ${y}`);
  assert.deepEqual(urls(screen(...rows), 4, 53), []);
  // There was room for "src/", so this row starts something else.
  assert.deepEqual(urls(screen('https://x.dev/a/', 'src/index.js'), 0, 80), ['https://x.dev/a/']);
  assert.deepEqual(urls(screen('the docs are at https://x.dev/', 'and they are short'), 0, 32), ['https://x.dev/']);
});

test('the next line of a sentence is not glued to an address', () => {
  // Far from the edge: the line simply ended.
  assert.deepEqual(urls(screen('https://x.dev/a', 'b/c'), 0, 80), ['https://x.dev/a']);
  // At the edge, but the next row reads on as prose, or starts another address.
  assert.deepEqual(urls(screen('see https://x.dev/pull/504', 'and merge it when ready'), 0, 26), ['https://x.dev/pull/504']);
  assert.deepEqual(urls(screen('https://x.dev/pull/504', 'https://x.dev/pull/505'), 0, 22), ['https://x.dev/pull/504']);
});

test('frames drawn around the text end the address', () => {
  assert.deepEqual(urls(screen('│ https://x.dev/a │', '│ more           │'), 0, 19), ['https://x.dev/a']);
});

test('only web addresses may open', () => {
  assert.equal(safeUrl('https://x.dev/'), 'https://x.dev/');
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'vscode://x', '', 'x']) assert.equal(safeUrl(bad), null, bad);
});
