import { useEffect, useRef, useState } from 'react';

// Two rows that are always there, with the arrows where a thumb finds them.
// Characters are sent as they are, the rest by name (utils/touchKeys.js).
const ROWS = [
  [['Esc', 'escape'], ['Tab', 'tab'], ['/'], ['|'], ['-'], ['···', '+more', 'More keys'], ['↑', 'up', 'Arrow up'], ['keyboard', '+keyboard', 'Show or hide the keyboard']],
  [['Ctrl', '+ctrl'], ['Alt', '+alt'], ['Shift', '+shift'], ['^C', 'c', 'Ctrl+C', { ctrl: true }], ['Paste', '+paste'], ['←', 'left', 'Arrow left'], ['↓', 'down', 'Arrow down'], ['→', 'right', 'Arrow right']],
];
const ctrl = (letter) => [`^${letter.toUpperCase()}`, letter, `Ctrl+${letter.toUpperCase()}`, { ctrl: true }];
const MORE = [
  ['⇧Tab', 'tab', 'Shift+Tab', { shift: true }], ['~'], ['Home', 'home'], ['End', 'end'], ['PgUp', 'pageup', 'Page up'], ['PgDn', 'pagedown', 'Page down'], ['Del', 'delete', 'Delete'],
  ...['d', 'z', 'r', 'l', 'a', 'e', 'w', 'u'].map(ctrl),
  ...['\\', '`', '$', '&', '*', '>', '<', '{', '}', '[', ']', '=', '_', '"', "'", ';'].map((character) => [character]),
  ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, `f${i + 1}`]),
];
const REPEATS = new Set(['up', 'down', 'left', 'right', 'delete', 'pageup', 'pagedown']);
const REPEAT_AFTER_MS = 380;
const REPEAT_MS = 55;

const KEYBOARD = <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" viewBox="0 0 24 24"><path d="M2.5 6h19v12h-19zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" /></svg>;
const base = 'flex h-10 min-w-0 items-center justify-center font-mono text-[13px] text-gray-200 active:bg-gray-700';

/**
 * The keys a phone keyboard does not have, or does not tell a page about, like
 * Shift. `modifiers` is { ctrl, alt, shift }, each
 * 'off', 'once' (for the next key) or 'lock'. Nothing here takes the focus, or
 * the phone would close its keyboard at every tap.
 */
export default function KeyBar({ onKey, modifiers, onModifier, onPaste, onKeyboard, keyboard }) {
  const [more, setMore] = useState(false);
  const timer = useRef(null);
  const repeated = useRef(false);
  const stop = () => { clearInterval(timer.current); clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);

  const commands = { '+more': () => setMore((value) => !value), '+keyboard': onKeyboard, '+paste': onPaste, '+ctrl': () => onModifier('ctrl'), '+alt': () => onModifier('alt'), '+shift': () => onModifier('shift') };
  const key = ([label, name = label, spoken = label, held]) => {
    const state = modifiers[name.slice(1)]; // only for +ctrl, +alt and +shift
    const pressed = state ? state !== 'off' : name === '+more' ? more : name === '+keyboard' ? keyboard : undefined;
    const send = () => onKey(name, held);
    return (
      <button
        key={label} type="button" tabIndex={-1} aria-label={state === 'lock' ? `${spoken}, locked` : spoken} aria-pressed={pressed}
        onMouseDown={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={() => {
          repeated.current = false;
          if (!REPEATS.has(name)) return;
          stop();
          timer.current = setTimeout(() => { repeated.current = true; send(); timer.current = setInterval(send, REPEAT_MS); }, REPEAT_AFTER_MS);
        }}
        onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
        onClick={() => { if (repeated.current) return; (commands[name] || send)(); }}
        className={`${base} ${pressed ? 'bg-orange-500/20 !text-orange-300' : ''} ${state === 'lock' ? 'underline underline-offset-4' : ''}`}
      >
        {name === '+keyboard' ? KEYBOARD : label}
      </button>
    );
  };

  return (
    <div role="toolbar" aria-label="Terminal keys" className="shrink-0 touch-manipulation select-none border-t border-gray-800 bg-gray-900">
      {more && <div className="flex overflow-x-auto border-b border-gray-800 [&>button]:min-w-12 [&>button]:shrink-0 [&>button]:px-2">{MORE.map(key)}</div>}
      <div className="grid grid-cols-8 sm:grid-cols-16">{ROWS.flat().map(key)}</div>
    </div>
  );
}
