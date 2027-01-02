import test from 'node:test';
import assert from 'node:assert/strict';
import { browserName } from './browserName.js';

test('browsers and systems get the names people know', () => {
  const names = {
    'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0': 'Firefox on Android',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36 Edg/143.0': 'Edge on Windows',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36': 'Chrome on Linux',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1': 'Safari on iPhone',
    'curl/8.5.0': 'curl',
    '': 'Unknown browser',
  };
  for (const [text, name] of Object.entries(names)) assert.equal(browserName(text), name);
});
