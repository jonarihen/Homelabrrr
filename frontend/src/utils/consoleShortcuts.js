// Alt+Shift with a letter is what shells, Firefox and Chrome leave free: a shell
// hears the same from Alt+Shift+F as from Alt+F, which stays its own. Ctrl+Shift
// with a letter belongs to the browsers' tools, and Ctrl+Alt is AltGr.
const ACTIONS = { R: 'commands' };
export const KEYS_FOR = Object.fromEntries(Object.entries(ACTIONS).map(([letter, action]) => [action, `Alt + Shift + ${letter}`]));

/** What a key press asks of the console, or ''. */
export function consoleShortcut({ altKey, shiftKey, ctrlKey, metaKey, isComposing, key, code }) {
  if (!altKey || !shiftKey || ctrlKey || metaKey || isComposing) return '';
  // By letter, so it is where the keyboard says. A Mac types "Í" here; then by place.
  const letter = /^[a-z]$/i.test(key) ? key : code?.replace(/^Key/, '') || '';
  return ACTIONS[letter.toUpperCase()] || '';
}
