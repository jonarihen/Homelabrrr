import { useSyncExternalStore } from 'react';

// Fingers are the main way to point: phones and tablets, not laptops that
// happen to have a touch screen.
const TOUCH = '(pointer: coarse)';
// Too small for side-by-side panels and floating windows: phones, either way up.
const PHONE = '(max-width: 47.99rem), (pointer: coarse) and (max-height: 30rem)';

const matches = (query) => window.matchMedia(query).matches;
export const isTouch = () => matches(TOUCH);

function useMedia(query) {
  return useSyncExternalStore((changed) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, () => matches(query));
}
export const useTouch = () => useMedia(TOUCH);
export const usePhone = () => useMedia(PHONE);

// Browsers do not tell whether the on-screen keyboard is open. It takes much
// more of the height than a browser's own bars do, so compare with the tallest
// the page has been at this width.
const KEYBOARD_PX = 150;
const tallest = new Map();
export function keyboardOpen() {
  const view = window.visualViewport;
  if (!view) return false;
  const width = Math.round(view.width * view.scale);
  const height = view.height * view.scale;
  tallest.set(width, Math.max(height, tallest.get(width) || 0));
  return tallest.get(width) - height > KEYBOARD_PX;
}
export const useKeyboardOpen = () => useSyncExternalStore((changed) => {
  window.visualViewport?.addEventListener('resize', changed);
  return () => window.visualViewport?.removeEventListener('resize', changed);
}, keyboardOpen);

// index.html asks for a page that shrinks when the keyboard opens. Safari does
// not know that, and Firefox leaves it out in full screen: there it covers the
// page, and the lines being typed with it.
const covered = () => {
  const view = window.visualViewport;
  return view && view.scale === 1 && window.innerHeight - view.height > KEYBOARD_PX ? `${view.offsetTop} ${view.height}` : '';
};
/** Style for an element as tall as the screen: the part that is left to see, if any is covered. */
export function useUncovered() {
  const area = useSyncExternalStore((changed) => {
    const view = window.visualViewport;
    for (const type of ['resize', 'scroll']) view?.addEventListener(type, changed);
    return () => { for (const type of ['resize', 'scroll']) view?.removeEventListener(type, changed); };
  }, covered);
  if (!area) return undefined;
  const [top, height] = area.split(' ').map(Number);
  return { position: 'fixed', left: 0, right: 0, top, height };
}
