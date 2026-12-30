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

/** Ctrl or Alt held on the key bar while the phone's own keyboard types `text`. */
export function modifyText(text, { ctrl, alt } = none) {
  if (!text || (!ctrl && !alt)) return text;
  const [first] = text;
  let key = first;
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
export const heldModifiers = (states) => ({ ctrl: states.ctrl !== 'off', alt: states.alt !== 'off' });
export const releaseOnce = (states) => (states.ctrl !== 'once' && states.alt !== 'once' ? states : {
  ctrl: states.ctrl === 'once' ? 'off' : states.ctrl,
  alt: states.alt === 'once' ? 'off' : states.alt,
});
