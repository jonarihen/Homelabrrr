import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { installGuide } from './installApp.js';

const file = (name) => readFileSync(new URL(`../../public/${name}`, import.meta.url));

test('the instructions follow the browser', () => {
  assert.equal(installGuide('Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0'), 'firefox');
  assert.equal(installGuide('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36'), 'chrome');
  assert.equal(installGuide('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15'), 'ios');
  assert.equal(installGuide('Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0'), 'other');
});

// Firefox for Android offers a plain bookmark instead of an app unless the
// manifest has a name, a display mode and an icon of 192 px or more.
test('the manifest is one that Firefox and Chrome install as an app', () => {
  const manifest = JSON.parse(file('manifest.webmanifest'));
  assert.ok(manifest.name && manifest.short_name.length <= 12);
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  const purposes = manifest.icons.filter(({ sizes }) => parseInt(sizes, 10) >= 192).map(({ purpose }) => purpose);
  assert.ok(purposes.includes('any') && purposes.includes('maskable'));
  for (const { src, sizes } of [...manifest.icons, ...manifest.shortcuts.flatMap(({ icons }) => icons)]) {
    const png = file(src.slice(1));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
  }
  const page = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(page, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(page, /interactive-widget=resizes-content/);
});

test('the service worker only steps in for pages that cannot be loaded', async () => {
  const handlers = {};
  const reply = async (request, online) => {
    let answer = null;
    vm.runInNewContext(String(file('sw.js')), {
      URL, Request, Promise, self: { addEventListener: (type, handler) => { handlers[type] = handler; } },
      fetch: async () => { if (!online) throw new Error('offline'); return 'from the server'; },
      caches: { match: async (path) => path },
    });
    handlers.fetch({ request: { url: 'https://lab.example.com/ssh', mode: 'navigate', ...request }, respondWith: (value) => { answer = value; } });
    return answer;
  };
  assert.equal(await reply({}, true), 'from the server');
  assert.equal(await reply({}, false), '/offline.html');
  assert.equal(await reply({ url: 'https://lab.example.com/api/auth/me' }, false), null);
  assert.equal(await reply({ mode: 'cors' }, false), null);
});
