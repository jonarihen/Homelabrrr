import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { displayNode } from '../../utils/nodeRef.js';
import { canReconnect, isConnected } from '../../utils/consoleStatus.js';
import useWorkspaceLayout from '../../hooks/useWorkspaceLayout.js';
import SSHSessionPanel from '../SSHSessionPanel.jsx';
import ServerDirectory, { ServerIcon } from './ServerDirectory.jsx';

const control = 'inline-flex min-h-8 items-center justify-center gap-2 px-2 text-xs text-gray-300 hover:bg-gray-800 hover:text-white disabled:opacity-40';
const disconnect = 'Plain shells will close. Your layout is saved and tmux sessions keep running on their servers.';

function LiveServer({ vm, server, workspaceId, visible, update, report }) {
  const { id } = server;
  const status = useCallback((value, target) => report(id, value, target), [id, report]);
  const snapshot = useCallback((terminals) => {
    update((layout) => {
      const current = layout.servers.find((s) => s.id === id);
      if (!current || (current.identity === terminals.identity && current.selected === terminals.selected
        && JSON.stringify(current.tabs) === JSON.stringify(terminals.tabs))) return layout;
      return { ...layout, servers: layout.servers.map((s) => s.id === id ? { id, ...terminals } : s) };
    });
  }, [id, update]);

  return (
    <div hidden={!visible} className="h-full min-h-0">
      <SSHSessionPanel vm={vm} workspace={server} workspaceId={workspaceId} visible={visible} onLayout={snapshot} onStatus={status} />
    </div>
  );
}

function StatusDot({ value }) {
  const color = isConnected(value) ? 'aaris-led--ok' : canReconnect(value) ? 'aaris-led--error' : value ? 'aaris-led--warning' : '';
  return <span aria-hidden="true" className={'aaris-led ' + color} />;
}

export default function Workspace({ project, onSaved, directory }) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const { layout, update, saving, failure, retry, savePreset } = useWorkspaceLayout(project, onSaved);
  const { active, servers } = layout;
  const [launched, setLaunched] = useState(() => new Set(active ? [active] : []));
  const [states, setStates] = useState({});
  const [browsing, setBrowsing] = useState(!active);
  const [collapsed, setCollapsed] = useState(false);
  const byId = new Map(directory.vms.filter((vm) => vm.id).map((vm) => [vm.id, vm]));
  const selected = byId.get(active);
  const report = useCallback((id, status, target) => {
    setStates((all) => ({ ...all, [id]: { status, target } }));
  }, []);

  const open = (id) => {
    if (servers.length >= 24 && !servers.some((s) => s.id === id)) return toast.error('At most 24 servers per workspace.');
    update((current) => {
      if (current.active === id) return current;
      const present = current.servers.some((s) => s.id === id);
      const entry = { id, tabs: [{ kind: 'shell' }], selected: 0, identity: null };
      return { active: id, servers: present ? current.servers : [...current.servers, entry] };
    });
    setLaunched((ids) => new Set(ids).add(id));
    setBrowsing(false);
  };

  const close = async () => {
    if (selected && !await confirm({ title: 'Close ' + selected.name + '?', message: 'Remove this server from the layout and disconnect its shells. Remote tmux sessions keep running.', confirmLabel: 'Close server' })) return;
    const remaining = servers.filter((s) => s.id !== active);
    const next = remaining.find((s) => launched.has(s.id))?.id ?? null;
    update((current) => ({ active: next, servers: current.servers.filter((s) => s.id !== active) }));
    setLaunched((ids) => { const changed = new Set(ids); changed.delete(active); return changed; });
    report(active, undefined);
    setBrowsing(!next);
  };

  const leave = async () => {
    if (launched.size && !failure && !await confirm({ title: 'Close workspace?', message: disconnect, confirmLabel: 'Close workspace' })) return;
    navigate('/ssh');
  };

  const preset = async () => {
    if (!project.preset || await confirm({ title: 'Replace saved preset?', message: 'Use the current servers and tabs as the starting layout for ' + project.name + '.', confirmLabel: 'Replace preset' })) savePreset();
  };

  const waiting = servers.filter((s) => !launched.has(s.id) && byId.has(s.id) && byId.get(s.id).status !== 'stopped');
  const connectAll = () => setLaunched(new Set([...launched, ...waiting.map((s) => s.id)]));
  return (
    <div className="flex h-dvh flex-col bg-gray-950 text-gray-100">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-800 bg-gray-900 px-3 py-2">
        <button type="button" className={control} disabled={saving} onClick={leave} aria-label="Close workspace" title="Close workspace">
          <span aria-hidden="true" className="text-base">←</span> Workspaces
        </button>
        <h1 className="mr-auto max-w-[50vw] truncate border-l border-gray-700 pl-4 text-sm font-medium" title={project.name}>{project.name}</h1>
        <span role="status" className="text-xs text-gray-400">{failure ? 'Not saved' : saving ? 'Saving…' : '✓ Autosaved'}</span>
        <button type="button" disabled={saving || !!failure || !servers.length} onClick={preset} className={control + ' border border-gray-700'}>{project.preset ? 'Update preset' : 'Save preset'}</button>
      </header>
      {failure && (
        <div role="alert" className="flex flex-wrap items-center gap-4 border-b border-red-900 bg-red-950/40 px-4 py-2 text-xs text-red-200">
          {failure.message}
          <button type="button" className="underline" onClick={failure.conflict ? () => window.location.reload() : retry}>{failure.conflict ? 'Reload' : 'Retry'}</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className={'flex shrink-0 border-gray-800 bg-gray-900 max-md:max-h-[30dvh] max-md:flex-col max-md:border-b md:flex-col md:border-r ' + (collapsed ? 'md:w-12' : 'md:w-56')}>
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
              const name = vm?.name || 'Unavailable #' + server.id;
              const status = vm ? states[server.id]?.status || (vm.status === 'stopped' ? 'Stopped' : 'On demand') : 'Unavailable';
              const current = !browsing && server.id === active;
              return (
                <button type="button" key={server.id} onClick={() => open(server.id)} aria-pressed={current} title={name + ' · ' + status} aria-label={name + ', ' + status}
                  className={'flex shrink-0 items-center gap-3 border-orange-600 px-3 py-3 text-left max-md:border-b-2 md:border-l-2 ' + (current ? 'bg-orange-500/10 text-white' : 'border-transparent text-gray-300 hover:bg-gray-800')}>
                  <StatusDot value={vm && states[server.id]?.status} />
                  <span className={'min-w-0 flex-1 ' + (collapsed ? 'md:sr-only' : '')}>
                    <span className="block max-w-36 truncate font-mono text-xs font-medium">{name}</span>
                    <span className="mt-1 block truncate text-xs text-gray-400 max-md:hidden">{isConnected(status) ? server.tabs[server.selected].name || 'Shell' : status}</span>
                  </span>
                  <span className={'font-mono text-[11px] text-gray-400 max-md:hidden ' + (collapsed ? '' : 'border border-gray-700 px-1.5')}>{collapsed ? index + 1 : server.tabs.length}</span>
                </button>
              );
            })}
          </nav>
          <button type="button" className={control + ' h-10 border-t border-gray-800 max-md:hidden'} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? '»' : '« Collapse sidebar'}
          </button>
        </aside>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {browsing ? (
            <div className="flex-1 overflow-y-auto p-4 md:p-6">
              <ServerDirectory {...directory} servers={servers} open={open} />
            </div>
          ) : (
            <div className="flex min-h-11 shrink-0 items-center gap-3 border-b border-gray-800 bg-gray-900 px-3">
              <div className="min-w-0 flex-1 truncate font-mono text-sm">
                {selected?.name || 'Unavailable server'}
                {selected && states[active]?.target && <span className="ml-3 text-xs text-orange-400">{states[active].target}</span>}
                {selected && <span className="ml-3 text-xs text-gray-400 max-sm:hidden">{displayNode(selected.nodeRef)} / {selected.vmid}</span>}
              </div>
              <button type="button" className={control} onClick={close}>{selected ? 'Close server' : 'Remove server'} ×</button>
            </div>
          )}
          {!browsing && (!selected || selected.status === 'stopped') && (
            <div className="m-auto p-5 text-center text-sm text-gray-400">
              <p>{selected ? 'This server is stopped.' : 'Server unavailable. Check your access and SSH configuration.'}</p>
              <button type="button" className={control + ' mt-3 border border-gray-700'} onClick={directory.refresh} disabled={directory.refreshing}>{directory.refreshing ? 'Refreshing…' : 'Refresh servers'}</button>
            </div>
          )}
          <div className={browsing || !selected || selected.status === 'stopped' ? 'hidden' : 'min-h-0 flex-1'}>
            {servers.map((server) => {
              const vm = byId.get(server.id);
              if (!vm || !launched.has(server.id) || vm.status === 'stopped') return null;
              return <LiveServer key={server.id + ':' + vm.nodeRef} vm={vm} server={server} workspaceId={project.id} update={update} report={report} visible={!browsing && active === server.id} />;
            })}
          </div>
        </main>
      </div>
    </div>
  );
}
