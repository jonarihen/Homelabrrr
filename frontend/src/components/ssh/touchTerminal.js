import { FILLER, needsRefill, typedKeys } from '../../utils/touchTyping.js';
import { pinchedSize, releaseSpeed, rowsMoved, selectionBetween, slowDown, wordAt } from '../../utils/touchGestures.js';

const LONG_PRESS_MS = 420;
const MOVE_PX = 8;
const EDGE_MS = 80;
const HELD_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);

/**
 * Typing with an on-screen keyboard. The terminal's own handling waits until a
 * word is finished, so every edit of its hidden field is translated here (see
 * utils/touchTyping.js), and only real keys such as Enter are left to it.
 *
 * `type(keys)` sends them and returns whether the field no longer matches what
 * the program got. Returns { refill }: start over after a key from elsewhere.
 */
export function attachTouchTyping(term, on, { type, pasted }) {
  const field = term.textarea;
  field.setAttribute('autocomplete', 'off');
  field.setAttribute('autocapitalize', 'none');
  field.style.fontSize = '16px'; // Firefox zooms in on fields with smaller text
  let before = field.value;
  let composing = false;

  const refill = () => {
    if (document.activeElement !== field) return;
    field.value = FILLER;
    field.setSelectionRange(FILLER.length, FILLER.length);
    before = field.value;
  };
  const isText = (event) => event.isComposing || event.keyCode === 229 || event.key === 'Unidentified'
    || (!event.ctrlKey && !event.altKey && !event.metaKey && (event.key.length === 1 || event.key === 'Backspace'));

  // Capture on the parent: these must not reach the terminal's own listeners.
  const root = term.element;
  const intercept = (name, handler) => on(root, name, (event) => { if (event.target === field) handler(event); }, true);
  for (const name of ['keydown', 'keypress']) {
    intercept(name, (event) => {
      const plainEnter = event.key === 'Enter' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
      if (isText(event)) event.stopPropagation();
      else if (plainEnter) {
        // Sent from here, so that Ctrl, Alt or Shift of the key bar count for it.
        event.stopPropagation();
        event.preventDefault();
        if (name === 'keydown') { type('\r'); setTimeout(refill); }
      }
      else if (name === 'keydown' && !HELD_KEYS.has(event.key)) setTimeout(refill); // once the terminal has sent it
    });
  }
  intercept('compositionstart', (event) => { composing = true; event.stopPropagation(); });
  intercept('compositionupdate', (event) => event.stopPropagation());
  intercept('compositionend', (event) => { composing = false; event.stopPropagation(); });
  // Whatever else changed the field since then was not typed.
  intercept('beforeinput', () => { before = field.value; });
  intercept('input', (event) => {
    event.stopPropagation();
    if (event.inputType === 'insertFromPaste') { refill(); return; } // the terminal has pasted it
    const keys = typedKeys(before, field.value);
    before = field.value;
    let restart = keys.endsWith('\r');
    // Several lines at once come from the clipboard strip of the keyboard.
    if (/\r[^]/.test(keys)) { pasted(keys); restart = true; } else if (keys) restart = type(keys) || restart;
    if (restart || (!composing && needsRefill(field.value))) refill();
  });
  on(field, 'focus', refill);
  refill();
  return { refill };
}

/**
 * Fingers on the terminal: drag to scroll, hold to select a word and drag on to
 * extend, pinch for the text size, tap for the rest.
 *
 * `readRow(y)` is the text of a buffer row with the column of each character.
 */
export function attachTouchGestures(term, box, on, { readRow, scroll, tap, fontSize, selected }) {
  const screen = term.element.querySelector('.xterm-screen');
  let mode = null; // 'press' | 'scroll' | 'select' | 'pinch' | 'done'
  let start = null;
  let track = [];
  let carried = 0;
  let timer = null;
  let frame = null;
  let edge = null;
  let pinch = null;
  let picked = null; // { from, to }: what the long press found; `to` is exclusive
  let rolling = false;

  const rowHeight = () => screen.getBoundingClientRect().height / term.rows;
  const cellAt = (x, y) => {
    const rect = screen.getBoundingClientRect();
    const clamp = (value, count) => Math.min(Math.max(Math.floor(value), 0), count - 1);
    return {
      x: clamp((x - rect.left) / (rect.width / term.cols), term.cols),
      y: clamp((y - rect.top) / (rect.height / term.rows), term.rows) + term.buffer.active.viewportY,
    };
  };
  const stopRolling = () => { cancelAnimationFrame(frame); frame = null; };
  const quiet = () => { clearTimeout(timer); clearInterval(edge); edge = null; };
  const move = (pixels, at) => {
    const step = rowsMoved(pixels, rowHeight(), carried);
    carried = step.carried;
    // A finger going down pulls older output into view.
    if (step.rows) scroll(-step.rows, at);
  };
  const roll = (speed, at) => {
    let last = performance.now();
    let left = speed;
    const next = (now) => {
      move(left * (now - last), at);
      left = slowDown(left, now - last);
      last = now;
      frame = left ? requestAnimationFrame(next) : null;
    };
    if (left) frame = requestAnimationFrame(next);
  };

  const select = (a, b) => {
    const { column, row, length } = selectionBetween(a, b, term.cols);
    term.select(column, row, length);
  };
  const extend = (x, y) => {
    if (!picked) return;
    const cell = cellAt(x, y);
    const before = cell.y < picked.from.y || (cell.y === picked.from.y && cell.x < picked.from.x);
    if (before) select(cell, picked.to);
    else select(picked.from, { x: cell.x + 1, y: cell.y });
  };
  const atEdge = (x, y) => {
    clearInterval(edge);
    edge = null;
    const rect = screen.getBoundingClientRect();
    const way = y < rect.top + 12 ? -1 : y > rect.bottom - 12 ? 1 : 0;
    if (!way || term.buffer.active.type !== 'normal') return;
    edge = setInterval(() => { term.scrollLines(way); extend(x, y); }, EDGE_MS);
  };

  const hold = () => {
    mode = 'select';
    navigator.vibrate?.(8);
    const cell = cellAt(start.x, start.y);
    const row = readRow(cell.y);
    const word = row && wordAt(row.text, row.columns.findLastIndex((column) => column <= cell.x));
    if (!word) { picked = null; term.clearSelection(); selected(start); return; }
    picked = { from: { x: row.columns[word[0]], y: cell.y }, to: { x: row.columns[word[1]] ?? term.cols, y: cell.y } };
    select(picked.from, picked.to);
    selected(start);
  };

  const spread = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  on(box, 'touchstart', (event) => {
    rolling = !!frame;
    stopRolling();
    quiet();
    const [touch] = event.touches;
    if (event.touches.length === 2) {
      mode = 'pinch';
      pinch = { distance: spread(event.touches), size: fontSize.get() };
      return;
    }
    if (event.touches.length > 2) { mode = 'done'; return; }
    mode = 'press';
    carried = 0;
    start = { x: touch.clientX, y: touch.clientY };
    track = [{ y: touch.clientY, at: event.timeStamp }];
    timer = setTimeout(hold, LONG_PRESS_MS);
  }, { passive: true });
  on(box, 'touchmove', (event) => {
    if (event.cancelable) event.preventDefault();
    const [touch] = event.touches;
    const { clientX: x, clientY: y } = touch;
    if (mode === 'pinch' && event.touches.length === 2) {
      const size = pinchedSize(pinch.size, pinch.distance, spread(event.touches), fontSize);
      if (size !== fontSize.get()) fontSize.set(size);
    } else if (mode === 'select') {
      extend(x, y);
      atEdge(x, y);
    } else if (mode === 'press' && Math.hypot(x - start.x, y - start.y) > MOVE_PX) {
      quiet();
      mode = 'scroll';
      track.push({ y, at: event.timeStamp });
    } else if (mode === 'scroll') {
      move(y - track.at(-1).y, start);
      track = [...track.slice(-8), { y, at: event.timeStamp }];
    }
  }, { passive: false });
  on(box, 'touchend', (event) => {
    // No made-up mouse events after this: a tap is handled right here.
    if (event.cancelable) event.preventDefault();
    quiet();
    if (event.touches.length) { mode = 'done'; return; }
    if (mode === 'press' && !rolling) tap(start);
    else if (mode === 'scroll') roll(releaseSpeed(track, event.timeStamp), start);
    mode = null;
  }, { passive: false });
  on(box, 'touchcancel', () => { quiet(); mode = null; });
  on(box, 'contextmenu', (event) => { if (mode) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);

  // The two ends of the selection have grips to drag it to size. Prevented from
  // the start: the browser would take the end of a drag for a fling, and then
  // ignore a quick tap on Copy.
  let grip = null;
  const onGrip = (event) => event.target.closest?.('[data-grip]');
  on(box.parentElement, 'touchstart', (event) => {
    const element = onGrip(event);
    const range = element && term.getSelectionPosition();
    if (!range) return;
    event.preventDefault();
    const { top } = element.getBoundingClientRect();
    const { left, width } = screen.getBoundingClientRect();
    const end = element.dataset.grip;
    const column = left + (range[end].x * width) / term.cols;
    const [{ clientX, clientY }] = event.touches;
    // The finger is below the text it means: keep that distance.
    grip = { end, other: end === 'start' ? range.end : range.start, x: clientX - (end === 'start' ? column + 1 : column - 1), y: clientY - top + rowHeight() / 2 };
  }, { passive: false });
  on(box.parentElement, 'touchmove', (event) => {
    if (!grip || !onGrip(event)) return;
    event.preventDefault();
    const [{ clientX, clientY }] = event.touches;
    const cell = cellAt(clientX - grip.x, clientY - grip.y);
    if (grip.end === 'start') select(cell, grip.other);
    else select(grip.other, { x: cell.x + 1, y: cell.y });
  }, { passive: false });
  on(box.parentElement, 'touchend', (event) => {
    if (!onGrip(event)) return;
    event.preventDefault();
    grip = null;
  }, { passive: false });

  return {
    stop() { stopRolling(); quiet(); mode = null; },
  };
}
