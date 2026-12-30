import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api.js';
import { useConsoleSettings } from '../contexts/ConsoleSettingsContext.jsx';
import { routeNode } from '../utils/nodeRef.js';
import { CONNECTED, CONNECTING, canReconnect, isConnected } from '../utils/consoleStatus.js';
import ActionMenu from './ActionMenu.jsx';
import Modal from './Modal.jsx';
import SFTPBrowser from './SFTPBrowser.jsx';
import ConsoleSettingsForm from './ssh/ConsoleSettingsForm.jsx';
import SshSignIn from './ssh/SshSignIn.jsx';
import TerminalView from './ssh/TerminalView.jsx';
import TmuxMenu from './ssh/TmuxMenu.jsx';
import { openConsoleConnection } from './ssh/consoleConnection.js';
import { MAIN, resolveSessions, restoreTabs, terminalLayout } from '../utils/workspaceTerminals.js';
import { cycle, moveItem } from '../utils/workspaceLayout.js';
import useWorkspaceReorder from '../hooks/useWorkspaceReorder.js';

const MAX_TERMINALS = 8;

/**
 * The SSH console of one VM: sign-in, then terminals (shells and tmux sessions)
 * and a file browser over the same login. `leading` and `trailing` are placed
 * in the toolbar, so a page needs no second bar of its own.
 */
export default function SSHSessionPanel({ vm, visible = true, leading, trailing, workspace, workspaceId, onLayout, onStatus, focused = true, onActivity, tabRequest }) {
  const { settings } = useConsoleSettings();
  const loginRef = useRef(null); // { mintToken, keyId, passphrase, target }
  const connectionRef = useRef(null);
  const attempt = useRef(0); // outdates a reconnect that is still waiting for its token
  const [connection, setConnection] = useState(null);
  const [status, setStatus] = useState(CONNECTING);
  const [problem, setProblem] = useState('');
  const [review, setReview] = useState(false);
  const [initial] = useState(() => restoreTabs(workspace));
  const [tabs, renderTabs] = useState(initial.tabs);
  const [view, setView] = useState(initial.view); // a terminal id, or 'files'
  const [restoring, setRestoring] = useState(false);
  const [creating, setCreating] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [tmux, setTmux] = useState({ installed: false, sessions: [] });
  const [sftp, setSftp] = useState({ token: null, connecting: false, error: '' });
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
  const [unread, setUnread] = useState([]);
  const mark = useCallback((id) => setUnread((ids) => ids.includes(id) ? ids : [...ids, id]), []);
  const reorder = useWorkspaceReorder((id, index) => setTabs((current) => moveItem(current, id, index)));

  // A hidden modal would still trap focus and lock scrolling on the next page.
  useEffect(() => { if (!visible) setSettingsOpen(false); }, [visible]);

  useEffect(() => {
    if (!tabRequest) return;
    if (tabRequest.step) {
      // The last autosaved selection can lag behind a quick switch.
      const ids = tabsRef.current.map((item) => item.id);
      setView((current) => cycle(ids, current, tabRequest.step));
      return;
    }
    const requested = tabRequest.tab;
    const tab = tabsRef.current.find((item) => item.kind === requested.kind && item.title === requested.title);
    if (!tab) return;
    setView(tab.id);
    terminals.current[tab.id]?.focus();
  }, [tabRequest]);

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

  const start = useCallback((token, firstSession = '', changedLogin = false) => {
    connectionRef.current?.end();
    setStatus(CONNECTING);
    setRestoring(true);
    setProblem('');
    let next = null;
    next = openConsoleConnection(token, {
      onStatus: (value, message) => {
        if (connectionRef.current !== next) return;
        setStatus(value);
        setProblem(message);
        if (value !== CONNECTED) {
          if (canReconnect(value)) setRestoring(false);
          return;
        }
        verifiedIdentity.current = loginRef.current.identity;
        if (changedLogin) setProblem('The host key or account changed. Started a fresh shell without attaching to saved sessions.');
        for (const tab of tabsRef.current) if (tab.id !== 'main' && tab.kind === 'shell') next.open(tab.id, tab);
        // tmux can reuse a numeric ID after a restart. Resolve names against
        // this login before attaching, including on an ordinary reconnect.
        const restore = async () => {
          let reply = await next.tmux('list');
          if (connectionRef.current !== next) return;
          setTmux(reply);
          if (firstSession && reply.installed) {
            if (!reply.sessions.some((s) => s.name === firstSession)) {
              reply = await next.tmux('create', { name: firstSession });
              if (connectionRef.current !== next) return;
              setTmux(reply);
            }
            if (reply.sessions.some((s) => s.name === firstSession)) {
              tabsRef.current = [...tabsRef.current, { id: 'default', kind: 'tmux', title: firstSession }];
              setView('default');
            }
          }
          const resolved = resolveSessions(tabsRef.current, reply.sessions, settings.tmuxMouse);
          for (const tab of resolved) if (tab.session) next.open(tab.id, tab);
          setTabs(resolved);
        };
        restore().catch((err) => {
          if (connectionRef.current !== next) return;
          setTabs((current) => resolveSessions(current, [], settings.tmuxMouse));
          if (firstSession || tabsRef.current.some((tab) => tab.kind === 'tmux')) setProblem(err.message);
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
    setReview(false);
    const changed = !!workspace?.identity && login.identity !== workspace.identity;
    if (changed) {
      setTabs([MAIN]);
      setView('main');
    }
    const first = workspace && !workspace.identity && settings.workspaceTmux;
    start(token, first ? 'workspace-' + workspaceId : '', changed);
  }, [start, workspace, workspaceId, settings.workspaceTmux, setTabs]);

  const reconnect = useCallback(async () => {
    if (!loginRef.current || reconnecting) return;
    setReconnecting(true);
    setSftp({ token: null, connecting: false, error: '' });
    setTabs((current) => (current.some((tab) => tab.id === 'main') ? current : [MAIN, ...current]));
    setView((current) => (current === 'files' ? 'main' : current));
    const mine = ++attempt.current;
    try {
      const token = await loginRef.current.mintToken();
      if (mine === attempt.current) start(token);
    } catch (err) {
      if (mine === attempt.current) setProblem(err.response?.data?.error || err.message || 'Could not reconnect');
    } finally { setReconnecting(false); }
  }, [reconnecting, start, setTabs]);

  const changeDetails = () => {
    attempt.current += 1;
    loginRef.current = null;
    connectionRef.current?.end();
    connectionRef.current = null;
    setSftp({ token: null, connecting: false, error: '' }); // it belongs to the old login
    setConnection(null);
    const saved = restoreTabs(workspace);
    setTabs(saved.tabs);
    setView(saved.view);
    setTmux({ installed: false, sessions: [] });
    setReview(true);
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

  if (!connection) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {(leading || trailing) && <Toolbar>{leading}<div className="flex-1" />{trailing}</Toolbar>}
        <div className="min-h-0 flex-1"><SshSignIn key={review ? 'review' : 'first'} vm={vm} workspaceServer={workspace?.id} focused={focused && visible} onStatus={onStatus} onConnect={signedIn} review={review} problem={problem} /></div>
      </div>
    );
  }

  const connected = isConnected(status);
  const down = canReconnect(status);
  const terminal = terminals.current[view];
  // A new connection always opens its login shell, even after an explicit exit.
  const full = tabs.length + Number(!tabs.some((tab) => tab.id === MAIN.id)) >= MAX_TERMINALS;
  const selected = tabs.find((tab) => tab.id === view);
  const missing = selected?.kind === 'tmux' && !selected.session;
  const copyItems = [
    { label: 'Last output', hint: 'What the last command printed', icon: 'M4 6h16M4 10h16M4 14h10M4 18h7', onSelect: () => terminals.current[view]?.copyPart('output') },
    { label: 'Last command and output', icon: 'M5 7l4 4-4 4M12 15h7', onSelect: () => terminals.current[view]?.copyPart('command') },
    { label: 'Everything', hint: 'All that can still be scrolled back to', icon: 'M8 8h11v11H8zM5 16V5h11', onSelect: () => terminals.current[view]?.copyPart('all') },
  ];

  return (
    <div className="@container flex h-full min-h-0 flex-col" onKeyDown={(event) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'f' && view !== 'files') { event.preventDefault(); setFinding(true); }
    }}>
      <Toolbar>
        {leading}
        <div role="tablist" aria-label="Terminals" className="flex min-w-0 items-center overflow-x-auto @max-xl:order-last @max-xl:basis-full">
          {tabs.map((tab, index) => (
            <span key={tab.id} {...(workspace && reorder(tab.id, index))} className={`group data-[over]:bg-orange-500/25 flex h-7 shrink-0 items-center border-b-2 ${view === tab.id ? 'border-orange-600 text-white' : 'border-transparent text-gray-400 hover:text-white'}`}>
              <button type="button" role="tab" aria-selected={view === tab.id} aria-description={unread.includes(tab.id) ? 'New output' : undefined} onClick={() => setView(tab.id)} title={tab.kind === 'tmux' ? `tmux session ${tab.title}` : undefined} className="max-w-[12rem] truncate px-2.5 text-xs">
                {unread.includes(tab.id) && <span aria-hidden="true" title="New output" className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-sky-400 align-middle" />}
                {tab.title}
              </button>
              {tabs.length > 1 && !(workspace && tab.id === MAIN.id) && (
                <button type="button" onClick={() => closeTab(tab)} aria-label={tab.kind === 'tmux' ? `Detach from ${tab.title}` : `Close ${tab.title}`} title={tab.kind === 'tmux' ? 'Detach (the session keeps running)' : 'Close shell'} className="mr-1 p-0.5 text-gray-500 hover:text-white">
                  <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              )}
            </span>
          ))}
        </div>
        <IconButton label={full ? `At most ${MAX_TERMINALS} terminals` : 'New shell on this connection'} disabled={!connected || restoring || full} onClick={() => {
          const number = nextShell.current++;
          openTab({ kind: 'shell', title: `Shell ${number}`, number });
        }} d="M12 5v14M5 12h14" />
        <div className="flex-1" />
        <span role="status" className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-gray-400" title={loginRef.current?.target}>
          <span className={`aaris-led ${connected ? 'aaris-led--ok' : down ? 'aaris-led--error' : 'aaris-led--warning aaris-led--pulse'}`} />
          <span className="@max-md:sr-only">{reconnecting ? 'Reconnecting…' : status}</span>
        </span>
        <button type="button" aria-pressed={view === 'files'} onClick={() => (view === 'files' ? setView(tabs.find((tab) => tab.id === lastTerminal.current)?.id ?? tabs[0].id) : openFiles())} disabled={sftp.connecting || !connected} className={`h-7 px-2 text-xs transition-colors disabled:opacity-40 ${view === 'files' ? 'bg-gray-800 text-white' : 'text-gray-400 hover:bg-gray-800 hover:text-white'}`}>
          {sftp.connecting ? 'Opening…' : 'Files'}
        </button>
        {visible && connected && !restoring && tmux.installed && <TmuxMenu connection={connection} sessions={tmux.sessions} onSessions={setTmux} openIds={tabs.map((tab) => tab.session)} onOpen={openSession} full={full} />}
        {visible && view !== 'files' && <ActionMenu label="Copy" items={copyItems} className="flex h-7 items-center gap-1.5 px-2 text-xs text-gray-400 transition-colors hover:bg-gray-800 hover:text-white" />}
        <IconButton label="Search the output (Ctrl+Shift+F)" disabled={view === 'files'} onClick={() => setFinding((value) => !value)} d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z" />
        <IconButton label="Console settings" onClick={() => setSettingsOpen(true)} d="M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-2.8 1.17V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-2.8-1.17l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 003 14H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 7.2l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 0010 3.09V3a2 2 0 014 0v.09a1.65 1.65 0 002.8 1.17l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0020.91 10H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
        {trailing}
      </Toolbar>

      {(down || problem || sftp.error) && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center gap-3 border-b border-gray-800 bg-gray-950 px-3 py-1.5 text-xs text-gray-300">
          <span className="min-w-0 flex-1">{sftp.error || problem || 'The session ended.'}</span>
          {down ? <>
            <button type="button" onClick={reconnect} disabled={reconnecting} className="btn-primary px-3 py-1 font-medium">{reconnecting ? 'Reconnecting…' : 'Reconnect'}</button>
            <button type="button" onClick={changeDetails} className="text-gray-400 hover:text-white">Change sign-in details</button>
          </> : <button type="button" onClick={() => { setProblem(''); setSftp((current) => ({ ...current, error: '' })); }} className="text-gray-400 hover:text-white">Dismiss</button>}
        </div>
      )}
      {finding && view !== 'files' && <FindBar terminal={terminal} onClose={() => { setFinding(false); terminal?.endFind(); }} />}

      <div className="relative min-h-0 flex-1">
        {selected?.kind === 'tmux' && !down && (restoring || missing) && (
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
            active={visible && view === tab.id && (down || tab.kind === 'shell' || (!missing && !restoring))}
            ended={down ? problem || 'The session ended.' : ''}
            onReconnect={reconnect}
          />
        ))}
        {view === 'files' && sftp.token && <div className="absolute inset-0 bg-gray-950"><SFTPBrowser token={sftp.token} onReconnect={mintSftpToken} /></div>}
      </div>

      {visible && settingsOpen && <Modal title="Console settings" size="lg" onClose={() => { setSettingsOpen(false); terminal?.focus(); }}><div className="p-4"><ConsoleSettingsForm /></div></Modal>}
    </div>
  );
}

function Toolbar({ children }) {
  return <div className="relative flex min-h-9 shrink-0 items-center gap-1 border-b border-gray-800 bg-gray-900 px-2 @max-xl:flex-wrap">{children}</div>;
}

function IconButton({ label, onClick, disabled, d }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className="flex h-7 w-7 shrink-0 items-center justify-center text-gray-400 transition-colors hover:bg-gray-800 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent">
      <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>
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
