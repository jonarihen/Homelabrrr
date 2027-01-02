import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import api from '../api.js';
import { useConsoleSettings } from '../contexts/ConsoleSettingsContext.jsx';
import { useConfirm } from '../contexts/FeedbackContext.jsx';
import { UNSAVED_FILE } from '../hooks/useUnsavedChangesGuard.js';
import { routeNode } from '../utils/nodeRef.js';
import { CONNECTED, CONNECTING, CONNECTION_LOST, DISCONNECTED, canReconnect, isConnected } from '../utils/consoleStatus.js';
import { isTouch, useKeyboardOpen, usePhone, useTouch } from '../utils/touchDevice.js';
import ActionMenu, { MoreMenu } from './ActionMenu.jsx';
import Modal from './Modal.jsx';
import SFTPBrowser from './SFTPBrowser.jsx';
import ConsoleSettingsForm from './ssh/ConsoleSettingsForm.jsx';
import SshSignIn from './ssh/SshSignIn.jsx';
import TerminalView from './ssh/TerminalView.jsx';
import KeyBar from './ssh/KeyBar.jsx';
import SavedCommands from './ssh/SavedCommands.jsx';
import TmuxMenu, { TmuxSessions } from './ssh/TmuxMenu.jsx';
import WriteSheet from './ssh/WriteSheet.jsx';
import { openConsoleConnection } from './ssh/consoleConnection.js';
import { MAIN, resolveSessions, restoreTabs, terminalLayout } from '../utils/workspaceTerminals.js';
import { KEYS_FOR, consoleShortcut, inField } from '../utils/consoleShortcuts.js';
import { SAVED } from '../utils/keyBar.js';
import { cycle, moveItem } from '../utils/workspaceLayout.js';
import useConsoleRecovery from '../hooks/useConsoleRecovery.js';
import useKeyModifiers from '../hooks/useKeyModifiers.js';
import useWorkspaceReorder from '../hooks/useWorkspaceReorder.js';

const MAX_TERMINALS = 8;
const SHELLS_ENDED = 'The shells ended while the connection was gone.';
// The portal refused, as opposed to not being reachable or having a bad moment.
const refused = (err) => !err.isAxiosError || (err.response && err.response.status < 500 && err.response.status !== 429);

/**
 * The SSH console of one VM: sign-in, then terminals (shells and tmux sessions)
 * and a file browser over the same login. `leading` and `trailing` are placed
 * in the toolbar, so a page needs no second bar of its own. A phone has room for
 * a single row: there `trailing` is left out, and `menu` adds to its actions.
 * `files` goes to the file browser after signing in. `login` are details to sign
 * in with that somebody has just entered elsewhere (SshSignIn). `onUnsaved` hears
 * whether a file is open with changes that closing the console would lose.
 */
export default function SSHSessionPanel({ vm, visible = true, leading, trailing, menu = [], workspace, workspaceId, onLayout, onStatus, focused = true, onActivity, tabRequest, files = false, onUnsaved, login, onSignedIn }) {
  const confirm = useConfirm();
  const { settings, update: updateSettings } = useConsoleSettings();
  const touch = useTouch();
  const phone = usePhone();
  const keyboard = useKeyboardOpen();
  const { modifiers, take: takeModifiers, toggle: toggleModifier } = useKeyModifiers();
  const [writing, setWriting] = useState(false);
  const [adding, setAdding] = useState(false); // the phone's sheet for shells and tmux
  const [commanding, setCommanding] = useState(false); // the saved commands
  const loginRef = useRef(null); // { mintToken, keyId, passphrase, target }
  const connectionRef = useRef(null);
  const attempt = useRef(0); // outdates a reconnect that is still waiting for its token
  const [connection, setConnection] = useState(null);
  const [status, setStatus] = useState(CONNECTING);
  const [problem, setProblem] = useState('');
  const [refusedKey, setRefusedKey] = useState(false); // the VM did not accept it
  const [review, setReview] = useState('');
  const [initial] = useState(() => restoreTabs(workspace));
  const [tabs, renderTabs] = useState(initial.tabs);
  const [view, setView] = useState(initial.view); // a terminal id, or 'files'
  const [renewed, setRenewed] = useState(initial.renewed); // shells that were open before, and had to start again
  const [restoring, setRestoring] = useState(false);
  const [creating, setCreating] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [tmux, setTmux] = useState({ installed: false, sessions: [] });
  const [sftp, setSftp] = useState({ token: null, connecting: false, error: '' });
  const unsaved = useRef(false); // a file in the editor
  const noteUnsaved = useCallback((value) => { unsaved.current = value; onUnsaved?.(value); }, [onUnsaved]);
  const [finding, setFinding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const terminals = useRef({});
  const nextTab = useRef(1);
  const nextShell = useRef(Math.max(1, ...initial.tabs.map((tab) => tab.number || 0)) + 1);
  const tabsRef = useRef(tabs);
  // WebSocket close and tmux restore messages can arrive in the same render
  // batch. Publish each change to the next message handler immediately.
  const setTabs = useCallback((change) => {
    const next = typeof change === 'function' ? change(tabsRef.current) : change;
    tabsRef.current = next;
    renderTabs(next);
  }, []);
  const lastTerminal = useRef(initial.view);
  const verifiedIdentity = useRef(workspace?.identity);
  // { firstSession } until the tmux tabs of a new connection are in place. A
  // connection that breaks off before that has to do it when it comes back.
  const unrestored = useRef(null);
  const [unread, setUnread] = useState([]);
  const mark = useCallback((id) => setUnread((ids) => ids.includes(id) ? ids : [...ids, id]), []);
  // Keep the open terminal's tab in view in a strip that scrolls, its close
  // button included. Not scrollIntoView: that can move the page as well.
  const stripRef = useRef(null);
  useEffect(() => {
    const strip = stripRef.current;
    const open = strip?.querySelector('[aria-selected=true]')?.parentElement.getBoundingClientRect();
    if (!open) return;
    const edges = strip.getBoundingClientRect();
    strip.scrollLeft += Math.max(0, open.right - edges.right) + Math.min(0, open.left - edges.left);
  }, [view, tabs, visible, phone, connection]);
  const reorder = useWorkspaceReorder((id, index) => setTabs((current) => moveItem(current, id, index)));

  // A hidden modal would still trap focus and lock scrolling on the next page.
  useEffect(() => {
    if (visible) return;
    setSettingsOpen(false); setWriting(false); setAdding(false); setCommanding(false);
  }, [visible]);

  useEffect(() => {
    if (!unread.length) return;
    const remaining = unread.filter((id) => !(visible && view === id) && tabs.some((tab) => tab.id === id));
    if (remaining.length !== unread.length) setUnread(remaining);
  }, [tabs, view, visible, unread]);
  useEffect(() => { onActivity?.(unread.length); }, [onActivity, unread.length]);

  useEffect(() => {
    if (connection) onStatus?.(status, loginRef.current.target);
  }, [connection, status, onStatus]);

  useEffect(() => {
    if (view !== 'files') lastTerminal.current = view;
    // Files is a temporary view. After the initial restore, tab edits still
    // belong to this login while browsing files or reading a disconnected shell.
    if (connection && !restoring && loginRef.current?.identity === verifiedIdentity.current && onLayout) {
      onLayout(terminalLayout(tabs, lastTerminal.current, verifiedIdentity.current));
    }
  }, [tabs, view, connection, restoring, onLayout]);

  const removeTab = useCallback((id) => {
    const rest = tabsRef.current.filter((tab) => tab.id !== id);
    if (!rest.length) return; // the last one stays, with its output and the way back
    const index = tabsRef.current.findIndex((tab) => tab.id === id);
    setTabs(rest);
    setView((current) => (current === id ? rest[Math.max(0, index - 1)].id : current));
  }, [setTabs]);

  const start = useCallback((token, { firstSession = '', notice = '', from = null } = {}) => {
    connectionRef.current?.end();
    setStatus(CONNECTING);
    setRestoring(!from);
    setProblem('');
    setRefusedKey(false);
    let next = null;
    let alive = false;
    next = openConsoleConnection(token, {
      from,
      onStatus: (value, message, code) => {
        if (connectionRef.current !== next) return;
        alive = value === CONNECTED;
        setStatus(value);
        setProblem(message);
        setRefusedKey(code === 'SSH_AUTHENTICATION_FAILED');
        if (value !== CONNECTED) {
          if (canReconnect(value)) setRestoring(false);
          return;
        }
        verifiedIdentity.current = loginRef.current.identity;
        if (from) {
          // The same shells go on. Some may have ended meanwhile, and others
          // were asked for when the server could no longer hear it.
          for (const tab of tabsRef.current) {
            if ((tab.kind !== 'shell' && !tab.session) || next.resumed.includes(tab.id)) continue;
            if (from.opened.includes(tab.id)) removeTab(tab.id);
            else next.open(tab.id, tab);
          }
          // Closed here while nobody could tell the server.
          for (const id of next.resumed) if (!tabsRef.current.some((tab) => tab.id === id)) next.close(id);
          if (!unrestored.current) return;
          setRestoring(true);
        } else {
          unrestored.current = { firstSession };
          if (notice) setProblem(notice);
          for (const tab of tabsRef.current) if (tab.id !== 'main' && tab.kind === 'shell') next.open(tab.id, tab);
        }
        // tmux can reuse a numeric ID after a restart. Resolve names against
        // this login before attaching, including on an ordinary reconnect.
        const restore = async ({ firstSession: name }) => {
          let reply = await next.tmux('list');
          if (connectionRef.current !== next) return;
          setTmux(reply);
          if (name && reply.installed) {
            if (!reply.sessions.some((s) => s.name === name)) {
              reply = await next.tmux('create', { name });
              if (connectionRef.current !== next) return;
              setTmux(reply);
            }
            if (reply.sessions.some((s) => s.name === name)) {
              tabsRef.current = [...tabsRef.current, { id: 'default', kind: 'tmux', title: name }];
              setView('default');
            }
          }
          const resolved = resolveSessions(tabsRef.current, reply.sessions, settings.tmuxMouse);
          for (const tab of resolved) if (tab.session) next.open(tab.id, tab);
          setTabs(resolved);
          unrestored.current = null;
        };
        const task = unrestored.current;
        restore(task).catch((err) => {
          if (connectionRef.current !== next || !alive) return; // broken off: again when it is back
          unrestored.current = null;
          setTabs((current) => resolveSessions(current, [], settings.tmuxMouse));
          if (task.firstSession || tabsRef.current.some((tab) => tab.kind === 'tmux')) setProblem(err.message);
        }).finally(() => { if (connectionRef.current === next) setRestoring(false); });
      },
      onClosed: (id, message) => {
        if (connectionRef.current !== next) return;
        if (message) setProblem(message);
        removeTab(id);
      },
    });
    connectionRef.current = next;
    setConnection(next);
  }, [removeTab, setTabs, settings.tmuxMouse]);

  useEffect(() => () => { attempt.current += 1; connectionRef.current?.end(); connectionRef.current = null; }, []);

  const signedIn = useCallback((token, login) => {
    loginRef.current = login;
    onSignedIn?.();
    setReview('');
    const changed = !!workspace?.identity && login.identity !== workspace.identity;
    if (changed) {
      setTabs([MAIN]);
      setView('main');
      setRenewed([]);
    }
    const first = workspace && !workspace.identity && settings.workspaceTmux;
    start(token, { firstSession: first ? 'workspace-' + workspaceId : '', notice: login.notice || (changed ? 'The host key or account changed. Started a fresh shell without attaching to saved sessions.' : '') });
  }, [start, workspace, workspaceId, settings.workspaceTmux, setTabs, onSignedIn]);

  const reconnect = useCallback(async () => {
    if (!loginRef.current || reconnecting) return;
    setReconnecting(true);
    const mine = ++attempt.current;
    const current = () => mine === attempt.current;
    const fresh = async (notice) => {
      // The files have a session of their own, so a text being edited can stay.
      if (!unsaved.current) setSftp({ token: null, connecting: false, error: '' });
      setTabs((all) => (all.some((tab) => tab.id === 'main') ? all : [MAIN, ...all]));
      setView((id) => (id === 'files' && !unsaved.current ? 'main' : id));
      const token = await loginRef.current.mintToken();
      if (current()) start(token, { notice });
    };
    const from = status === CONNECTION_LOST ? connectionRef.current?.handover : null;
    try {
      if (!from) { await fresh(); return; }
      let token;
      try { token = await loginRef.current.mintToken(from.id); }
      catch (err) {
        if (!current() || !refused(err)) return; // still lost, so it tries again
        // Out of a pocket, a terminal should be ready to use. On a computer the
        // old output may matter more, so that waits for Enter.
        if (err.response?.status === 410 && isTouch()) { await fresh(SHELLS_ENDED + ' This is a new one.'); return; }
        setProblem(err.response?.status === 410 ? SHELLS_ENDED : err.response?.data?.error || err.message);
        setStatus(DISCONNECTED);
        return;
      }
      if (current()) start(token, { from });
    } catch (err) {
      if (!current()) return;
      setProblem(err.response?.data?.error || err.message || 'Could not reconnect');
      setStatus(DISCONNECTED);
    } finally { setReconnecting(false); }
  }, [reconnecting, start, setTabs, status]);
  useConsoleRecovery({ connection, status, reconnecting, reconnect });

  const setFontSize = useCallback((fontSize) => updateSettings({ fontSize }), [updateSettings]);
  const openWriting = useCallback(() => setWriting(true), []);

  // `review`: 'form', or 'key' to get the key onto the VM first.
  const changeDetails = async (step = 'form') => {
    if (unsaved.current && !await confirm(UNSAVED_FILE)) return;
    attempt.current += 1;
    loginRef.current = null;
    connectionRef.current?.end();
    connectionRef.current = null;
    setSftp({ token: null, connecting: false, error: '' }); // it belongs to the old login
    setConnection(null);
    const saved = restoreTabs(workspace);
    setTabs(saved.tabs);
    setView(saved.view);
    setRenewed(saved.renewed);
    setTmux({ installed: false, sessions: [] });
    setReview(step);
  };

  const closeTab = (tab) => {
    if (isConnected(status) && (tab.kind === 'shell' || (tab.session && !restoring))) connection.close(tab.id);
    else removeTab(tab.id);
  };

  const openTab = (tab) => {
    const id = `t${nextTab.current++}`;
    setTabs((current) => [...current, { id, ...tab }]);
    setView(id);
    connection.open(id, { kind: tab.kind, session: tab.session, mouse: tab.mouse });
  };
  const openSession = (session) => {
    const existing = tabs.find((tab) => tab.session === session.id)
      || tabs.find((tab) => tab.kind === 'tmux' && !tab.session && tab.title === session.name);
    if (existing && !existing.session) {
      const restored = { ...existing, session: session.id, mouse: settings.tmuxMouse };
      setTabs((current) => current.map((tab) => tab.id === restored.id ? restored : tab));
      connection.open(restored.id, restored);
    }
    if (existing?.session && existing.title !== session.name) {
      setTabs((current) => current.map((tab) => tab.id === existing.id ? { ...tab, title: session.name } : tab));
    }
    if (existing) setView(existing.id);
    else openTab({ kind: 'tmux', session: session.id, title: session.name, mouse: settings.tmuxMouse });
  };

  const recreate = async (name) => {
    setCreating(true);
    try {
      const reply = await connection.tmux('create', { name });
      if (connectionRef.current !== connection) return;
      setTmux(reply);
      const made = reply.sessions.find((s) => s.id === reply.created);
      if (made) openSession(made);
    } catch (err) {
      if (connectionRef.current === connection) setProblem(err.message);
    } finally { setCreating(false); }
  };

  const mintSftpToken = async () => {
    const login = loginRef.current;
    const { data } = await api.post('/sftp/connect', { node: routeNode(vm), vmid: vm.vmid, keyId: login.keyId, passphrase: login.passphrase, workspaceServer: workspace?.id });
    if (loginRef.current === login) setSftp({ token: data.token, connecting: false, error: '' });
    return data.token;
  };
  const openFiles = async () => {
    if (!sftp.token) {
      setSftp({ token: null, connecting: true, error: '' });
      const login = loginRef.current;
      try { await mintSftpToken(); }
      catch (err) {
        if (loginRef.current === login) setSftp({ token: null, connecting: false, error: err.response?.data?.error || 'Could not open the files' });
        return;
      }
      if (loginRef.current !== login) return;
    }
    setView('files');
  };
  const startWithFiles = useEffectEvent(openFiles);
  const wantsFiles = useRef(files); // as soon as it is signed in
  useEffect(() => {
    if (!wantsFiles.current || !isConnected(status)) return;
    wantsFiles.current = false;
    startWithFiles();
  }, [status]);

  const connected = isConnected(status);
  // Broken off, but the portal still has the shells and it comes back by itself.
  const away = status === CONNECTION_LOST;
  const down = canReconnect(status) && !away;
  const terminal = terminals.current[view];
  // A new connection always opens its login shell, even after an explicit exit.
  const full = tabs.length + Number(!tabs.some((tab) => tab.id === MAIN.id)) >= MAX_TERMINALS;
  const selected = tabs.find((tab) => tab.id === view);
  const missing = selected?.kind === 'tmux' && !selected.session;
  const newShell = () => {
    const number = nextShell.current++;
    openTab({ kind: 'shell', title: `Shell ${number}`, number });
  };
  const toggleFiles = () => (view === 'files' ? setView(tabs.find((tab) => tab.id === lastTerminal.current)?.id ?? tabs[0].id) : openFiles());
  const openCommands = () => setCommanding(true);
  // The shortcuts that concern one server (utils/consoleShortcuts.js).
  const actions = {
    files: () => { if (connected && !sftp.connecting) toggleFiles(); },
    shell: () => {
      if (full) setProblem(`A connection can have ${MAX_TERMINALS} terminals. Close one first.`);
      else if (connected && !restoring) newShell();
    },
    copy: () => { if (view !== 'files') terminals.current[view]?.copyPart('output'); },
    commands: () => { if (connected && view !== 'files') openCommands(); },
  };

  // What the workspace asks of this server: { tab }, { step }, { files } or { action }.
  const onRequest = useEffectEvent((request) => {
    if (request.action) { actions[request.action](); return; }
    if (request.files) {
      if (isConnected(status)) openFiles();
      else wantsFiles.current = true;
      return;
    }
    if (request.step) {
      // The last autosaved selection can lag behind a quick switch.
      const ids = tabsRef.current.map((item) => item.id);
      setView((current) => cycle(ids, current, request.step));
      return;
    }
    const tab = tabsRef.current.find((item) => item.kind === request.tab.kind && item.title === request.tab.title);
    if (!tab) return;
    setView(tab.id);
    terminals.current[tab.id]?.focus();
  });
  useEffect(() => { if (tabRequest) onRequest(tabRequest); }, [tabRequest]);

  if (!connection) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {phone ? (leading || menu.length > 0) && (
          <div className="flex h-11 shrink-0 items-center border-b border-gray-800 bg-gray-900">
            {leading}<div className="flex-1" />
            {menu.length > 0 && <MoreMenu items={menu} />}
          </div>
        ) : (leading || trailing) && <Toolbar>{leading}<div className="flex-1" />{trailing}</Toolbar>}
        <div className="min-h-0 flex-1"><SshSignIn key={review || 'first'} vm={vm} workspaceServer={workspace?.id} focused={focused && visible} onStatus={onStatus} onConnect={signedIn} login={login} review={!!review} putKey={review === 'key'} problem={problem} /></div>
      </div>
    );
  }

  // Only tmux knows where its terminal is. Nothing tells for a plain shell: its
  // prompt could be that of another host or user.
  const behindFiles = tabs.find((tab) => tab.id === lastTerminal.current);
  const terminalFolder = connected && behindFiles?.session ? async () => (await connection.tmux('folder', { session: behindFiles.session })).folder : undefined;
  const typeIn = async (given, run, focus = true) => {
    const terminal = terminals.current[view];
    // A line end at the very end would be Enter.
    const text = run ? given : given.replace(/[\r\n]+$/, '');
    if (!run && text.includes('\n') && terminal?.runsLines() && !await confirm({
      title: 'Run these lines?', message: 'This shell cannot hold several lines for you to edit. All but the last one run as soon as they arrive.', confirmLabel: 'Run them',
    })) return;
    setCommanding(false);
    setWriting(false);
    // Once the dialog has given the focus back.
    requestAnimationFrame(() => { terminal?.write(text, run); if (focus) terminal?.focus(); });
  };
  // Before the terminal can send the keys on to the server.
  const onShortcut = (event) => {
    const action = actions[consoleShortcut(event.nativeEvent)];
    if (!action || inField(event.target) || document.querySelector('[role="dialog"]')) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  };
  const copyItems = [
    { label: 'Last output', hint: 'What the last command printed', icon: 'M4 6h16M4 10h16M4 14h10M4 18h7', onSelect: () => terminals.current[view]?.copyPart('output') },
    { label: 'Last command and output', icon: 'M5 7l4 4-4 4M12 15h7', onSelect: () => terminals.current[view]?.copyPart('command') },
    { label: 'Everything', hint: 'All that can still be scrolled back to', icon: 'M8 8h11v11H8zM5 16V5h11', onSelect: () => terminals.current[view]?.copyPart('all') },
  ];

  const tabStrip = (
    <div ref={stripRef} role="tablist" aria-label="Terminals" className={phone ? 'flex min-w-0 flex-1 items-center overflow-x-auto' : 'flex min-w-0 items-center overflow-x-auto @max-xl:order-last @max-xl:basis-full'}>
      {tabs.map((tab, index) => (
        <span key={tab.id} {...(workspace && reorder(tab.id, index))} className={`group data-[over]:bg-orange-500/25 flex ${phone ? 'h-11' : 'h-7'} shrink-0 items-center border-b-2 ${view === tab.id ? 'border-orange-600 text-white' : 'border-transparent text-gray-400 hover:text-white'}`}>
          <button type="button" role="tab" aria-selected={view === tab.id} aria-description={unread.includes(tab.id) ? 'New output' : undefined} onClick={() => setView(tab.id)} title={tab.kind === 'tmux' ? `tmux session ${tab.title}` : undefined} className={`max-w-[12rem] truncate px-2.5 text-xs ${phone ? 'h-full min-w-11' : ''}`}>
            {unread.includes(tab.id) && <span aria-hidden="true" title="New output" className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-sky-400 align-middle" />}
            {tab.title}
          </button>
          {tabs.length > 1 && !(workspace && tab.id === MAIN.id) && (
            <button type="button" onClick={() => closeTab(tab)} aria-label={tab.kind === 'tmux' ? `Detach from ${tab.title}` : `Close ${tab.title}`} title={tab.kind === 'tmux' ? 'Detach (the session keeps running)' : 'Close shell'} className={`text-gray-500 hover:text-white ${phone ? `h-full w-9 place-items-center ${view === tab.id ? 'grid' : 'hidden'}` : 'mr-1 p-0.5'}`}>
              <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          )}
        </span>
      ))}
    </div>
  );
  const phoneItems = [
    { label: view === 'files' ? 'Back to the terminal' : 'Files', icon: 'M3 6h6l2 2h10v11H3z', disabled: sftp.connecting || !connected, onSelect: toggleFiles },
    ...(view === 'files' ? [] : [
      { label: 'Copy last output', icon: copyItems[0].icon, onSelect: copyItems[0].onSelect },
      { label: 'Copy everything', hint: copyItems[2].hint, icon: copyItems[2].icon, onSelect: copyItems[2].onSelect },
      { label: 'Saved commands', icon: SAVED, disabled: !connected, onSelect: openCommands },
      { label: 'Write or paste text', icon: 'M4 20l5-1 12-12-4-4L5 15z', disabled: !connected, onSelect: () => setWriting(true) },
      { label: 'Search the output', icon: SEARCH, onSelect: () => setFinding(true) },
    ]),
    { label: 'Console settings', icon: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4', onSelect: () => setSettingsOpen(true) },
    ...(menu.length ? [null, ...menu] : []),
  ];

  return (
    <div className="@container flex h-full min-h-0 flex-col" onKeyDownCapture={onShortcut} onKeyDown={(event) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'f' && view !== 'files') { event.preventDefault(); setFinding(true); }
    }}>
      {phone ? (
        <div className="flex h-11 shrink-0 items-center border-b border-gray-800 bg-gray-900">
          {leading}
          {tabStrip}
          <span role="status" className="sr-only">{reconnecting ? 'Reconnecting…' : status}</span>
          <IconButton phone label="New shell or tmux session" disabled={!connected || restoring} onClick={() => setAdding(true)} d="M12 5v14M5 12h14" />
          {visible && <MoreMenu items={phoneItems} />}
        </div>
      ) : (
      <Toolbar>
        {leading}
        {tabStrip}
        <IconButton label={full ? `At most ${MAX_TERMINALS} terminals` : 'New shell on this connection'} disabled={!connected || restoring || full} onClick={newShell} d="M12 5v14M5 12h14" />
        <div className="flex-1" />
        <span role="status" className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-gray-400" title={loginRef.current?.target}>
          <span className={`aaris-led ${connected ? 'aaris-led--ok' : down ? 'aaris-led--error' : 'aaris-led--warning aaris-led--pulse'}`} />
          <span className="@max-md:sr-only">{reconnecting ? 'Reconnecting…' : status}</span>
        </span>
        <button type="button" aria-pressed={view === 'files'} title={`Files (${KEYS_FOR.files})`} onClick={toggleFiles} disabled={sftp.connecting || !connected} className={`h-7 px-2 text-xs transition-colors disabled:opacity-40 ${view === 'files' ? 'bg-gray-800 text-white' : 'text-gray-400 hover:bg-gray-800 hover:text-white'}`}>
          {sftp.connecting ? 'Opening…' : 'Files'}
        </button>
        {visible && connected && !restoring && tmux.installed && <TmuxMenu connection={connection} sessions={tmux.sessions} onSessions={setTmux} openIds={tabs.map((tab) => tab.session)} onOpen={openSession} full={full} />}
        {view !== 'files' && <button type="button" onClick={openCommands} disabled={!connected} title={`Saved commands (${KEYS_FOR.commands})`} className="h-7 px-2 text-xs text-gray-400 transition-colors hover:bg-gray-800 hover:text-white disabled:opacity-40">Commands</button>}
        {visible && view !== 'files' && <ActionMenu label="Copy" items={copyItems} className="flex h-7 items-center gap-1.5 px-2 text-xs text-gray-400 transition-colors hover:bg-gray-800 hover:text-white" />}
        <IconButton label="Search the output (Ctrl+Shift+F)" disabled={view === 'files'} onClick={() => setFinding((value) => !value)} d={SEARCH} />
        <IconButton label="Console settings" onClick={() => setSettingsOpen(true)} d="M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-2.8 1.17V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-2.8-1.17l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 003 14H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 7.2l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 0010 3.09V3a2 2 0 014 0v.09a1.65 1.65 0 002.8 1.17l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0020.91 10H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
        {trailing}
      </Toolbar>
      )}

      {(down || problem || sftp.error) && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center gap-3 border-b border-gray-800 bg-gray-950 px-3 py-1.5 text-xs text-gray-300">
          <span className="min-w-0 flex-1">{sftp.error || problem || 'The session ended.'}</span>
          {down ? <>
            {refusedKey && <button type="button" onClick={() => changeDetails('key')} className="btn-primary px-3 py-1 font-medium pointer-coarse:min-h-10">Put my key on the VM</button>}
            <button type="button" onClick={reconnect} disabled={reconnecting} className={refusedKey ? 'text-gray-400 hover:text-white' : 'btn-primary px-3 py-1 font-medium'}>{reconnecting ? 'Reconnecting…' : 'Reconnect'}</button>
            <button type="button" onClick={() => changeDetails()} className="text-gray-400 hover:text-white">Change sign-in details</button>
          </> : <button type="button" onClick={() => { setProblem(''); setSftp((current) => ({ ...current, error: '' })); }} className="text-gray-400 hover:text-white">Dismiss</button>}
        </div>
      )}
      {finding && view !== 'files' && <FindBar terminal={terminal} onClose={() => { setFinding(false); terminal?.endFind(); }} />}

      <div className="relative min-h-0 flex-1">
        {away && (
          // Over the terminal, not above it: a short gap must not resize the shell.
          <div role="alert" className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-yellow-700/50 bg-gray-950/95 px-3 py-1.5 text-xs text-gray-200">
            <span className="min-w-0 flex-1">Connection lost. The portal keeps your shells for ten minutes.</span>
            <button type="button" onClick={reconnect} disabled={reconnecting} className="btn-primary px-3 py-1 font-medium pointer-coarse:min-h-10">{reconnecting ? 'Reconnecting…' : 'Reconnect'}</button>
          </div>
        )}
        {selected?.kind === 'tmux' && !down && !away && (restoring || missing) && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-gray-300">
            {restoring ? 'Finding tmux sessions…' : <>
              <p>{tmux.installed ? 'Session “' + selected.title + '” was not found on this server.' : 'tmux is unavailable on this server.'}</p>
              {tmux.installed && /^[A-Za-z0-9_][A-Za-z0-9_-]{0,49}$/.test(selected.title) && (
                <button type="button" className="btn-primary px-3 py-1.5" disabled={creating} onClick={() => recreate(selected.title)}>Create new session</button>
              )}
              {tabs.some((tab) => tab.id === MAIN.id) && <button type="button" className="text-gray-400 hover:text-white" onClick={() => setView('main')}>Back to shell</button>}
            </>}
          </div>
        )}
        {tabs.map((tab) => (
          <TerminalView
            key={tab.id}
            ref={(handle) => { if (handle) terminals.current[tab.id] = handle; else delete terminals.current[tab.id]; }}
            connection={connection}
            channel={tab.id}
            session={tab.session}
            settings={settings}
            focused={focused}
            onActivity={workspace ? mark : undefined}
            active={visible && view === tab.id && (down || away || tab.kind === 'shell' || (!missing && !restoring))}
            ended={down ? problem || 'The session ended.' : ''}
            away={away}
            renewed={renewed.includes(tab.id)}
            onReconnect={reconnect}
            takeModifiers={takeModifiers}
            onFontSize={setFontSize}
            onWrite={openWriting}
          />
        ))}
        {sftp.token && <div className={`absolute inset-0 bg-gray-950 ${view === 'files' ? '' : 'hidden'}`}><SFTPBrowser vm={vm} token={sftp.token} onReconnect={mintSftpToken} active={visible && view === 'files'} focused={focused} onUnsaved={noteUnsaved} terminalFolder={terminalFolder} /></div>}
      </div>

      {touch && view !== 'files' && !(missing || (restoring && selected?.kind === 'tmux')) && (
        <KeyBar
          onKey={(key, held) => terminals.current[view]?.press(key, held)} onPaste={() => terminals.current[view]?.paste()} onCommands={openCommands}
          onKeyboard={() => terminals.current[view]?.toggleKeyboard()} keyboard={keyboard}
          modifiers={modifiers} onModifier={toggleModifier}
        />
      )}

      {visible && commanding && <SavedCommands onUse={typeIn} lastCommand={() => terminals.current[view]?.lastCommand()} onClose={() => setCommanding(false)} />}
      {visible && writing && <WriteSheet onClose={() => setWriting(false)} onSend={(text, enter) => typeIn(text, enter, false)} />}
      {visible && adding && (
        <Modal title="New terminal" onClose={() => setAdding(false)}>
          <button type="button" disabled={full} onClick={() => { setAdding(false); newShell(); }} className="flex min-h-14 w-full items-center justify-between border-b border-gray-800 px-5 text-left text-sm text-gray-100 active:bg-gray-800 disabled:opacity-40">
            New shell <span className="text-xs text-gray-400">{full ? `At most ${MAX_TERMINALS} terminals` : 'Ends when you close it'}</span>
          </button>
          {tmux.installed
            ? <TmuxSessions connection={connection} sessions={tmux.sessions} onSessions={setTmux} openIds={tabs.map((tab) => tab.session)} onOpen={(session) => { setAdding(false); openSession(session); }} full={full} />
            : <p className="p-5 text-xs text-gray-400">Install tmux on this server to keep programs running while the console is closed.</p>}
        </Modal>
      )}
      {visible && settingsOpen && <Modal title="Console settings" size="lg" onClose={() => { setSettingsOpen(false); terminal?.focus(); }}><div className="p-4"><ConsoleSettingsForm /></div></Modal>}
    </div>
  );
}

const SEARCH = 'M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z';
const PHONE_BUTTON = 'flex h-11 w-11 shrink-0 items-center justify-center text-gray-300 active:bg-gray-800';

function Toolbar({ children }) {
  return <div className="relative flex min-h-9 shrink-0 items-center gap-1 border-b border-gray-800 bg-gray-900 px-2 @max-xl:flex-wrap">{children}</div>;
}

function IconButton({ label, onClick, disabled, d, phone }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className={phone ? `${PHONE_BUTTON} disabled:opacity-40` : 'flex h-7 w-7 shrink-0 items-center justify-center text-gray-400 transition-colors hover:bg-gray-800 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent'}>
      <svg aria-hidden="true" className={phone ? 'h-5 w-5' : 'h-3.5 w-3.5'} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>
    </button>
  );
}

function FindBar({ terminal, onClose }) {
  const [query, setQuery] = useState('');
  const [missing, setMissing] = useState(false);
  const find = (text, backwards) => setMissing(!!text && !terminal?.find(text, backwards));
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-gray-800 bg-gray-900 px-2 py-1">
      <input
        autoFocus
        value={query}
        aria-label="Search the output"
        placeholder="Search the output"
        onChange={(event) => { setQuery(event.target.value); find(event.target.value, true); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); find(query, !event.shiftKey); }
          if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
        }}
        className="input !w-64 !py-1 !text-xs"
      />
      <button type="button" onClick={() => find(query, true)} className="text-xs text-gray-400 hover:text-white">Previous</button>
      <button type="button" onClick={() => find(query, false)} className="text-xs text-gray-400 hover:text-white">Next</button>
      <span role="status" className="text-xs text-gray-400">{missing ? 'Not found' : ''}</span>
      <div className="flex-1" />
      <button type="button" onClick={onClose} className="text-xs text-gray-400 hover:text-white">Close</button>
    </div>
  );
}
