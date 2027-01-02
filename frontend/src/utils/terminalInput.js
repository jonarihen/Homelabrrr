// What the mouse wheel and the copy/paste keys do in the terminal (pure).

// Mice report 100-120 px or 3 lines per notch, trackpads a stream of small
// pixel steps. Everything becomes "notches"; the leftover is carried so slow
// trackpad scrolling adds up instead of being rounded away.
const PIXELS_PER_NOTCH = 100;
const LINES_PER_NOTCH = 3;

export function wheelLines({ deltaY, deltaMode }, linesPerNotch, carried = 0) {
  const notches = deltaMode === 1 ? deltaY / LINES_PER_NOTCH : deltaMode === 2 ? Math.sign(deltaY) * 3 : deltaY / PIXELS_PER_NOTCH;
  // Turning around drops what was left of the other direction.
  const total = notches * linesPerNotch + (Math.sign(carried) === Math.sign(deltaY) ? carried : 0);
  const lines = Math.trunc(total) || 0; // never -0
  return { lines, carried: total - lines };
}

// nano draws its name in the first row. It is worth recognising because its
// arrow keys only move the cursor; Alt+Up/Down scroll the text itself.
export const isNanoTitle = (firstRow) => /^\s*(GNU )?nano \d/.test(firstRow || '');

/**
 * Keys to send for a wheel movement while a full-screen program is open that
 * did not ask for the mouse. (Programs that did, get the wheel itself.)
 * Positive `lines` is down.
 */
export function wheelKeys(lines, { mode = 'lines', nano = false, applicationCursor = false } = {}) {
  if (!lines || mode === 'off') return '';
  const down = lines > 0;
  if (mode === 'pages') return down ? '\x1b[6~' : '\x1b[5~';
  const key = nano ? `\x1b[1;3${down ? 'B' : 'A'}` : `\x1b${applicationCursor ? 'O' : '['}${down ? 'B' : 'A'}`;
  return key.repeat(Math.min(Math.abs(lines), 50));
}

// How far the mouse is outside the terminal while it drags a selection, as wheel
// steps for one tick: negative is up, 0 while it is inside.
const PIXELS_PER_STEP = 25;
const MAX_STEPS = 4;

export function edgeScroll(y, { top, bottom }) {
  const outside = y < top ? y - top : y > bottom ? y - bottom : 0;
  return Math.sign(outside) * Math.min(MAX_STEPS, Math.ceil(Math.abs(outside) / PIXELS_PER_STEP)) || 0;
}

/** The pane a cell belongs to, or null between two of them. */
export const paneAt = (panes, col, row) => panes.find((pane) => col >= pane.left && col <= pane.right && row >= pane.top && row <= pane.bottom) || null;

// tmux started by hand: its usual status line in the last row gives it away.
// Without asking tmux, one pane above that line is the best guess.
export const guessPanes = (lastRow, cols, rows) => (/^\[[^\]]+\]\s*\d+:/.test(lastRow || '') ? [{ left: 0, top: 0, right: cols - 1, bottom: rows - 2 }] : []);

/** The rows tmux keeps for its status line, from where its panes are: { above, below }. */
export const statusRows = (panes, rows) => (panes.length
  ? { above: Math.min(...panes.map((pane) => pane.top)), below: Math.max(0, rows - 1 - Math.max(...panes.map((pane) => pane.bottom))) } : null);

/**
 * What a tmux screen shows, without its status line: a clock there is no output.
 * `status` comes from statusRows(); without it, the usual line in the last row
 * gives tmux away. Null for a screen that is not tmux.
 */
export function paneText(rows, status) {
  const { above, below } = status || { above: 0, below: guessPanes(rows.at(-1), 1, rows.length).length };
  if (!status && !below) return null;
  return rows.slice(above, rows.length - below).map((row) => row.trimEnd()).join('\n');
}

// Pasted or composed text, as opposed to single keys, which are commands while
// tmux is scrolled back.
export const isPastedText = (data) => data.startsWith('\x1b[200~') || (data.length > 1 && !data.startsWith('\x1b'));

/**
 * 'copy', 'paste' or null for a key press. Ctrl+C only copies while text is
 * selected, so it still interrupts a program otherwise.
 */
export function clipboardShortcut(event, { enabled, mac, hasSelection }) {
  if (event.type !== 'keydown' || event.altKey) return null;
  const key = event.key.toLowerCase();
  // The browser already handles Cmd+C and Cmd+V.
  if (mac) return null;
  if (event.key === 'Insert') {
    if (event.shiftKey && !event.ctrlKey) return 'paste';
    return event.ctrlKey && !event.shiftKey && hasSelection ? 'copy' : null;
  }
  if (!event.ctrlKey || event.metaKey || (key !== 'c' && key !== 'v')) return null;
  if (event.shiftKey) return key === 'c' ? 'copy' : 'paste';
  if (!enabled) return null;
  if (key === 'v') return 'paste';
  return hasSelection ? 'copy' : null;
}

/** Text from an OSC 52 "set clipboard" request, or null. Reading is never answered. */
export function clipboardFromOsc52(payload) {
  const at = payload.indexOf(';');
  const data = payload.slice(at + 1);
  if (at < 0 || !data || data === '?' || data.length > 1_400_000) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  } catch { return null; }
}
