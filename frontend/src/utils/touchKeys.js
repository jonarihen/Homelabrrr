// The keys a phone keyboard does not have, and what they send (pure).

const LETTER_KEYS = { up: 'A', down: 'B', right: 'C', left: 'D', home: 'H', end: 'F', f1: 'P', f2: 'Q', f3: 'R', f4: 'S' };
const NUMBER_KEYS = { insert: 2, delete: 3, pageup: 5, pagedown: 6, f5: 15, f6: 17, f7: 18, f8: 19, f9: 20, f10: 21, f11: 23, f12: 24 };
const PLAIN_KEYS = { escape: '\x1b', tab: '\t', enter: '\r', backspace: '\x7f' };
const none = {};

/** What a named key sends. `applicationCursor`: the program switched the arrows to that mode. */
export function keySequence(key, { ctrl, alt, shift } = none, applicationCursor = false) {
  if (key === 'tab' && shift) return '\x1b[Z';
  if (key in PLAIN_KEYS) return (alt ? '\x1b' : '') + (key === 'backspace' && ctrl ? '\x08' : PLAIN_KEYS[key]);
  const modifiers = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);
  if (key in NUMBER_KEYS) return `\x1b[${NUMBER_KEYS[key]}${modifiers > 1 ? `;${modifiers}` : ''}~`;
  const letter = LETTER_KEYS[key];
  if (!letter) return '';
  if (modifiers > 1) return `\x1b[1;${modifiers}${letter}`;
  return `\x1b${applicationCursor || /^f\d/.test(key) ? 'O' : '['}${letter}`;
}

/** Ctrl, Alt or Shift held on the key bar while the phone's own keyboard types `text`. */
export function modifyText(text, { ctrl, alt, shift } = none) {
  if (!text || (!ctrl && !alt && !shift)) return text;
  const [first] = text;
  let key = first;
  // Terminals have no Shift+Enter. People expect a new line of it, and Ctrl+J is
  // that in Codex and Claude Code, and plain Enter in a shell.
  if (shift && !ctrl) key = first === '\r' && !alt ? '\n' : first.toUpperCase();
  if (ctrl) {
    if (/[a-z@[\\\]^_]/i.test(first)) key = String.fromCharCode(first.toUpperCase().charCodeAt(0) & 31);
    else if (first === ' ') key = '\0';
    else if (first === '/' || first === '-') key = '\x1f';
    else if (first === '?') key = '\x7f';
  }
  return (alt ? '\x1b' : '') + key + text.slice(first.length);
}

// A modifier on the key bar: a tap holds it for one key, a second tap locks it.
export const nextModifier = (state) => ({ off: 'once', once: 'lock', lock: 'off' })[state || 'off'];
export const NO_MODIFIERS = { ctrl: 'off', alt: 'off', shift: 'off' };
const each = (states, change) => Object.fromEntries(Object.entries(states).map(([name, state]) => [name, change(state)]));
export const heldModifiers = (states) => each(states, (state) => state !== 'off');
export const releaseOnce = (states) => (Object.values(states).includes('once') ? each(states, (state) => (state === 'once' ? 'off' : state)) : states);
