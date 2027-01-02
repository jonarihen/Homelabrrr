import { useSyncExternalStore } from 'react';

// The keys a key bar can have, in the order they wait behind "···" when they are
// not on it. `send` goes to the terminal: a character as it is, the rest by name
// (utils/touchKeys.js). Ids with a plus are for the bar itself.
const key = (id, label = id, name = label, send = id, held) => ({ id, label, name, send, held });
const ctrl = (letter) => key(`ctrl+${letter}`, `^${letter.toUpperCase()}`, `Ctrl+${letter.toUpperCase()}`, letter, { ctrl: true });
export const SAVED = 'M6 4h12v16l-6-4.5L6 20z'; // the bookmark that stands for saved commands
const MORE = '+more';
const KEYBOARD = '+keyboard';
export const KEYS = [
  key('+ctrl', 'Ctrl'), key('+alt', 'Alt'), key('+shift', 'Shift'), key(MORE, '···', 'More keys'), { ...key(KEYBOARD, 'Keyboard', 'Show or hide the keyboard'), icon: 'M2.5 6h19v12h-19zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8' },
  { ...key('+commands', 'Saved commands'), icon: SAVED }, key('+paste', 'Paste'),
  key('escape', 'Esc'), key('tab', 'Tab'), key('up', '↑', 'Arrow up'), key('left', '←', 'Arrow left'), key('down', '↓', 'Arrow down'), key('right', '→', 'Arrow right'),
  key('shift+tab', '⇧Tab', 'Shift+Tab', 'tab', { shift: true }), key('/'), key('|'), key('-'), key('~'),
  key('home', 'Home'), key('end', 'End'), key('pageup', 'PgUp', 'Page up'), key('pagedown', 'PgDn', 'Page down'), key('delete', 'Del', 'Delete'),
  ...['c', 'd', 'z', 'r', 'l', 'a', 'e', 'w', 'u', 'o', 'x', 'k', 'b'].map(ctrl),
  ...['\\', '`', '$', '&', '*', '>', '<', '{', '}', '[', ']', '=', '_', '"', "'", ';'].map((character) => key(character)),
  ...Array.from({ length: 12 }, (_, i) => key(`f${i + 1}`, `F${i + 1}`)),
  ...['n', 'p', 'g', 't', 's', 'q', 'v', 'y', 'f'].map(ctrl),
];
const byId = new Map(KEYS.map((item) => [item.id, item]));

// Two rows of eight, with the arrows where a thumb finds them.
export const DEFAULT_KEYS = [
  'escape', 'tab', '/', '|', '-', MORE, 'up', KEYBOARD,
  '+ctrl', '+commands', '+shift', 'ctrl+c', '+paste', 'left', 'down', 'right',
];
// Without the first, the other keys are out of reach; the second closes what
// takes half the screen. They can move, though.
export const isFixedKey = (id) => id === MORE || id === KEYBOARD;

const usable = (ids) => Array.isArray(ids) && ids.length === DEFAULT_KEYS.length && new Set(ids).size === ids.length
  && ids.every((id) => byId.has(id)) && [MORE, KEYBOARD].every((id) => ids.includes(id));

/** The bar with `id` at `place`. A key that is on it already trades places. */
export function placeKey(ids, place, id) {
  const from = ids.indexOf(id);
  if (from === place || (from < 0 && isFixedKey(ids[place]))) return ids;
  return ids.map((current, i) => (i === place ? id : i === from ? ids[place] : current));
}

/** What is on the bar and what is behind "···". `without` is a key that means nothing here. */
export function keyBar(ids, without) {
  const rest = KEYS.filter((item) => !ids.includes(item.id) && item.id !== without);
  const bar = ids.map((id) => (id === without ? rest.shift() : byId.get(id)));
  return { bar, rest };
}

// Every device has its own bar: what suits a phone in one hand need not suit a tablet.
const STORE = 'homelabrrr.console.keyBar';
const listeners = new Set();
let current = null;
function read() {
  if (current) return current;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE)); } catch { /* storage blocked, or something else in there */ }
  current = usable(saved) ? saved : DEFAULT_KEYS;
  return current;
}
export function saveKeys(ids) {
  current = ids;
  try {
    if (ids === DEFAULT_KEYS) localStorage.removeItem(STORE);
    else localStorage.setItem(STORE, JSON.stringify(ids));
  } catch { /* storage blocked: it lasts until the page is closed */ }
  for (const tell of listeners) tell();
}
export const useKeys = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, read);
