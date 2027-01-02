import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { render, type Message } from './mailTemplate.ts';

const css = readFileSync(new URL('../../../aaris-tokens.css', import.meta.url), 'utf8');
const tokens = Object.fromEntries([...css.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]));

test('notice, alert and transactional mail share the portal palette and typography inline', () => {
  const cases: Message[] = [
    { title: 'News', notice: true, body: '### News\n\n[Read more](https://example.com)', reason: 'Subscribed' },
    { title: 'VM alarm', facts: [['Status', 'Offline']], url: 'https://example.com/vm', reason: 'Alarm' },
    { title: '123456 is your code', settings: false, body: 'Use 123456.', reason: 'Confirmation' },
    { title: 'Test mail', settings: false, body: 'Mail works.', reason: 'Test' },
  ];
  for (const message of cases) {
    const { html, subject, text } = render(message);
    assert.ok(html.includes('>Homelabrrr</td>'));
    for (const name of ['bg', 'surface', 'ink', 'ink-2', 'line', 'accent']) {
      assert.ok(html.includes(tokens[name]), `${message.title} needs --${name}`);
    }
    for (const font of ['font-sans', ...(message.facts ? ['font-mono'] : [])]) {
      const stack = tokens[font].replaceAll('"', "'").replaceAll(', ', ',');
      assert.ok(html.includes(`font-family:${stack}`));
    }
    assert.doesNotMatch(html, /<style|<link|<script|<img|var\(--/i);
    assert.equal(subject, `[Homelabrrr] ${message.title}`);
    assert.doesNotMatch(text, /<table|style=|bgcolor=/);
    if (message.settings === false) assert.doesNotMatch(html, /<a /);
  }
});

test('the template styles Markdown links and escapes ordinary message fields', () => {
  const { html, text } = render({
    title: 'Portal', notice: true, body: '[Settings](https://example.com/a?x=1&y=2)',
    facts: [['<label>', 'value & more']], reason: '<reason>', url: 'https://example.com/?a=1&b=2',
  });
  assert.ok(html.includes(`href="https://example.com/a?x=1&amp;y=2" style="color:${tokens['accent-text']};text-decoration:underline"`));
  assert.ok(html.includes('href="https://example.com/?a=1&#38;b=2"'));
  assert.ok(html.includes('&#60;label&#62;'));
  assert.ok(html.includes('value &#38; more'));
  assert.ok(html.includes('&#60;reason&#62;'));
  assert.ok(text.includes('Settings (https://example.com/a?x=1&y=2)\n\n<label>: value & more'));
});
