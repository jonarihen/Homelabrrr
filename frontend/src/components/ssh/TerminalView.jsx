import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import '@xterm/xterm/css/xterm.css';
import { terminalOptions, THEMES } from '../../utils/consoleSettings.js';
import { clipboardFromOsc52, clipboardShortcut, isNanoTitle, wheelKeys, wheelLines } from '../../utils/terminalInput.js';
import { findLinks, safeUrl } from '../../utils/terminalLinks.js';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const FONT_WAIT_MS = 1500;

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

/**
 * One terminal, bound to one channel of a console connection. It outlives the
 * connection: after a reconnect the earlier output is still there.
 */
export default function TerminalView({ ref, connection, channel, settings, active, ended, onReconnect, onTitle }) {
  const boxRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const searchRef = useRef(null);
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
  const copyText = async (text) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showChip({ text: 'Copied' });
    } catch {
      // Browsers may insist on a click before a page touches the clipboard.
      showChip({ text: 'Text is ready to copy', copy: text }, 0);
    }
  };

  live.current = { connection, channel, settings, ended, onReconnect, onTitle, copyText };

  useImperativeHandle(ref, () => ({
    focus: () => termRef.current?.focus(),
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
        const action = clipboardShortcut(event, { enabled: live.current.settings.shortcutCopyPaste, mac: IS_MAC, hasSelection: term.hasSelection() });
        if (action === 'copy') {
          event.preventDefault();
          live.current.copyText(term.getSelection());
          term.clearSelection();
        }
        // For paste the browser's own paste event does the work.
        return !action;
      });
      on(box, 'mouseup', () => { if (live.current.settings.copyOnSelect && term.hasSelection()) live.current.copyText(term.getSelection()); });
      on(box, 'contextmenu', async (event) => {
        if (live.current.settings.rightClick !== 'paste' || (mouseReported() && !event.shiftKey)) return;
        event.preventDefault();
        if (term.hasSelection()) { live.current.copyText(term.getSelection()); term.clearSelection(); return; }
        try { term.paste(await navigator.clipboard.readText()); }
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
      term.onData((data) => {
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
      clearTimeout(chipTimer.current);
      for (const undo of cleanups.reverse()) undo();
      termRef.current = null;
    };
  }, []);

  // Output of the current connection; on a new one, first tidy up after the old.
  const seen = useRef(null);
  useEffect(() => {
    const term = termRef.current;
    if (!ready || !connection || !term) return undefined;
    if (seen.current && seen.current !== connection) term.write(`${LEAVE_PROGRAM}\r\n\x1b[2m── reconnected ──\x1b[0m\r\n`);
    seen.current = connection;
    connection.resize(channel, term.cols, term.rows);
    return connection.listen(channel, (bytes) => term.write(bytes));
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

  useEffect(() => {
    if (!ready || !active) return undefined;
    // After the layout with this terminal visible has settled.
    const frame = requestAnimationFrame(() => {
      if (boxRef.current?.clientWidth) fitRef.current?.fit();
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, active]);

  const { background } = (THEMES[settings.theme] || THEMES.homelabrrr).colors;
  return (
    <div className={`absolute inset-0 ${active ? '' : 'invisible'}`} style={{ background }}>
      <div ref={boxRef} className="absolute inset-1 overflow-hidden" />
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
