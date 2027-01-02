// A file in the editor: is it text, and back to the same bytes (pure).

export const MAX_TEXT_BYTES = 1024 * 1024;
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

const startsWith = (bytes, ...start) => start.every((byte, i) => byte === null || bytes[i] === byte);
const SIGNATURES = [
  ['image/png', 0x89, 0x50, 0x4e, 0x47],
  ['image/jpeg', 0xff, 0xd8, 0xff],
  ['image/gif', 0x47, 0x49, 0x46, 0x38],
  ['image/webp', 0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50],
];
/** Only says how much to fetch. What a file is, its content decides. */
export const looksLikeImage = (name) => /\.(png|jpe?g|gif|webp|svg)$/i.test(name);

/** The type of an image the browser can show, or ''. */
export function imageType(bytes, name) {
  const found = SIGNATURES.find(([, ...start]) => startsWith(bytes, ...start));
  if (found) return found[0];
  return /\.svg$/i.test(name) && /<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 64 * 1024))) ? 'image/svg+xml' : '';
}

const BOM = '\ufeff';
const BREAK = /\r\n|\r|\n/;

/**
 * { text, original } for a text file, or { problem } with 'binary' or 'encoding'.
 * `text` has plain line feeds, because a text field turns every line ending into
 * one; `original` is what writeText() needs to put the old ones back.
 */
export function readText(bytes) {
  if (bytes.includes(0)) return { problem: 'binary' };
  let content;
  try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return { problem: 'encoding' }; }
  const bom = content.startsWith(BOM);
  if (bom) content = content.slice(1);
  const lines = content.split(BREAK);
  return { text: lines.join('\n'), original: { bom, lines, breaks: content.match(new RegExp(BREAK, 'g')) || [] } };
}

/** The bytes to save. Lines nobody touched keep their own line ending, new ones get the usual one. */
export function writeText(text, { bom, lines, breaks }) {
  const kinds = new Map();
  for (const kind of breaks) kinds.set(kind, (kinds.get(kind) || 0) + 1);
  const usual = [...kinds].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '\n';
  let content = text;
  if (kinds.size > 1) {
    const now = text.split('\n');
    const most = Math.min(now.length, lines.length);
    let before = 0;
    while (before < most && now[before] === lines[before]) before += 1;
    let after = 0;
    while (after < most - before && now.at(-1 - after) === lines.at(-1 - after)) after += 1;
    const shift = lines.length - now.length;
    content = now.map((line, i) => {
      if (i === now.length - 1) return line;
      if (i < before) return line + (breaks[i] ?? usual);
      return line + (i >= now.length - after ? breaks[i + shift] : usual);
    }).join('');
  } else if (usual !== '\n') content = text.replaceAll('\n', usual);
  return new TextEncoder().encode((bom ? BOM : '') + content);
}

/** What Tab should insert: whatever the file itself is indented with. */
export function indentUnit(text, name) {
  let tabs = 0;
  let spaces = 0;
  let width = Infinity;
  for (const [, indent] of text.slice(0, 100_000).matchAll(/^(\t| {2,})(?=\S)/gm)) {
    if (indent === '\t') { tabs += 1; continue; }
    spaces += 1;
    width = Math.min(width, indent.length);
  }
  if (tabs || spaces) return tabs >= spaces ? '\t' : ' '.repeat(Math.min(width, 8));
  return /\.ya?ml$/i.test(name) ? '  ' : '\t'; // YAML does not allow tabs
}

/**
 * Tab (or, with `back`, Shift+Tab) in the editor. Several selected lines are
 * moved as a whole instead of being replaced by one tab. Returns the part to
 * replace as { from, to, insert } and the selection afterwards, or null.
 */
export function indentLines(text, start, end, unit, back = false) {
  if (!back && !text.slice(start, end).includes('\n')) {
    return { from: start, to: end, insert: unit, start: start + unit.length, end: start + unit.length };
  }
  const from = text.lastIndexOf('\n', start - 1) + 1;
  // A selection that ends at the beginning of a line does not include that line.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const stop = text.indexOf('\n', last);
  const to = stop < 0 ? text.length : stop;
  const lines = text.slice(from, to).split('\n');
  const moved = lines.map((line) => {
    if (!back) return line ? unit + line : line;
    return line.startsWith('\t') ? line.slice(1) : line.slice(Math.min(unit === '\t' ? 4 : unit.length, line.length - line.trimStart().length));
  });
  const insert = moved.join('\n');
  if (insert === text.slice(from, to)) return null;
  const first = moved[0].length - lines[0].length;
  return { from, to, insert, start: Math.max(from, start + first), end: Math.max(from, end + insert.length - (to - from)) };
}

/** Why saving failed, and with `kind` what can be done about it: 'changed', 'refused' or ''. */
export function saveProblem(error) {
  const { code, error: message } = error?.response?.data || {};
  if (code === 'SFTP_DESTINATION_CHANGED') {
    return { kind: 'changed', title: 'This file changed on the server since you opened it.', detail: 'Overwriting loses that change.' };
  }
  if (code === 'SFTP_PERMISSION_DENIED') {
    return {
      kind: 'refused', title: 'This login may not save here.',
      detail: 'The file or its folder belongs to somebody else, often root. A copy in your home folder keeps your changes.',
    };
  }
  return { kind: '', title: message || 'Could not reach the portal.', detail: 'Your changes are still here. Try saving again.' };
}
