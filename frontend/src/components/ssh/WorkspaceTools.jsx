import { useEffect, useRef, useState } from 'react';
import { savedTabs } from '../../utils/workspaceTerminals.js';
import { displayNode } from '../../utils/nodeRef.js';
import { isTouch } from '../../utils/touchDevice.js';
import Modal from '../Modal.jsx';

const colors = ['#fb923c', '#f87171', '#fbbf24', '#34d399', '#38bdf8', '#818cf8', '#c084fc', '#f472b6'];

export function EditServer({ server, name, onSave, onClose }) {
  const [label, setLabel] = useState(server.label || '');
  const [color, setColor] = useState(server.color || '');
  return (
    <Modal title="Server appearance" size="sm" onClose={onClose}>
      <form className="space-y-5 p-5 text-sm" onSubmit={(event) => {
        event.preventDefault();
        onSave({ color: color || undefined, label: label.trim() || undefined });
        onClose();
      }}>
        <div className="flex items-center gap-2 border border-gray-800 bg-gray-950 px-3 py-2 font-mono">
          <span className="h-4 w-1 shrink-0" style={{ backgroundColor: color || '#64748b' }} />
          <span className="truncate">{name}</span>
          {label && <span className="ml-auto truncate text-xs text-gray-300">{label}</span>}
        </div>
        <label className="block text-gray-300">Environment label
          <input autoFocus className="input mt-2" maxLength={24} placeholder="e.g. Production" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <fieldset>
          <legend className="mb-2 text-gray-300">Server color</legend>
          <div className="flex flex-wrap items-center gap-2">
            {colors.map((value) => (
              <button key={value} type="button" aria-label={'Use ' + value} aria-pressed={color === value} onClick={() => setColor(value)}
                className="h-6 w-6 rounded-sm text-black outline-offset-2 focus-visible:outline" style={{ backgroundColor: value }}>{color === value && '✓'}</button>
            ))}
            <input type="color" aria-label="Custom server color" className="h-7 w-8 cursor-pointer bg-gray-700" value={color || colors[0]} onChange={(e) => setColor(e.target.value)} />
            <button type="button" onClick={() => setColor('')} className="text-xs text-gray-400 hover:text-white">Clear</button>
          </div>
        </fieldset>
        <p className="text-xs text-gray-400">These settings apply only in this workspace.</p>
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-3 py-2 text-gray-300">Cancel</button>
          <button type="submit" className="btn-primary px-3 py-2">Apply</button>
        </div>
      </form>
    </Modal>
  );
}

/** The servers of the workspace on a phone, in place of the sidebar. */
export function ServerSheet({ servers, name, describe, dot, unread, current, waiting, onPick, onConnectAll, onAdd, onClose }) {
  return (
    <Modal title={name} onClose={onClose}>
      <ul aria-label="Open servers">
        {servers.map((server) => {
          const { title, status, available } = describe(server);
          return (
            <li key={server.id}>
              <button type="button" aria-current={server.id === current || undefined} aria-label={title + ', ' + status} aria-description={unread(server.id) ? 'New output' : undefined} onClick={() => onPick(server.id)}
                style={available && server.color ? { borderColor: server.color } : undefined}
                className={'flex min-h-14 w-full items-center gap-3 border-l-2 px-5 text-left active:bg-gray-800 ' + (server.id === current ? 'border-orange-600 bg-orange-500/10' : 'border-transparent')}>
                {dot(server.id)}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-sm text-gray-100">{title}</span>
                  <span className="block truncate text-xs text-gray-400">{available && server.label ? server.label + ' · ' : ''}{status}</span>
                </span>
                {unread(server.id) && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-3 border-t border-gray-800 p-4 text-sm">
        <button type="button" onClick={onAdd} className="btn-primary min-h-11 flex-1 px-4 font-medium">Add a server</button>
        {waiting > 0 && <button type="button" onClick={onConnectAll} className="min-h-11 flex-1 border border-gray-700 px-4 text-gray-200">Connect all</button>}
      </div>
    </Modal>
  );
}

function choices(vms, servers, beside) {
  const byId = new Map(vms.filter((vm) => vm.id).map((vm) => [vm.id, vm]));
  const open = new Set(servers.map((s) => s.id));
  const results = [];
  for (const server of servers) {
    const vm = byId.get(server.id);
    if (!vm || (beside && (vm.id === beside || vm.status === 'stopped'))) continue;
    results.push({ vm, server, detail: vm.status === 'stopped' ? 'Stopped' : 'Open server' });
    if (beside || vm.status === 'stopped') continue;
    savedTabs(server).forEach((tab) => results.push({ vm, server, tab, detail: tab.title }));
  }
  for (const vm of byId.values()) {
    if (!open.has(vm.id) && vm.status !== 'stopped') results.push({ vm, detail: 'Open SSH' });
  }
  return results;
}

export function SwitchServer({ directory, servers, beside, onPick, onSearchPortal, onClose }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const list = useRef(null);
  const matches = choices(directory.vms, servers, beside).filter(({ vm, server, detail }) =>
    [vm.name, vm.nodeRef, vm.vmid, vm.hostName, server?.label, detail].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const current = Math.min(selected, Math.max(0, matches.length - 1));
  useEffect(() => { list.current?.children[current]?.scrollIntoView({ block: 'nearest' }); }, [current, query]);
  const pick = (item) => {
    onClose();
    onPick(item.vm.id, item.tab, !!beside);
  };
  const keyDown = (e) => {
    if (e.nativeEvent.isComposing || !matches.length) return;
    if (e.key === 'Enter') pick(matches[current]);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setSelected((current + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    else return;
    e.preventDefault();
  };
  return (
    <Modal title={beside ? 'Choose a second server' : 'Quick switch'} onClose={onClose}>
      <div className="p-4">
        <input autoFocus={!isTouch()} type="text" role="combobox" aria-expanded="true" aria-controls="ssh-results" aria-label="Find a server or terminal"
          aria-activedescendant={matches.length ? 'choice-' + current : undefined} autoComplete="off" className="input"
          placeholder={beside ? 'Search assigned servers' : 'Search server, environment or terminal'}
          value={query} onChange={(e) => { setQuery(e.target.value); setSelected(0); }} onKeyDown={keyDown} />
        <div ref={list} id="ssh-results" role="listbox" aria-label="Matches" className="mt-3 max-h-[50vh] overflow-y-auto">
          {matches.map(({ vm, server, detail, tab }, i) => (
            <div role="option" key={vm.id + '-' + (tab?.id || 'server')} id={'choice-' + i} aria-selected={i === current} onClick={() => pick(matches[i])}
              className={'flex cursor-pointer items-center gap-3 border-l-2 px-3 py-2 text-sm hover:bg-gray-800 ' + (i === current ? 'border-orange-500 bg-orange-500/10 text-white' : 'border-transparent text-gray-300')}>
              {tab ? <>
                <span aria-hidden="true" className="ml-4 h-3 w-3 shrink-0 self-start border-b border-l border-gray-600" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{detail}</span>
                <span className={'max-w-[40%] truncate text-xs ' + (query.trim() ? 'text-gray-300' : 'sr-only')}>{vm.name}</span>
                <span className="font-mono text-[11px] text-gray-400">{tab.kind}</span>
              </> : <>
                <span className="h-4 w-1 shrink-0" style={{ backgroundColor: server?.color || '#475569' }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{vm.name} {server?.label && <span className="ml-1 text-xs text-gray-300">{server.label}</span>}</span>
                  <span className="block truncate font-mono text-[11px] text-gray-400">{displayNode(vm.nodeRef)} / {vm.vmid}</span>
                </span>
                <span className="shrink-0 text-xs text-gray-400">{detail}</span>
              </>}
            </div>
          ))}
        </div>
        {!matches.length && <p className="p-4 text-center text-sm text-gray-400">{beside && !query ? 'You need another assigned server with SSH configured.' : 'No matching servers or terminals.'}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
          <p className="pointer-coarse:hidden">↑ ↓ to navigate · Enter to open · Esc to cancel</p>
          {!beside && <button type="button" className="min-h-9 text-orange-400 hover:text-orange-300" onClick={() => { onClose(); onSearchPortal(query); }}>Search the portal instead</button>}
        </div>
      </div>
    </Modal>
  );
}

export function WorkspaceHelp({ onClose }) {
  const shortcuts = [
    ['Quick switch', 'Ctrl + K'],
    ['Previous or next server', 'Ctrl + Shift + ↑ / ↓'],
    ['Previous or next tab', 'Ctrl + Shift + ← / →'],
    ['Move a focused server', 'Alt + Shift + ↑ / ↓'],
    ['Move a focused tab', 'Alt + Shift + ← / →'],
    ['Leave the terminal, for its search field', 'Ctrl + Shift + F'],
    ['From the search field back to the terminal', 'Esc'],
  ];
  return (
    <Modal title="Workspace shortcuts" onClose={onClose}>
      <div className="space-y-4 p-5 text-sm text-gray-300">
        {shortcuts.map(([name, keys]) => (
          <div key={name} className="flex flex-wrap justify-between gap-2"><span>{name}</span><kbd className="text-xs text-orange-300">{keys}</kbd></div>
        ))}
        <p className="border-t border-gray-700 pt-4 text-xs leading-5 text-gray-400">You can also drag servers and tabs to reorder them. Each tab stays on its server. A dot marks new output in a hidden terminal.</p>
      </div>
    </Modal>
  );
}
