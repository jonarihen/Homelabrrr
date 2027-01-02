// Alt+Shift with a letter is what shells, Firefox and Chrome leave free: a shell
// hears the same from Alt+Shift+F as from Alt+F, which stays its own. Ctrl+Shift
// with a letter belongs to the browsers' tools, and Ctrl+Alt is AltGr.
const ACTIONS = { N: 'shell', R: 'commands', C: 'copy', F: 'files', S: 'split', X: 'swap' };
export const KEYS_FOR = Object.fromEntries(Object.entries(ACTIONS).map(([letter, action]) => [action, `Alt + Shift + ${letter}`]));

/** What a key press asks of the console, or ''. */
export function consoleShortcut({ altKey, shiftKey, ctrlKey, metaKey, isComposing, key, code }) {
  if (!altKey || !shiftKey || ctrlKey || metaKey || isComposing) return '';
  // By letter, so it is where the keyboard says. A Mac types "Í" here; then by place.
  const letter = /^[a-z]$/i.test(key) ? key : code?.replace(/^Key/, '') || '';
  return ACTIONS[letter.toUpperCase()] || '';
}

/** Somebody is writing in a field of the portal, where keys mean something else. */
export const inField = (element) => element.isContentEditable
  || !!(element.matches?.('input, textarea, select') && !element.matches('.xterm-helper-textarea'));

// What the "?" of a workspace lists.
export const SHORTCUTS = [
  { title: 'Servers', keys: [
    ['Quick switch', 'Ctrl + K'],
    ['Previous or next server', 'Ctrl + Shift + ↑ / ↓'],
    ['Split view, or back to one server', KEYS_FOR.split],
    ['Swap the two sides', KEYS_FOR.swap],
  ] },
  { title: 'Terminals', keys: [
    ['New shell', KEYS_FOR.shell],
    ['Previous or next terminal', 'Ctrl + Shift + ← / →'],
    ['Saved commands', KEYS_FOR.commands],
    ['Copy the last output', KEYS_FOR.copy],
    ['Files, or back to the terminal', KEYS_FOR.files],
    ['Leave the terminal, for its search field', 'Ctrl + Shift + F'],
    ['From the search field back to the terminal', 'Esc'],
  ] },
  { title: 'With the focus on it', keys: [
    ['Move a server', 'Alt + Shift + ↑ / ↓'],
    ['Move a tab', 'Alt + Shift + ← / →'],
    ['Move the divider of a split', '← / →'],
    ['Put the divider in the middle', 'Enter'],
  ] },
];
