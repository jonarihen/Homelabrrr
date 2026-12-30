// Typing with a phone keyboard (pure).
//
// Phone keyboards do not report keys. They edit a text field: whole words at a
// time, replacing what they wrote before when you pick a suggestion or swipe.
// A terminal needs every character at once, or "q" in less and Tab after "cd pr"
// do nothing until the word is finished. So the field is compared before and
// after each edit, and the difference is typed.

const DEL = '\x7f';

// The field starts with some text, or Backspace would have nothing to delete and
// the keyboard would stay silent. Short "words", so that deleting by word (held
// Backspace) takes them one by one.
export const FILLER = '- '.repeat(16);
const LOW = 8;
const LONG = 1000;

/** The keys that turn `before` into `after`, for a cursor at the end of the line. */
export function typedKeys(before, after) {
  if (before === after) return '';
  // Two spaces become ". " on many keyboards. Nobody wants that in a shell.
  if (before.endsWith(' ') && after === `${before.slice(0, -1)}. `) return ' ';
  const was = Array.from(before);
  const is = Array.from(after);
  let same = 0;
  while (same < was.length && same < is.length && was[same] === is[same]) same += 1;
  return DEL.repeat(was.length - same) + is.slice(same).join('').replace(/\r\n?|\n/g, '\r');
}

/** Whether the field should start over, once no word is being composed. */
export const needsRefill = (value) => value.length < LOW || value.length > LONG;
