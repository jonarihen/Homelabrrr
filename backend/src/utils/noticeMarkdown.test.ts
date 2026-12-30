import test from 'node:test';
import assert from 'node:assert/strict';
import { renderNotice } from './noticeMarkdown.ts';

test('plain notices retain spacing, line breaks, emoji and literal angle brackets', () => {
  const body = 'Tonight <22:00> & tomorrow ⚡\n  Short outage\n\nNo action needed.';
  const { html, text } = renderNotice(body);
  assert.equal(text, body);
  assert.ok(html.includes('Tonight &lt;22:00&gt; &amp; tomorrow ⚡<br>  Short outage<br><br>No action needed.'));
  assert.deepEqual(renderNotice(''), { html: '', text: '' });
});

test('ordered and nested lists, line breaks, and link destinations survive in plain text', () => {
  const { html, text } = renderNotice('3. **One**\n1. Two\n   - [**Details**](https://example.com/a_(b)?x=1&y=2)\n\nNext\nline');
  assert.match(html, /<ol start="3">/);
  assert.ok(html.includes('<a href="https://example.com/a_(b)?x=1&amp;y=2"><strong>Details</strong></a>'));
  assert.match(html, /Next<br>\s*line/);
  assert.equal(text, '3. One\n4. Two\n  • Details (https://example.com/a_(b)?x=1&y=2)\n\nNext\nline');
});

test('only absolute web links are clickable, with no embedded HTML or images', () => {
  const { html, text } = renderNotice('<script>run()</script> [bad](javascript&#58;alert(1)) [local](//example.com) ![image](data:image/png;base64,abc) [web](http://example.com)');
  assert.doesNotMatch(html, /<script|<img|javascript|data:image/i);
  assert.deepEqual(html.match(/<a [^>]+>/g), ['<a href="http://example.com">']);
  assert.doesNotMatch(text, /javascript|data:image/i);
});
