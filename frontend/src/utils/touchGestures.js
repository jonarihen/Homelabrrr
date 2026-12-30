// Fingers on the terminal (pure): scrolling with momentum, selecting, pinching.

/** Whole rows for a movement in pixels; the rest is carried to the next one. */
export function rowsMoved(pixels, rowHeight, carried = 0) {
  const total = carried + pixels / rowHeight;
  const rows = Math.trunc(total) || 0; // never -0
  return { rows, carried: total - rows };
}

// Speed at the moment the finger lifts, from the last part of the movement.
const SPEED_WINDOW_MS = 100;
export function releaseSpeed(track, now) {
  const recent = track.filter(({ at }) => now - at <= SPEED_WINDOW_MS);
  if (recent.length < 2) return 0;
  const [first, last] = [recent[0], recent.at(-1)];
  return last.at > first.at ? (last.y - first.y) / (last.at - first.at) : 0;
}

// px/ms after `ms` more of rolling out; 0 once it is not worth a frame.
export function slowDown(speed, ms) {
  const next = speed * 0.996 ** ms;
  return Math.abs(next) < 0.03 ? 0 : next;
}

export function pinchedSize(startSize, startDistance, distance, { min, max }) {
  if (!startDistance) return startSize;
  return Math.min(max, Math.max(min, Math.round(startSize * (distance / startDistance))));
}

const WORD_BREAK = /[\s()[\]{}'"`,;<>|│]/;
/** The word around a column of a row, as [start, end), or null on empty space. */
export function wordAt(text, column) {
  if (column < 0 || column >= text.length || WORD_BREAK.test(text[column])) return null;
  let start = column;
  let end = column + 1;
  while (start > 0 && !WORD_BREAK.test(text[start - 1])) start -= 1;
  while (end < text.length && !WORD_BREAK.test(text[end])) end += 1;
  return [start, end];
}

/** A selection for xterm's select(column, row, length); both positions count from the top and `to` is exclusive. */
export function selectionBetween(a, b, cols) {
  const [from, to] = a.y < b.y || (a.y === b.y && a.x <= b.x) ? [a, b] : [b, a];
  return { column: from.x, row: from.y, length: Math.max(1, (to.y - from.y) * cols + to.x - from.x) };
}
