import { useEffect, useRef } from 'react';
import KeyBar from './ssh/KeyBar.jsx';
import useKeyModifiers from '../hooks/useKeyModifiers.js';
import { keyboardOpen, useKeyboardOpen } from '../utils/touchDevice.js';
import { FILLER, needsRefill, typedKeys } from '../utils/touchTyping.js';
import { pressInVnc } from '../utils/vncPaste.js';

const CONTROL = { '\x7f': 'backspace', '\r': 'enter', '\t': 'tab' };

/**
 * A keyboard for the VM's screen on a phone. The screen is a picture, so nothing
 * on it brings up the phone's keyboard; an invisible text field does, and what is
 * typed there goes to the VM key by key.
 */
export default function VncKeys({ rfb, onPaste }) {
  const field = useRef(null);
  const before = useRef('');
  const keyboard = useKeyboardOpen();
  const { modifiers, take, toggle: toggleModifier } = useKeyModifiers();

  const refill = () => {
    const input = field.current;
    input.value = FILLER;
    input.setSelectionRange(FILLER.length, FILLER.length);
    before.current = input.value;
  };
  useEffect(refill, []);
  const press = (key, held) => pressInVnc(rfb.current, key, { ...take(), ...held });
  const typed = (event) => {
    const { value } = event.target;
    const keys = typedKeys(before.current, value);
    before.current = value;
    for (const key of keys) press(CONTROL[key] || key);
    if (keys.endsWith('\r') || (!event.nativeEvent.isComposing && needsRefill(value))) refill();
  };
  const toggle = () => {
    const open = keyboardOpen() && document.activeElement === field.current;
    field.current.blur();
    if (!open) field.current.focus();
  };

  return (
    <div className="relative shrink-0">
      <textarea ref={field} onInput={typed} onFocus={refill} aria-label="Type into the VM" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck="false" tabIndex={-1}
        className="pointer-events-none absolute bottom-0 left-0 h-px w-px resize-none opacity-0" />
      <KeyBar onKey={(key, held) => { press(key, held); if (document.activeElement === field.current) refill(); }} onPaste={onPaste} onKeyboard={toggle} keyboard={keyboard}
        modifiers={modifiers} onModifier={toggleModifier} />
    </div>
  );
}
