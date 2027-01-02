import { useCallback, useEffect, useRef, useState } from 'react';
import { isTouch } from '../utils/touchDevice.js';

// Whatever takes the keyboard itself: fields, other consoles, open menus and dialogs.
const TYPING = 'input, textarea, select, canvas, [contenteditable]:not([contenteditable="false"]), [role="menu"] *, [role="dialog"] *';

/**
 * The keyboard of a VNC screen: it goes to the VM as soon as it is connected, the
 * screen can be reached with Tab and has a name, and Shift+F12 (as in SPICE) leads
 * out again, because every other key belongs to the VM. `box` is the element noVNC
 * draws in. Shown to the person by VncTyping.jsx, which gets the result.
 */
export default function useVncScreen(box, { connected, visible = true, name }) {
  const [typing, setTyping] = useState(false);
  const button = useRef(null);
  const screen = useCallback(() => box.current?.querySelector('canvas'), [box]);
  const enter = useCallback(() => screen()?.focus({ preventScroll: true }), [screen]);
  const leave = useCallback(() => {
    // noVNC would hold a Shift down that is released elsewhere.
    for (const code of ['ShiftLeft', 'ShiftRight']) screen()?.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code }));
    button.current?.focus();
  }, [screen]);

  useEffect(() => {
    const canvas = connected && screen();
    if (!canvas) return undefined;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', `Screen of ${name}. Shift+F12 leaves it.`);
    const focused = () => setTyping(true);
    const blurred = () => setTyping(false);
    const wayOut = (event) => {
      if (event.key !== 'F12' || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      leave();
    };
    setTyping(document.activeElement === canvas);
    canvas.addEventListener('focus', focused);
    canvas.addEventListener('blur', blurred);
    // Before noVNC, which listens on the canvas.
    const around = canvas.parentElement;
    around.addEventListener('keydown', wayOut, true);
    return () => {
      canvas.removeEventListener('focus', focused);
      canvas.removeEventListener('blur', blurred);
      around.removeEventListener('keydown', wayOut, true);
      setTyping(false);
    };
  }, [connected, name, screen, leave]);

  // Not on a touch screen, and not away from something the person is typing in.
  useEffect(() => {
    if (connected && visible && !isTouch() && !document.activeElement?.matches(TYPING)) enter();
  }, [connected, visible, enter]);

  return { typing, button, enter, leave };
}
