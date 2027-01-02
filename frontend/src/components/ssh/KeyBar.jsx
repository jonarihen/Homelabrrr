import { useEffect, useRef, useState } from 'react';
import { keyBar, useKeys } from '../../utils/keyBar.js';

const REPEATS = new Set(['up', 'down', 'left', 'right', 'delete', 'pageup', 'pagedown']);
const REPEAT_AFTER_MS = 380;
const REPEAT_MS = 55;

/** What is written on a key. */
export function KeyFace({ icon, label }) {
  if (!icon) return label;
  return <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d={icon} /></svg>;
}
const base = 'flex h-10 min-w-0 items-center justify-center font-mono text-[13px] text-gray-200 active:bg-gray-700';

/**
 * The keys a phone keyboard does not have, or does not tell a page about, like
 * Shift. `modifiers` is { ctrl, alt, shift }, each
 * 'off', 'once' (for the next key) or 'lock'. Nothing here takes the focus, or
 * the phone would close its keyboard at every tap. Which keys are on the bar is
 * up to the person (utils/keyBar.js).
 */
export default function KeyBar({ onKey, modifiers, onModifier, onPaste, onCommands, onKeyboard, keyboard }) {
  const [more, setMore] = useState(false);
  const { bar, rest } = keyBar(useKeys(), onCommands ? undefined : '+commands');
  const timer = useRef(null);
  const repeated = useRef(false);
  const stop = () => { clearInterval(timer.current); clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);

  const commands = { '+more': () => setMore((value) => !value), '+keyboard': onKeyboard, '+paste': onPaste, '+commands': onCommands, '+ctrl': () => onModifier('ctrl'), '+alt': () => onModifier('alt'), '+shift': () => onModifier('shift') };
  const key = ({ id, label, icon, name, send: sent, held }) => {
    const state = modifiers[id.slice(1)]; // only for +ctrl, +alt and +shift
    const pressed = state ? state !== 'off' : id === '+more' ? more : id === '+keyboard' ? keyboard : undefined;
    const send = () => onKey(sent, held);
    return (
      <button
        key={id} type="button" tabIndex={-1} aria-label={state === 'lock' ? `${name}, locked` : name} aria-pressed={pressed}
        onMouseDown={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={() => {
          repeated.current = false;
          if (!REPEATS.has(id)) return;
          stop();
          timer.current = setTimeout(() => { repeated.current = true; send(); timer.current = setInterval(send, REPEAT_MS); }, REPEAT_AFTER_MS);
        }}
        onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
        onClick={() => { if (repeated.current) return; (commands[id] || send)(); }}
        className={`${base} ${pressed ? 'bg-orange-500/20 !text-orange-300' : ''} ${state === 'lock' ? 'underline underline-offset-4' : ''}`}
      >
        <KeyFace icon={icon} label={label} />
      </button>
    );
  };

  return (
    <div role="toolbar" aria-label="Terminal keys" className="shrink-0 touch-manipulation select-none border-t border-gray-800 bg-gray-900">
      {more && <div className="flex overflow-x-auto border-b border-gray-800 [&>button]:min-w-12 [&>button]:shrink-0 [&>button]:px-2">{rest.map(key)}</div>}
      <div className="grid grid-cols-8 sm:grid-cols-16">{bar.map(key)}</div>
    </div>
  );
}
