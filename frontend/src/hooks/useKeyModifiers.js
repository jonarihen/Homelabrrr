import { useCallback, useRef, useState } from 'react';
import { NO_MODIFIERS, heldModifiers, nextModifier, releaseOnce } from '../utils/touchKeys.js';

/**
 * Ctrl, Alt and Shift of the key bar. `take()` says which are held for the key being
 * sent, and lets go of those that were only meant for one. It reads the current
 * state, also from a timer that started some renders ago: a key that repeats
 * must not repeat a Ctrl that was meant for its first press.
 */
export default function useKeyModifiers() {
  const [modifiers, setModifiers] = useState(NO_MODIFIERS);
  const latest = useRef(modifiers);
  const change = useCallback((next) => {
    latest.current = next;
    setModifiers(next);
  }, []);
  const take = useCallback(() => {
    const held = heldModifiers(latest.current);
    change(releaseOnce(latest.current));
    return held;
  }, [change]);
  const toggle = useCallback((name) => change({ ...latest.current, [name]: nextModifier(latest.current[name]) }), [change]);
  return { modifiers, take, toggle };
}
