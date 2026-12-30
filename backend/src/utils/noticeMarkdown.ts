import MarkdownIt, { type Token } from 'markdown-it';

// The portal inserts this HTML as-is. Start with text only and opt into a small
// set of rules. In particular, never accept raw HTML, images or automatic links.
const md = new MarkdownIt('zero', { html: false, breaks: true })
  .enable(['heading', 'list', 'emphasis', 'link', 'newline', 'escape']);

// Parse rejected links too, so both versions keep the label without the target.
const normalize = md.normalizeLink;
md.normalizeLink = (url) => /^https?:\/\//i.test(url) && URL.canParse(url) ? normalize(url) : '';

function inlineText(children: Token[]) {
  let href = '';
  let text = '';
  for (const token of children) {
    if (token.type === 'link_open') {
      href = String(token.attrGet('href') || '');
      token.hidden = !href;
    } else if (token.type === 'link_close') {
      token.hidden = !href;
      if (href) text += ` (${href})`;
    } else if (token.type === 'softbreak' || token.type === 'hardbreak') {
      text += '\n';
    } else {
      text += token.content;
    }
  }
  return text;
}

function noticeText(body: string, tokens: Token[]) {
  // Put text and list markers on their source lines so blank lines survive.
  // Ordered lists count from the first item's number, even for "1. 1. 1.".
  const lines = body.split(/\r\n?|\n/).fill('');
  const numbers: number[] = [];
  for (const token of tokens) {
    if (token.type === 'ordered_list_open') numbers.push(Number(token.attrGet('start') ?? 1));
    if (token.type === 'ordered_list_close') numbers.pop();
    if (!token.map) continue;
    const start = token.map[0];
    if (token.type === 'list_item_open') {
      const marker = token.info ? `${numbers[numbers.length - 1]++}.` : '•';
      lines[start] += ' '.repeat(token.level - 1) + marker + ' ';
    }
    if (token.type === 'inline') {
      const content = inlineText(token.children || []);
      content.split('\n').forEach((line, i) => { lines[start + i] += line; });
    }
  }
  return lines.join('\n');
}

export function renderNotice(body: string) {
  const tokens = md.parse(body, {});
  const formatted = tokens.some(t => t.type === 'heading_open' || t.type === 'list_item_open'
    || t.children?.some(child => child.nesting !== 0));
  if (!formatted) {
    // Preserve spacing, including indented lines in old plain-text notices.
    const escaped = md.utils.escapeHtml(body).replace(/\r\n?|\n/g, '<br>');
    return { html: body ? `<p style="white-space:pre-wrap">${escaped}</p>` : '', text: body };
  }

  // The text pass also hides rejected links on the tokens used for HTML.
  const text = noticeText(body, tokens);
  return { html: md.renderer.render(tokens, md.options, {}), text };
}
