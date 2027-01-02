// Finds web addresses in terminal output (pure). A row is { text, columns,
// wrapped }: `columns[i]` is the cell of `text[i]` (wide characters take two
// cells), `wrapped` says the terminal itself continued the previous row.

// Box-drawing and quote characters end an address: programs draw frames
// around text, and those are never part of the link.
const URL_CHARS = "A-Za-z0-9\\-._~:/?#\\[\\]@!$&'()*+,;=%";
const START = new RegExp(`https?://[${URL_CHARS}]+`, 'gi');
const CONTINUATION = new RegExp(`^( {0,8})([${URL_CHARS}]+)`);
const MAX_ROWS = 12;

// Punctuation after an address belongs to the sentence, and a closing bracket
// only to the address when it was opened inside it.
export function trimUrl(url) {
  let end = url.length;
  for (;;) {
    const last = url[end - 1];
    const pair = { ')': '(', ']': '[' }[last];
    if (pair) {
      const part = url.slice(0, end);
      if (part.split(last).length <= part.split(pair).length) return part;
    } else if (!last || !".,;:!?'*&".includes(last)) {
      return url.slice(0, end);
    }
    end -= 1;
  }
}

// Programs that draw their own screen break long lines themselves, so nothing
// marks the next row as a continuation. Treat it as one when the address runs
// into the right edge and the next row carries on like an address. Many break
// it earlier, after a slash or a hyphen: then the next piece up to such a place
// must not have fitted any more, or they would have put it there.
const PIECE = /^.*?(?:\/(?=[A-Za-z])|-|$)/;
function continuation(previous, next, columnCount) {
  if (!next) return null;
  if (next.wrapped) {
    const match = new RegExp(`^()([${URL_CHARS}]+)`).exec(next.text);
    return match && { offset: 0, text: match[2] };
  }
  const row = previous.text.trimEnd();
  const lastColumn = previous.columns[row.length - 1] ?? 0;
  const match = CONTINUATION.exec(next.text);
  if (!match || /^https?:/i.test(match[2])) return null;
  if (lastColumn < columnCount - 3) {
    const piece = PIECE.exec(match[2])[0];
    if (!/[/-]$/.test(row) || lastColumn + 1 + piece.length <= columnCount) return null;
  }
  const alone = next.text.trimEnd().length === match[0].length;
  // A plain word that starts a longer line is the next word of the sentence.
  if (!alone && /^[A-Za-z]+[.,;:!?)]*$/.test(match[2])) return null;
  return { offset: match[1].length, text: match[2] };
}

/** Links that cover row `y`: [{ url, start: {x, y}, end: {x, y} }], cells counted from 0, both ends included. */
export function findLinks(getRow, y, columnCount) {
  const links = [];
  for (let first = Math.max(0, y - MAX_ROWS); first <= y; first += 1) {
    const row = getRow(first);
    if (!row) continue;
    for (const match of row.text.matchAll(START)) {
      const parts = [{ y: first, offset: match.index, text: match[0], row }];
      let current = row;
      while (parts.length < MAX_ROWS) {
        const last = parts[parts.length - 1];
        // Only an address that reaches the end of its row can go on.
        if (last.offset + last.text.length < current.text.trimEnd().length) break;
        const next = getRow(last.y + 1);
        const more = continuation(current, next, columnCount);
        if (!more) break;
        parts.push({ y: last.y + 1, ...more, row: next });
        current = next;
      }
      const url = trimUrl(parts.map((part) => part.text).join(''));
      let left = url.length;
      const used = parts.filter((part) => { const keep = left > 0; part.length = Math.min(left, part.text.length); left -= part.length; return keep; });
      const end = used[used.length - 1];
      if (end.y < y || !URL.canParse(url)) continue;
      links.push({
        url,
        start: { x: row.columns[match.index], y: first },
        end: { x: end.row.columns[end.offset + end.length - 1], y: end.y },
      });
    }
  }
  return links;
}

/** Only web addresses open; a program can put anything behind a link's text. */
export function safeUrl(uri) {
  if (!URL.canParse(uri)) return null;
  return ['http:', 'https:'].includes(new URL(uri).protocol) ? uri : null;
}
