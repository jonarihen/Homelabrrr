import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import '@xterm/xterm/css/xterm.css';
import { terminalOptions, THEMES } from '../../utils/consoleSettings.js';
import { clipboardFromOsc52, clipboardShortcut, edgeScroll, guessPanes, isNanoTitle, paneAt, wheelKeys, wheelLines } from '../../utils/terminalInput.js';
import { lastCommand } from '../../utils/terminalCommands.js';
import { findLinks, safeUrl } from '../../utils/terminalLinks.js';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const FONT_WAIT_MS = 1500;
const EDGE_SCROLL_MS = 80;
const MAX_PROMPTS = 20;

// Undo what a program that lost its connection left switched on: the second
// screen, mouse reporting, bracketed paste, a hidden cursor, colours.
const LEAVE_PROGRAM = '\x1b[?1049l\x1b[?1000;1002;1003;1006l\x1b[?2004l\x1b[?1l\x1b[?25h\x1b[0m';

// The text of one buffer row, with the cell each character sits in.
function readRow(buffer, y) {
  const line = buffer.getLine(y);
  if (!line) return null;
  let text = '';
  const columns = [];
  const cell = buffer.getNullCell();
  for (let x = 0; x < line.length; x += 1) {
    line.getCell(x, cell);
    if (cell.getWidth() === 0) continue; // second half of a wide character
    const chars = cell.getChars() || ' ';
    for (let i = 0; i < chars.length; i += 1) columns.push(x);
    text += chars;
  }
  return { text, columns, wrapped: line.isWrapped };
}

// Everything up to the cursor, with wrapped rows joined into their line.
function readLines(buffer) {
  const lines = [];
  for (let y = 0; y <= buffer.baseY + buffer.cursorY; y += 1) {
    const row = buffer.getLine(y);
    const text = row.translateToString(!buffer.getLine(y + 1)?.isWrapped);
    if (row.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines;
}

const count = (text) => { const lines = text.split('\n').length; return `${lines.toLocaleString('en')} ${lines === 1 ? 'line' : 'lines'}`; };
const shorten = (text) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

/**
 * One terminal, bound to one channel of a console connection. It outlives the
 * connection: after a reconnect the earlier output is still there. `session` is
 * the id of the tmux session it shows, if it was opened as one.
 */
export default function TerminalView({ ref, connection, channel, session, settings, active, focused = true, ended, onReconnect, onTitle, onActivity }) {
  const boxRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const searchRef = useRef(null);
  const cancelDrag = useRef(null);
  const [ready, setReady] = useState(false);
  const [hovered, setHovered] = useState('');
  const [chip, setChip] = useState(null); // { text, copy? }
  const [flash, setFlash] = useState(false);
  const chipTimer = useRef(null);

  // The terminal is created once, so its handlers read the current values here.
  const live = useRef({});

  const showChip = (value, ms = 1600) => {
    clearTimeout(chipTimer.current);
    setChip(value);
    if (ms) chipTimer.current = setTimeout(() => setChip(null), ms);
  };
  const copyText = async (text, message = 'Copied') => {
    // Hidden shells keep processing output, including OSC 52. They must
    // leave the clipboard alone while the user works elsewhere.
    if (!text || !live.current.active) return;
    try {
      await navigator.clipboard.writeText(text);
      showChip({ text: message });
    } catch {
      // Browsers may insist on a click before a page touches the clipboard.
      showChip({ text: 'Text is ready to copy', copy: text }, 0);
    }
  };

  // The text left of the cursor when somebody starts to type is usually the
  // prompt. It is how the last command is found again.
  const prompts = useRef({ seen: [], typing: false });

  // what: 'output' | 'command' (with its output) | 'all'
  const copyPart = async (what) => {
    const term = termRef.current;
    if (!term) return;
    term.focus();
    const sorry = (text) => showChip({ text }, 4000);
    let lines;
    if (session) {
      // The terminal only shows a window onto tmux; tmux has the history.
      let reply;
      try { reply = await connection.tmux('capture', { session }); }
      catch (err) { sorry(err.message); return; }
      if (reply.fullScreen && what !== 'all') { sorry('Not possible while a full-screen program is open.'); return; }
      lines = reply.text.split('\n');
    } else {
      if (term.buffer.active.type === 'alternate') { sorry('Not possible while a full-screen program is open. Sessions opened from the tmux menu can be copied.'); return; }
      lines = readLines(term.buffer.active);
    }
    if (what === 'all') {
      const text = lines.join('\n').trim();
      copyText(text, `Copied ${count(text)}`);
      return;
    }
    const found = lastCommand(lines, prompts.current.seen);
    if (!found) { sorry('No command found here.'); return; }
    if (what === 'output' && !found.output) { sorry(`“${shorten(found.command)}” printed nothing.`); return; }
    const text = what === 'output' ? found.output : `${found.line}\n${found.output}`.trim();
    const name = !found.command ? 'the output' : `${what === 'output' ? 'the output of ' : ''}“${shorten(found.command)}”`;
    copyText(text, `Copied ${name}, ${count(text)}`);
  };
  const copyPartRef = useRef(copyPart);
  copyPartRef.current = copyPart;

  live.current = { connection, channel, session, settings, ended, onReconnect, onTitle, copyText, active, onActivity };

  useImperativeHandle(ref, () => ({
    focus: () => { if (live.current.active) termRef.current?.focus(); },
    copyPart: (what) => copyPartRef.current(what),
    find: (query, backwards) => {
      const options = { decorations: { matchBackground: '#5c400a', matchOverviewRuler: '#ffb224', activeMatchBackground: '#ff5a1f', activeMatchColorOverviewRuler: '#ff5a1f' } };
      if (!query) { searchRef.current?.clearDecorations(); return false; }
      return backwards ? searchRef.current?.findPrevious(query, options) : searchRef.current?.findNext(query, options);
    },
    endFind: () => { searchRef.current?.clearDecorations(); termRef.current?.focus(); },
  }), []);

  useEffect(() => {
    let disposed = false;
    const cleanups = [];
    const box = boxRef.current;
    const on = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      cleanups.push(() => target.removeEventListener(type, handler, options));
    };

    (async () => {
      const [{ Terminal }, { FitAddon }, { SearchAddon }, { Unicode11Addon }] = await Promise.all([
        import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/addon-search'), import('@xterm/addon-unicode11'),
        // Cell size is measured once at start, so the font has to be there.
        Promise.race([document.fonts?.load(`${live.current.settings.fontSize}px 'IBM Plex Mono'`), new Promise((r) => setTimeout(r, FONT_WAIT_MS))]).catch(() => {}),
      ]);
      if (disposed) return;

      const mouseReported = () => term.modes.mouseTrackingMode !== 'none';
      const wantsLink = (event) => event.button === 0 && (live.current.settings.linkClick === 'click' || event.ctrlKey || event.metaKey);
      const openLink = (uri) => {
        const url = safeUrl(uri);
        if (url) window.open(url, '_blank', 'noopener,noreferrer');
      };
      let link = '';
      const hover = (_event, uri) => { link = uri; setHovered(uri); };
      const leave = () => { link = ''; setHovered(''); };
      // Dragging across a link selects text; that is not a click on it.
      const activate = (event, uri) => { if (wantsLink(event) && !term.hasSelection()) openLink(uri); };

      const term = new Terminal({
        ...terminalOptions(live.current.settings),
        allowProposedApi: true, // character widths and search highlights
        macOptionClickForcesSelection: true,
        linkHandler: { activate, hover, leave },
      });
      const fit = new FitAddon();
      const search = new SearchAddon();
      term.loadAddon(fit);
      term.loadAddon(search);
      term.loadAddon(new Unicode11Addon());
      term.unicode.activeVersion = '11'; // emoji take two cells, as programs expect
      term.open(box);
      cleanups.push(() => term.dispose());
      termRef.current = term;
      fitRef.current = fit;
      searchRef.current = search;

      term.registerLinkProvider({
        provideLinks(y, callback) {
          const buffer = term.buffer.active;
          const links = findLinks((row) => readRow(buffer, row), y - 1, term.cols);
          callback(links.map(({ url, start, end }) => ({
            text: url,
            range: { start: { x: start.x + 1, y: start.y + 1 }, end: { x: end.x + 1, y: end.y + 1 } },
            activate, hover, leave,
          })));
        },
      });
      // A program that uses the mouse would get the click too, and try to open
      // the link on the server. Keep clicks on links to ourselves.
      let pressed = null;
      on(box, 'mousedown', (event) => {
        if (!link || !mouseReported() || !wantsLink(event)) return;
        event.preventDefault();
        event.stopPropagation();
        pressed = { uri: link, x: event.clientX, y: event.clientY };
        term.focus();
      }, true);
      on(box, 'mouseup', (event) => {
        if (!pressed) return;
        event.stopPropagation();
        const { uri, x, y } = pressed;
        pressed = null;
        if (Math.abs(event.clientX - x) + Math.abs(event.clientY - y) < 6) openLink(uri);
      }, true);

      // Dragging a selection past the edge scrolls. The terminal does that itself
      // for its own output, but a program that handles the mouse (tmux, vim) has
      // to scroll, and hears nothing more once the mouse has left. So go on for
      // it: turn the wheel where the drag began.
      //
      // tmux needs more care. It knows only its panes: a button let go over the
      // status line copies nothing, and a wheel that reaches the end of the
      // history leaves it, selection and all. So downwards it gets mouse moves at
      // the edge of the pane instead, and the button is let go inside the pane.
      let drag = null;
      const endDrag = () => { clearInterval(drag?.timer); drag = null; };
      cleanups.push(endDrag);
      const grid = () => {
        const rect = term.element.querySelector('.xterm-screen').getBoundingClientRect();
        return { left: rect.left, top: rect.top, bottom: rect.bottom, cellWidth: rect.width / term.cols, cellHeight: rect.height / term.rows };
      };
      const middleOf = ({ left, top, cellWidth, cellHeight }, col, row) => ({ clientX: left + (col + 0.5) * cellWidth, clientY: top + (row + 0.5) * cellHeight });
      const scrollOn = () => {
        const cells = grid();
        const { pane, clientX, clientY } = drag;
        const steps = edgeScroll(drag.y, pane ? { top: cells.top + pane.top * cells.cellHeight, bottom: cells.top + (pane.bottom + 1) * cells.cellHeight } : cells);
        for (let i = 0; i < Math.abs(steps); i += 1) {
          if (pane && steps > 0) {
            // Each time it comes back to the last row, tmux moves on by a line.
            for (const row of [-1, 0, -1, 0, -1, 0]) {
              document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, ...middleOf(cells, drag.col, pane.bottom + row) }));
            }
          } else {
            term.element.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.sign(steps), deltaMode: WheelEvent.DOM_DELTA_LINE, clientX, clientY, bubbles: true, cancelable: true }));
          }
        }
      };
      on(box, 'mousedown', (event) => {
        const follows = ['drag', 'any'].includes(term.modes.mouseTrackingMode);
        if (event.button !== 0 || !follows || event.shiftKey || (IS_MAC && event.altKey)) return;
        endDrag();
        const { clientX, clientY } = event;
        const { left, top, cellWidth, cellHeight } = grid();
        // The margin around the text belongs to the nearest cell.
        const clamp = (value, count) => Math.min(Math.max(Math.floor(value), 0), count - 1);
        const col = clamp((clientX - left) / cellWidth, term.cols);
        const row = clamp((clientY - top) / cellHeight, term.rows);
        const { session, connection: target } = live.current;
        const buffer = term.buffer.active;
        const mine = { clientX, clientY, y: clientY, col, moved: false, timer: setInterval(scrollOn, EDGE_SCROLL_MS) };
        mine.pane = session ? null : paneAt(guessPanes(buffer.getLine(buffer.viewportY + term.rows - 1)?.translateToString(true), term.cols, term.rows), col, row);
        drag = mine;
        if (session) target?.tmux('layout', { session }).then(({ panes = [] }) => { mine.pane = paneAt(panes, col, row); }).catch(() => {});
      });
      on(document, 'mousemove', (event) => {
        if (!drag || !event.isTrusted) return;
        // The button was let go outside the browser.
        if (!(event.buttons & 1)) { endDrag(); return; }
        drag.y = event.clientY;
        drag.moved = true;
      });
      on(document, 'mouseup', (event) => {
        if (!drag) return;
        const { pane, moved } = drag;
        endDrag();
        if (!pane || !moved) return;
        const cells = grid();
        const col = Math.floor((event.clientX - cells.left) / cells.cellWidth);
        const row = Math.floor((event.clientY - cells.top) / cells.cellHeight);
        const inside = { col: Math.min(Math.max(col, pane.left), pane.right), row: Math.min(Math.max(row, pane.top), pane.bottom) };
        if (inside.col === col && inside.row === row) return;
        event.stopImmediatePropagation();
        document.dispatchEvent(new MouseEvent('mouseup', { button: 0, ...middleOf(cells, inside.col, inside.row) }));
      }, true);
      on(window, 'blur', endDrag);

      // Wheel in a full-screen program that did not ask for the mouse. Mode
      // 1007 is how such a program says it does not want that translation.
      let translateWheel = true;
      for (const final of ['h', 'l']) {
        term.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
          if (params.includes(1007)) translateWheel = final === 'h';
          return false;
        });
      }
      let carried = 0;
      term.attachCustomWheelEventHandler((event) => {
        if (term.buffer.active.type !== 'alternate' || mouseReported() || event.ctrlKey) return true;
        event.preventDefault();
        const { settings: current, connection: target, channel: id } = live.current;
        const step = wheelLines(event, current.wheelInApps === 'pages' ? 1 : current.scrollSpeed, carried);
        carried = step.carried;
        const firstRow = term.buffer.active.getLine(term.buffer.active.viewportY)?.translateToString(true);
        const keys = translateWheel && wheelKeys(step.lines, {
          mode: current.wheelInApps, nano: isNanoTitle(firstRow), applicationCursor: term.modes.applicationCursorKeysMode,
        });
        if (keys) target?.input(id, keys);
        return false;
      });

      term.attachCustomKeyEventHandler((event) => {
        if (!live.current.active) return false;
        const action = clipboardShortcut(event, { enabled: live.current.settings.shortcutCopyPaste, mac: IS_MAC, hasSelection: term.hasSelection() });
        if (action === 'copy') {
          event.preventDefault();
          live.current.copyText(term.getSelection());
          term.clearSelection();
        }
        // For paste the browser's own paste event does the work.
        return !action;
      });
      // Listens on the page: a selection dragged past the edge ends outside.
      let selecting = false;
      cancelDrag.current = () => { endDrag(); selecting = false; pressed = null; };
      on(box, 'mousedown', (event) => { selecting = event.button === 0; });
      on(document, 'mouseup', () => {
        if (selecting && live.current.settings.copyOnSelect && term.hasSelection()) live.current.copyText(term.getSelection());
        selecting = false;
      });
      on(box, 'contextmenu', async (event) => {
        if (live.current.settings.rightClick !== 'paste' || (mouseReported() && !event.shiftKey)) return;
        event.preventDefault();
        if (term.hasSelection()) { live.current.copyText(term.getSelection()); term.clearSelection(); return; }
        try {
          const connection = live.current.connection;
          const text = await navigator.clipboard.readText();
          if (!disposed && live.current.active && live.current.connection === connection) term.paste(text);
        }
        catch { showChip({ text: 'The browser blocked pasting. Use Ctrl+V, or allow clipboard access for this site.' }, 4000); }
      });
      term.parser.registerOscHandler(52, (payload) => {
        const text = live.current.settings.remoteClipboard ? clipboardFromOsc52(payload) : null;
        if (text) live.current.copyText(text);
        return true;
      });
      term.onBell(() => {
        if (live.current.settings.bell !== 'flash') return;
        setFlash(true);
        setTimeout(() => setFlash(false), 150);
      });
      term.onTitleChange((title) => live.current.onTitle?.(title));
      const notePrompt = (data) => {
        const { seen, typing } = prompts.current;
        // Answers of the terminal itself and mouse reports are not typing; the
        // arrows that browse the history are.
         
        if (/^\x1b(?!O?\[?[AB]$|\[200~)/.test(data)) return;
         
        const done = /[\r\x03\x04]/.test(data);
        prompts.current.typing = !done;
        if (typing) return;
        const buffer = term.buffer.active;
        const left = buffer.getLine(buffer.baseY + buffer.cursorY)?.translateToString(false, 0, buffer.cursorX) || '';
        const prompt = left.slice(left.lastIndexOf('│') + 1); // right of a pane border
        if (prompt.trim()) prompts.current.seen = [...seen.filter((text) => text !== prompt), prompt].slice(-MAX_PROMPTS);
      };
      term.onData((data) => {
        notePrompt(data);
        const { ended: over, onReconnect: again, connection: target, channel: id } = live.current;
        if (over) { if (data === '\r') again?.(); return; }
        target?.input(id, data);
      });
      term.onResize(({ cols, rows }) => live.current.connection?.resize(live.current.channel, cols, rows));

      const refit = () => { if (box.clientWidth && box.clientHeight) fit.fit(); };
      refit();
      const observer = new ResizeObserver(refit);
      observer.observe(box);
      cleanups.push(() => observer.disconnect());
      setReady(true);
    })();

    return () => {
      disposed = true;
      cancelDrag.current = null;
      clearTimeout(chipTimer.current);
      for (const undo of cleanups.reverse()) undo();
      termRef.current = null;
    };
  }, []);

  // Output of the current connection; on a new one, first tidy up after the old.
  const seen = useRef(null);
  const notified = useRef(false);
  useEffect(() => {
    const term = termRef.current;
    if (!ready || !connection || !term) return undefined;
    if (seen.current && seen.current !== connection) term.write(`${LEAVE_PROGRAM}\r\n\x1b[2m── reconnected ──\x1b[0m\r\n`);
    seen.current = connection;
    connection.resize(channel, term.cols, term.rows);
    return connection.listen(channel, (bytes) => {
      term.write(bytes);
      // Notify once per hidden interval without putting output into React state.
      if (!live.current.active && !notified.current && bytes.length && live.current.onActivity) {
        notified.current = true;
        live.current.onActivity(channel);
      }
    });
  }, [ready, connection, channel]);

  useEffect(() => {
    if (!ready || !ended) return;
    termRef.current?.write(`${LEAVE_PROGRAM}\r\n\x1b[33m${ended} Press Enter to reconnect.\x1b[0m\r\n`);
  }, [ready, ended]);

  useEffect(() => {
    const term = termRef.current;
    if (!ready || !term) return;
    Object.assign(term.options, terminalOptions(settings), { scrollSensitivity: settings.scrollSpeed / 3 });
    if (boxRef.current?.clientWidth) fitRef.current?.fit();
  }, [ready, settings]);

  useLayoutEffect(() => {
    if (!active) cancelDrag.current?.();
    // In split view the old terminal can remain visible. Release its keyboard
    // input immediately, even when the new pane has no ready terminal.
    if ((!focused || !active) && boxRef.current?.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }, [active, focused]);

  useEffect(() => {
    if (!ready || !active) return undefined;
    notified.current = false;
    // After the layout with this terminal visible has settled.
    const frame = requestAnimationFrame(() => {
      if (boxRef.current?.clientWidth) fitRef.current?.fit();
      if (!live.current.active || !focused || document.querySelector('[role="dialog"]')) return;
      const pane = boxRef.current?.closest('[data-workspace-pane]');
      const field = document.activeElement;
      if (pane?.contains(field) && field.matches('input, select, [contenteditable=true], textarea:not(.xterm-helper-textarea)')) return;
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, active, focused]);

  const { background } = (THEMES[settings.theme] || THEMES.homelabrrr).colors;
  return (
    <div className={`absolute inset-0 ${active ? '' : 'invisible'}`} style={{ background }}>
      {/* The margin is padding of the terminal, so a selection can start in it. */}
      <div ref={boxRef} className="absolute inset-0 overflow-hidden [&>.xterm]:h-full [&>.xterm]:p-1 [&_.xterm-viewport]:!bg-transparent" />
      {flash && <div aria-hidden="true" className="pointer-events-none absolute inset-0 border-2 border-yellow-500" />}
      {hovered && (
        <p className="pointer-events-none absolute bottom-0 left-0 max-w-full truncate border border-gray-700 bg-gray-950 px-2 py-1 font-mono text-[11px] text-gray-300">
          {settings.linkClick === 'ctrl' ? `${IS_MAC ? 'Cmd' : 'Ctrl'}+click: ` : ''}{hovered}
        </p>
      )}
      {chip && (
        <div role="status" className="absolute bottom-2 right-3 flex items-center gap-3 border border-gray-700 bg-gray-950 px-3 py-1.5 text-xs text-gray-200">
          {chip.text}
          {chip.copy && <button type="button" onClick={() => copyText(chip.copy)} className="text-orange-400 hover:text-orange-300">Copy</button>}
          {chip.copy && <button type="button" onClick={() => setChip(null)} className="text-gray-400 hover:text-white">Dismiss</button>}
        </div>
      )}
    </div>
  );
}
