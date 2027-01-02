import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { matchPath, useNavigate } from 'react-router-dom';
import { workspacePath } from '../../contexts/MinimizedWorkspace.js';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { displayNode } from '../../utils/nodeRef.js';
import { canReconnect, isConnected } from '../../utils/consoleStatus.js';
import { KEYS_FOR, consoleShortcut, inField } from '../../utils/consoleShortcuts.js';
import { HALF, MAX_SERVERS, cycle, moveItem, removeServer, resizeSplit, showServer, swapSides } from '../../utils/workspaceLayout.js';
import useWorkspaceLayout from '../../hooks/useWorkspaceLayout.js';
import useWorkspaceReorder from '../../hooks/useWorkspaceReorder.js';
import useUnsavedChangesGuard, { UNSAVED_FILE, useUnloadGuard } from '../../hooks/useUnsavedChangesGuard.js';
import SSHSessionPanel from '../SSHSessionPanel.jsx';
import ServerDirectory, { ServerIcon } from './ServerDirectory.jsx';
import SplitDivider from './SplitDivider.jsx';
import { EditServer, ServerSheet, SwitchServer, WorkspaceHelp } from './WorkspaceTools.jsx';
import { MoreMenu } from '../ActionMenu.jsx';
import { usePhone, useUncovered } from '../../utils/touchDevice.js';
import { isSearchKey } from '../../utils/portalSearch.js';
import { usePortalSearch } from '../search/PortalSearch.jsx';

const control = 'inline-flex min-h-8 items-center justify-center gap-2 px-2 text-xs text-gray-300 hover:bg-gray-800 hover:text-white disabled:opacity-40';
const disconnect = 'Plain shells will close. Your layout is saved and tmux sessions keep running on their servers.';
const CLOSE = { title: 'Close workspace?', message: disconnect, confirmLabel: 'Close workspace' };
const desktop = '(min-width: 64rem)';

function LiveServer({ vm, server, workspaceId, visible, focused, update, report, tabRequest, leading, menu, login, onSignedIn }) {
  const { id } = server;
  const status = useCallback((value, target) => report(id, { status: value, target }), [id, report]);
  const activity = useCallback((unread) => report(id, { unread }), [id, report]);
  const noteUnsaved = useCallback((unsaved) => report(id, { unsaved }), [id, report]);
  const snapshot = useCallback((terminals) => {
    update((layout) => {
      const current = layout.servers.find((s) => s.id === id);
      if (!current || (current.identity === terminals.identity && current.selected === terminals.selected
        && JSON.stringify(current.tabs) === JSON.stringify(terminals.tabs))) return layout;
      return { ...layout, servers: layout.servers.map((s) => s.id === id ? { ...s, ...terminals } : s) };
    });
  }, [id, update]);

  return (
    <SSHSessionPanel vm={vm} workspace={server} workspaceId={workspaceId} visible={visible} focused={focused}
      onLayout={snapshot} onStatus={status} onActivity={activity} onUnsaved={noteUnsaved} tabRequest={tabRequest} leading={leading} menu={menu} login={login} onSignedIn={onSignedIn} />
  );
}

function StatusDot({ value }) {
  const color = isConnected(value) ? 'aaris-led--ok' : canReconnect(value) ? 'aaris-led--error' : value ? 'aaris-led--warning' : '';
  return <span aria-hidden="true" className={'aaris-led ' + color} />;
}

// React Router supports a single blocker. Leave it to the foreground page
// while the workspace is minimized, even if a save is still running.
function SaveGuard({ dirty, unsaved, keepAlive, live }) {
  // Back is too easy to hit to let it end a session without a word. To another
  // page it minimizes the workspace instead (WorkspaceRoutes).
  const leaving = live && !dirty && !unsaved;
  useUnsavedChangesGuard(dirty || unsaved || leaving, unsaved ? UNSAVED_FILE : leaving ? CLOSE : 'The layout has not finished saving. Leave and lose unsaved changes?',
    // `beside`: a console of its own, while this one stays connected behind it.
    (next, action) => next.state?.beside || ((keepAlive.current || (live && action === 'POP')) && !matchPath(workspacePath, next.pathname)) || (leaving && action !== 'POP'));
  return null;
}

/**
 * `request` asks for a server by { id, files }: the SSH button of a VM. `login`
 * has the details somebody just signed in with there, { id, keyId, passphrase }.
 */
export default function Workspace({ project, onSaved, directory: listed, minimized, onMinimize, onNotice, onLive, request, onRequestDone, login, onLoginUsed }) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const { layout, update, saving, failure, retry, savePreset } = useWorkspaceLayout(project, onSaved);
  const dirty = saving || !!failure;
  useUnloadGuard(minimized && dirty);
  // Only this mounted instance survives a minimize. A browser history entry
  // from an earlier visit must never bypass the unsaved-changes prompt.
  const keepAlive = useRef(false);
  const leaveTo = (to) => {
    keepAlive.current = true;
    onMinimize(to);
  };
  const minimize = () => leaveTo();
  // Whatever is opened from there, the workspace stays connected.
  const openSearch = usePortalSearch();
  const searchPortal = (query) => openSearch?.({ query, leave: leaveTo });
  // The page of a VM only asks for one that runs. The list can be 15 seconds behind,
  // and must not take the console away from a VM that was started a moment ago.
  const [running, setRunning] = useState(() => new Set());
  const vms = useMemo(() => listed.vms.map((vm) => (vm.status === 'stopped' && running.has(vm.id) ? { ...vm, status: 'running' } : vm)), [listed.vms, running]);
  const directory = { ...listed, vms };
  const hidden = minimized || !directory.verified;
  const { active, servers, split } = layout;
  const [wide, setWide] = useState(() => window.matchMedia(desktop).matches);
  const [launched, setLaunched] = useState(() => new Set(active ? [active] : []));
  const [states, setStates] = useState({});
  const [browsing, setBrowsing] = useState(!active);
  const [collapsed, setCollapsed] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [tabRequest, setTabRequest] = useState(null);
  const byId = new Map(directory.vms.filter((vm) => vm.id).map((vm) => [vm.id, vm]));
  const phone = usePhone();
  // A tablet counts as a phone while its keyboard takes half the screen.
  const panes = wide && split && !phone ? split : [active];
  const [dragged, setDragged] = useState(null); // where the divider is while it moves
  const ratio = dragged ?? layout.ratio ?? HALF;
  const resize = (value) => update((current) => resizeSplit(current, value));
  const uncovered = useUncovered();
  // A file open in the editor of one of the servers.
  const unsaved = servers.some(({ id }) => states[id]?.unsaved);
  const edit = servers.find((s) => s.id === dialog?.edit);
  const report = useCallback((id, change) => {
    setStates((all) => ({ ...all, [id]: { ...all[id], ...change } }));
  }, []);
  const notice = failure ? 'Layout not saved'
    : servers.some(({ id }) => byId.has(id) && canReconnect(states[id]?.status)) ? 'Check connection'
    : servers.some(({ id }) => byId.has(id) && states[id]?.unread) ? 'New output' : '';
  useEffect(() => { onNotice(minimized ? notice : ''); }, [minimized, notice, onNotice]);
  const live = launched.size > 0;
  useEffect(() => {
    if (!live) return undefined;
    onLive({ id: project.id, name: project.name });
    return () => onLive(null);
  }, [live, project.id, project.name, onLive]);

  useEffect(() => {
    const media = window.matchMedia(desktop);
    const resize = () => setWide(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);

  // Restore both visible panes on desktop. A narrow screen initially opens
  // only the focused server and never discards a saved desktop split.
  useEffect(() => {
    if (!hidden && wide && split) setLaunched((ids) => split.every((id) => ids.has(id)) ? ids : new Set([...ids, ...split]));
  }, [hidden, wide, split]);

  const open = (id, tab, beside = false) => {
    if (servers.length >= MAX_SERVERS && !servers.some((s) => s.id === id)) return toast.error(`At most ${MAX_SERVERS} servers per workspace.`);
    update((current) => showServer(current, id, beside));
    setLaunched((ids) => ids.has(id) ? ids : new Set(ids).add(id));
    setTabRequest(tab ? { id, tab } : null);
    setBrowsing(false);
  };
  const onServerRequest = useEffectEvent(({ id, files }) => {
    setRunning((ids) => new Set(ids).add(id));
    open(id);
    if (files) setTabRequest({ id, files });
    onRequestDone();
  });
  useEffect(() => { if (request && !hidden) onServerRequest(request); }, [request, hidden]);

  const reorder = useWorkspaceReorder((id, index) => update((current) => {
    const next = moveItem(current.servers, id, index);
    return next === current.servers ? current : { ...current, servers: next };
  }), true);

  const close = async (id) => {
    const vm = byId.get(id);
    if (states[id]?.unsaved) { if (!await confirm(UNSAVED_FILE)) return; }
    else if (vm && !await confirm({ title: 'Close ' + vm.name + '?', message: 'Remove this server from the layout and disconnect its shells. Remote tmux sessions keep running.', confirmLabel: 'Close server' })) return;
    update((current) => removeServer(current, id, launched));
    setLaunched((ids) => { const changed = new Set(ids); changed.delete(id); return changed; });
    setStates((all) => { const next = { ...all }; delete next[id]; return next; });
    setBrowsing(!servers.some((s) => s.id !== id && launched.has(s.id)));
  };

  const canSplit = wide && !phone && !browsing && !!active && (!!split || byId.has(active));
  const toggleSplit = () => (split ? update((current) => ({ active: current.active, servers: current.servers })) : setDialog({ switcher: true, beside: active }));
  const swap = () => update(swapSides);

  const onShortcut = useEffectEvent((event) => {
    const quick = isSearchKey(event);
    const action = consoleShortcut(event);
    if (event.isComposing || (!quick && !action && (!event.ctrlKey || event.altKey || event.metaKey))) return;
    if (dialog || document.querySelector('[role="dialog"]') || inField(event.target)) return;
    const key = event.key.toLowerCase();
    const ids = servers.filter((s) => byId.has(s.id)).map((s) => s.id);
    const server = servers.find((s) => s.id === active);
    if (action) {
      if (action === 'split') { if (canSplit) toggleSplit(); }
      else if (action === 'swap') { if (canSplit && split) swap(); }
      else if (!browsing && server && byId.has(active)) setTabRequest({ id: active, action });
    } else if (quick || (!event.shiftKey && key === 'k')) setDialog({ switcher: true });
    else if (event.shiftKey && ids.length && ['arrowup', 'arrowdown'].includes(key)) {
      const next = cycle(ids, active, key === 'arrowup' ? -1 : 1);
      open(next);
      // A server awaiting sign-in or a missing tmux session has no active
      // terminal to receive focus. Give keyboard users a safe starting point.
      requestAnimationFrame(() => {
        const pane = document.querySelector('[data-workspace-pane="' + next + '"]');
        if (pane && !pane.contains(document.activeElement) && !document.querySelector('[role="dialog"]')) {
          pane.querySelector('[data-pane-heading]')?.focus();
        }
      });
    } else if (event.shiftKey && !browsing && server && byId.has(active) && ['arrowleft', 'arrowright'].includes(key)) {
      setTabRequest({ id: active, step: key === 'arrowleft' ? -1 : 1 });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    if (hidden) {
      setDialog(null);
      return;
    }
    // Capture before xterm can forward a shortcut to the remote shell.
    window.addEventListener('keydown', onShortcut, true);
    return () => window.removeEventListener('keydown', onShortcut, true);
  }, [hidden]);

  const leave = async () => {
    // The guard asks about an unsaved file, and one question is enough.
    if (launched.size && !failure && !unsaved && !await confirm(CLOSE)) return;
    navigate('/ssh');
  };

  const preset = async () => {
    if (!project.preset || await confirm({ title: 'Replace saved preset?', message: 'Use the current servers and tabs as the starting layout for ' + project.name + '.', confirmLabel: 'Replace preset' })) savePreset();
  };

  const waiting = servers.filter((s) => !launched.has(s.id) && byId.has(s.id) && byId.get(s.id).status !== 'stopped');
  const connectAll = () => setLaunched(new Set([...launched, ...waiting.map((s) => s.id)]));
  const describe = (server) => {
    const vm = byId.get(server.id);
    return {
      title: vm?.name || 'Unavailable #' + server.id,
      status: vm ? states[server.id]?.status || (vm.status === 'stopped' ? 'Stopped' : 'On demand') : 'Unavailable',
      available: !!vm,
    };
  };
  const unread = (id) => byId.has(id) && states[id]?.unread > 0;
  const dot = (id) => <StatusDot value={byId.has(id) && states[id]?.status} />;

  // On a phone this and a menu are all there is above the terminal.
  const activeServer = servers.find((s) => s.id === active);
  const chip = phone && (
    <button type="button" onClick={() => setDialog({ servers: true })} aria-label={'Servers, ' + (browsing || !activeServer ? 'My servers' : describe(activeServer).title)} aria-haspopup="dialog"
      className="flex h-11 max-w-[45vw] shrink-0 items-center gap-2 border-r border-gray-800 px-3 font-mono text-xs text-gray-100 active:bg-gray-800">
      {browsing || !activeServer ? <ServerIcon /> : dot(active)}
      <span className="truncate">{browsing || !activeServer ? 'My servers' : describe(activeServer).title}</span>
      {servers.some(({ id }) => (browsing || id !== active) && unread(id)) && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />}
      <svg aria-hidden="true" className="h-3 w-3 shrink-0 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
    </button>
  );
  const phoneMenu = !phone ? undefined : [
    { label: 'Minimize workspace', hint: 'Terminals stay connected', icon: 'M4 17h16', onSelect: minimize },
    ...(!browsing && activeServer ? [
      ...(byId.has(active) ? [{ label: 'Edit server appearance', icon: 'M4 20l5-1 12-12-4-4L5 15zM14 6l4 4', onSelect: () => setDialog({ edit: active }) }] : []),
      { label: byId.has(active) ? 'Close server' : 'Remove server', icon: 'M6 6l12 12M18 6L6 18', onSelect: () => close(active) },
    ] : []),
    { label: 'Search the portal', hint: 'The workspace stays connected', icon: 'M21 21l-5.2-5.2M17 10a7 7 0 11-14 0 7 7 0 0114 0z', onSelect: () => searchPortal('') },
    { label: project.preset ? 'Update preset' : 'Save preset', icon: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6', disabled: saving || !!failure || !servers.length, onSelect: preset },
    { label: 'Close workspace', icon: 'M15 12H4m0 0l4-4m-4 4l4 4M11 5h8v14h-8', danger: true, onSelect: leave },
  ];
  const phoneBar = phone && (
    <div className="flex h-11 shrink-0 items-center border-b border-gray-800 bg-gray-900">
      {chip}
      <div className="flex-1" />
      <MoreMenu items={phoneMenu} />
    </div>
  );
  return (
    <div className={minimized ? 'hidden' : 'flex h-dvh flex-col bg-gray-950 text-gray-100'} style={uncovered} inert={minimized}>
      {!minimized && <SaveGuard dirty={dirty} unsaved={unsaved} keepAlive={keepAlive} live={live} />}
      {!phone && <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-800 bg-gray-900 px-3 py-2">
        <button type="button" className={control} disabled={saving} onClick={leave} aria-label="Close workspace" title="Close workspace">
          <span aria-hidden="true" className="text-base">←</span> Workspaces
        </button>
        <h1 className="mr-auto max-w-[50vw] truncate border-l border-gray-700 pl-4 text-sm font-medium" title={project.name}>{project.name}</h1>
        <button type="button" disabled={hidden} className={control + ' border border-gray-700'} onClick={() => setDialog({ switcher: true })} aria-label="Quick switch" aria-keyshortcuts="Control+k">
          <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
          Quick switch <kbd className="hidden text-[11px] text-gray-400 sm:inline">Ctrl K</kbd>
        </button>
        {!hidden && wide && !browsing && active && <>
          {split && (
            <button type="button" className={control} onClick={swap} title={`Swap the two sides (${KEYS_FOR.swap})`}>
              <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7h13m-3-3 3 3-3 3M17 13H4m3-3-3 3 3 3" /></svg>
              Swap sides
            </button>
          )}
          <button type="button" className={control} disabled={!canSplit} onClick={toggleSplit} title={`${split ? 'Show one server' : 'Show two servers'} (${KEYS_FOR.split})`}>
            <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="3" width="16" height="14" /><path d="M10 3v14" /></svg>
            {split ? 'Single view' : 'Split view'}
          </button>
        </>}
        <button type="button" className={control} aria-label="Workspace shortcuts" title="Keyboard shortcuts" onClick={() => setDialog({ help: true })}>?</button>
        <span role="status" className="text-xs text-gray-400">{failure ? 'Not saved' : saving ? 'Saving…' : '✓ Autosaved'}</span>
        <button type="button" disabled={hidden || saving || !!failure || !servers.length} onClick={preset} className={control + ' border border-gray-700'}>{project.preset ? 'Update preset' : 'Save preset'}</button>
        <button type="button" className={control + ' border border-orange-500/50 bg-orange-500/10 !text-orange-300 hover:!bg-orange-500/20'}
          onClick={minimize} aria-label="Minimize workspace" title="Minimize and keep SSH sessions open">
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 17h16" /></svg>
          Minimize
        </button>
      </header>}
      {failure && (
        <div role="alert" className="flex flex-wrap items-center gap-4 border-b border-red-900 bg-red-950/40 px-4 py-2 text-xs text-red-200">
          {failure.message}
          <button type="button" className="underline" onClick={failure.conflict ? () => window.location.reload() : retry}>{failure.conflict ? 'Reload' : 'Retry'}</button>
        </div>
      )}
      {!minimized && !directory.verified && (
        <div role="status" className="m-auto p-5 text-center text-sm text-gray-300">
          {directory.refreshing ? 'Checking assigned servers…' : <>
            <p>Could not verify your assigned servers.</p>
            <button type="button" className={control + ' mt-3 border border-gray-700'} onClick={directory.refresh}>Retry verification</button>
          </>}
        </div>
      )}
      <div className={hidden ? 'hidden' : 'flex min-h-0 flex-1 flex-col md:flex-row'} inert={hidden}>
        {!phone && <aside className={'flex shrink-0 border-gray-800 bg-gray-900 max-md:max-h-[30dvh] max-md:flex-col max-md:border-b md:flex-col md:border-r ' + (collapsed ? 'md:w-12' : 'md:w-56')}>
          <div className="flex shrink-0 items-center border-b border-gray-800">
            <button type="button" onClick={() => setBrowsing(true)} aria-pressed={browsing} className={control + ' h-11 flex-1 !justify-start !px-4 ' + (browsing ? 'bg-gray-800 text-white' : '')} title="My servers">
              <ServerIcon /><span className={collapsed ? 'md:sr-only' : ''}>My servers</span>
            </button>
            {waiting.length > 0 && <button type="button" className={control + ' md:hidden'} onClick={connectAll}>Connect all</button>}
          </div>
          <div className={'flex items-center justify-between px-4 pb-2 pt-4 max-md:hidden ' + (collapsed ? 'md:hidden' : '')}>
            <span className="font-mono text-[11px] uppercase tracking-widest text-gray-400">Open servers</span>
            {waiting.length > 0 && <button type="button" className="text-xs text-orange-400 hover:text-orange-300" onClick={connectAll}>Connect all</button>}
          </div>
          <nav aria-label="Open servers" className="flex min-h-0 overflow-auto md:flex-1 md:flex-col">
            {servers.map((server, index) => {
              const vm = byId.get(server.id);
              const { title: name, status } = describe(server);
              const current = !browsing && server.id === active;
              return (
                <button type="button" key={server.id} {...reorder(server.id, index)}
                  style={vm && server.color ? { borderColor: server.color } : undefined}
                  aria-description={vm && states[server.id]?.unread ? 'New output' : undefined}
                  onClick={() => open(server.id)} aria-pressed={current} title={name + ' · ' + status} aria-label={name + ', ' + status}
                  className={'flex shrink-0 items-center gap-3 border-orange-600 px-3 py-3 data-[over]:bg-orange-500/25 text-left max-md:border-b-2 md:border-l-2 ' + (collapsed ? 'md:gap-1 md:px-1 md:justify-center ' : '') + (current ? 'bg-orange-500/10 text-white' : !browsing && panes.includes(server.id) ? 'border-gray-600 bg-gray-800' : 'border-transparent text-gray-300 hover:bg-gray-800')}>
                  <StatusDot value={vm && states[server.id]?.status} />
                  <span className={'min-w-0 flex-1 ' + (collapsed ? 'md:sr-only' : '')}>
                    <span className="block max-w-36 truncate font-mono text-xs font-medium">{name}</span>
                    <span className="mt-1 block truncate text-xs text-gray-400 max-md:hidden">{vm && server.label && <span className="text-gray-300">{server.label} · </span>}{isConnected(status) ? server.tabs[server.selected].name || 'Shell' : status}</span>
                  </span>
                  {vm && states[server.id]?.unread > 0 && <span aria-hidden="true" title="New output" className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />}
                  <span className={'font-mono text-[11px] text-gray-400 max-md:hidden ' + (collapsed ? '' : 'border border-gray-700 px-1.5')}>{collapsed ? index + 1 : server.tabs.length}</span>
                </button>
              );
            })}
          </nav>
          <button type="button" className={control + ' h-10 border-t border-gray-800 max-md:hidden'} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? '»' : '« Collapse sidebar'}
          </button>
        </aside>}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {browsing && phoneBar}
          {browsing && (
            <div className="flex-1 overflow-y-auto p-4 md:p-6">
              <ServerDirectory {...directory} servers={servers} open={open} />
            </div>
          )}
          <div className={browsing ? 'hidden' : 'flex min-h-0 min-w-0 flex-1'}>
            {!hidden && !browsing && panes.length === 2 && <SplitDivider ratio={ratio} onDrag={setDragged} onResize={resize} />}
            {servers.map((server) => {
              const { id, label, color } = server;
              const vm = byId.get(id);
              const visible = !hidden && !browsing && panes.includes(id);
              const focused = !hidden && active === id;
              const focus = () => { if (visible && !focused) open(id); };
              if (!visible && !launched.has(id)) return null;
              return (
                <section key={id} data-workspace-pane={id} aria-label={vm?.name || 'Unavailable server'} style={{ order: 2 * panes.indexOf(id), ...(panes.length === 2 && { flexGrow: panes[0] === id ? ratio : 100 - ratio }) }}
                  onPointerDownCapture={focus} onFocusCapture={focus}
                  className={visible ? 'flex min-h-0 min-w-0 flex-1 flex-col bg-gray-950' : 'hidden'}>
                  {!phone && <div className={'flex min-h-11 shrink-0 items-center gap-2 border-b px-3 ' + (focused ? 'border-orange-500 bg-gray-900' : 'border-gray-700 bg-gray-900/80')}>
                    {vm && color && <span className="h-4 w-1 shrink-0" style={{ backgroundColor: color }} />}
                    <button type="button" data-pane-heading className="min-w-0 flex-1 truncate text-left font-mono text-sm" onClick={focus} title={vm?.name}>
                      {vm?.name || 'Unavailable server'}
                      {vm && label && <span className="ml-2 border border-gray-600 px-1.5 py-0.5 text-[11px] text-gray-200">{label}</span>}
                      {vm && states[id]?.target && <span className="ml-3 text-xs text-orange-400">{states[id].target}</span>}
                      {vm && <span className="ml-3 text-xs text-gray-400 max-sm:hidden">{displayNode(vm.nodeRef)} / {vm.vmid}</span>}
                    </button>
                    {vm && <button type="button" className={control} onClick={() => setDialog({ edit: id })} aria-label={'Edit ' + vm.name + ' appearance'} title="Server color and environment">
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4"><path d="M4 20l5-1 12-12-4-4L5 15zM14 6l4 4" /></svg>
                    </button>}
                    <button type="button" className={control} onClick={() => close(id)}>{vm ? 'Close server' : 'Remove server'} ×</button>
                  </div>}
                  {phone && (!vm || vm.status === 'stopped') && phoneBar}
                  {!vm || vm.status === 'stopped' ? (
                    <div className="m-auto p-5 text-center text-sm text-gray-400">
                      <p>{vm ? 'This server is stopped.' : 'Server unavailable. Check your access and SSH configuration.'}</p>
                      <button type="button" className={control + ' mt-3 border border-gray-700'} onClick={directory.refresh} disabled={directory.refreshing}>{directory.refreshing ? 'Refreshing…' : 'Refresh servers'}</button>
                    </div>
                  ) : (
                    <div className="min-h-0 flex-1">
                      <LiveServer key={vm.nodeRef} vm={vm} server={server} workspaceId={project.id} update={update} report={report}
                        visible={visible} focused={focused} tabRequest={tabRequest?.id === id ? tabRequest : null}
                        leading={chip} menu={phoneMenu} login={login?.id === id ? login : undefined} onSignedIn={login?.id === id ? onLoginUsed : undefined} />
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </main>
      </div>
      {!hidden && phone && dialog?.servers && (
        <ServerSheet name={project.name} servers={servers} describe={describe} dot={dot} unread={unread} current={browsing ? null : active} waiting={waiting.length}
          onPick={(id) => { setDialog(null); open(id); }} onAdd={() => { setDialog(null); setBrowsing(true); }}
          onConnectAll={() => { setDialog(null); connectAll(); }} onClose={() => setDialog(null)} />
      )}
      {!hidden && dialog?.switcher && <SwitchServer directory={directory} servers={servers} beside={dialog.beside} onPick={open} onSearchPortal={searchPortal} onClose={() => setDialog(null)} />}
      {!minimized && dialog?.help && <WorkspaceHelp onClose={() => setDialog(null)} />}
      {!hidden && edit && byId.has(edit.id) && <EditServer server={edit} name={byId.get(edit.id).name} onClose={() => setDialog(null)}
        onSave={(details) => update((current) => ({ ...current, servers: current.servers.map((s) => s.id === edit.id ? { ...s, ...details } : s) }))} />}
    </div>
  );
}
