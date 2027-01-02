import { useEffect, useRef, useState } from 'react';
import { savedTabs } from '../../utils/workspaceTerminals.js';
import { displayNode } from '../../utils/nodeRef.js';
import { SHORTCUTS } from '../../utils/consoleShortcuts.js';
import { isTouch } from '../../utils/touchDevice.js';
import Field, { Input } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button, TextButton } from '../sections.jsx';
import { Tag } from '../Status.jsx';

// A mark the person gives a VM, so these are not the colours of the design language.
const colors = [['#fb923c', 'Orange'], ['#f87171', 'Red'], ['#fbbf24', 'Yellow'], ['#34d399', 'Green'], ['#38bdf8', 'Blue'], ['#818cf8', 'Indigo'], ['#c084fc', 'Purple'], ['#f472b6', 'Pink']];

export function EditServer({ server, name, onSave, onClose }) {
  const [label, setLabel] = useState(server.label || '');
  const [color, setColor] = useState(server.color || '');
  return (
    <Modal
      title={`Label and colour of ${name}`} size="sm" onClose={onClose}
      onSubmit={() => { onSave({ color: color || undefined, label: label.trim() || undefined }); onClose(); }}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary">Save</Button></>}
    >
      <Field label="Label" hint="Only in this workspace, for telling your VMs apart."><Input autoFocus maxLength={24} placeholder="Production" value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      <fieldset>
        <legend className="mb-1.5 text-xs text-gray-400">Colour</legend>
        <div className="flex flex-wrap items-center gap-2">
          {colors.map(([value, word]) => (
            <button key={value} type="button" aria-label={word} title={word} aria-pressed={color === value} onClick={() => setColor(value)}
              className="h-7 w-7 font-semibold text-black outline-offset-2 pointer-coarse:h-11 pointer-coarse:w-11" style={{ backgroundColor: value }}>{color === value && '✓'}</button>
          ))}
          <input type="color" aria-label="Another colour" title="Another colour" className="h-7 w-9 cursor-pointer border border-gray-700 bg-gray-800 pointer-coarse:h-11 pointer-coarse:w-11" value={color || colors[0][0]} onChange={(e) => setColor(e.target.value)} />
          <Button size="small" kind="quiet" disabled={!color} onClick={() => setColor('')}>None</Button>
        </div>
      </fieldset>
      <div className="flex items-center gap-2 border border-gray-800 bg-gray-950 px-3 py-2 text-sm font-medium text-gray-100">
        <span className="h-4 w-1 shrink-0" style={{ backgroundColor: color || 'var(--line-strong)' }} />
        <span className="truncate">{name}</span>
        {label && <Tag className="ml-auto">{label}</Tag>}
      </div>
    </Modal>
  );
}

/** The VMs of the workspace on a phone, in place of the sidebar. */
export function ServerSheet({ servers, name, describe, dot, unread, current, waiting, onPick, onConnectAll, onAdd, onClose }) {
  return (
    <Modal title={name} onClose={onClose}>
      <ul aria-label="VMs in this workspace">
        {servers.map((server) => {
          const { title, status, available } = describe(server);
          return (
            <li key={server.id}>
              <button type="button" aria-current={server.id === current || undefined} aria-label={title + ', ' + status} aria-description={unread(server.id) ? 'New output' : undefined} onClick={() => onPick(server.id)}
                style={available && server.color ? { borderColor: server.color } : undefined}
                className={'flex min-h-14 w-full items-center gap-3 border-l-2 px-5 text-left active:bg-gray-700 ' + (server.id === current ? 'border-orange-600 bg-gray-800' : 'border-transparent')}>
                {dot(server.id)}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-gray-100">{title}</span>
                  <span className="block truncate text-xs text-gray-400">{available && server.label ? server.label + ', ' : ''}{status}</span>
                </span>
                {unread(server.id) && <span aria-hidden="true" className="h-2 w-2 shrink-0 bg-orange-600" />}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2 border-t border-gray-800 px-5 py-3">
        {waiting > 0 && <Button onClick={onConnectAll} className="flex-1">Connect all</Button>}
        <Button kind="primary" onClick={onAdd} className="flex-1">Open another VM</Button>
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
    results.push({ vm, server, detail: vm.status === 'stopped' ? 'Off' : 'Switch' });
    if (beside || vm.status === 'stopped') continue;
    savedTabs(server).forEach((tab) => results.push({ vm, server, tab, detail: tab.title }));
  }
  for (const vm of byId.values()) {
    if (!open.has(vm.id) && vm.status !== 'stopped') results.push({ vm, detail: 'Open' });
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
    <Modal title={beside ? 'Choose a second VM' : 'Quick switch'} onClose={onClose}>
      <div className="p-5">
        <Input autoFocus={!isTouch()} type="text" role="combobox" aria-expanded="true" aria-controls="ssh-results" aria-label="Find a VM or terminal"
          aria-activedescendant={matches.length ? 'choice-' + current : undefined} autoComplete="off"
          placeholder={beside ? 'Name, label or number' : 'Name, label, number or terminal'}
          value={query} onChange={(e) => { setQuery(e.target.value); setSelected(0); }} onKeyDown={keyDown} />
        <div ref={list} id="ssh-results" role="listbox" aria-label="Matches" className="mt-3 max-h-[50vh] overflow-y-auto">
          {matches.map(({ vm, server, detail, tab }, i) => (
            <div role="option" key={vm.id + '-' + (tab?.id || 'server')} id={'choice-' + i} aria-selected={i === current} onClick={() => pick(matches[i])}
              className={'flex cursor-pointer items-center gap-3 border-l-2 px-3 py-2 text-sm hover:bg-gray-700 ' + (i === current ? 'border-orange-600 bg-gray-800 text-gray-100' : 'border-transparent text-gray-100')}>
              {tab ? <>
                <span aria-hidden="true" className="ml-4 h-3 w-3 shrink-0 self-start border-b border-l border-gray-600" />
                <span className="min-w-0 flex-1 truncate text-[13px]">{detail}</span>
                <span className={'max-w-[40%] truncate text-xs ' + (query.trim() ? 'text-gray-400' : 'sr-only')}>{vm.name}</span>
                <span className="text-xs text-gray-400">{tab.kind}</span>
              </> : <>
                <span className="h-4 w-1 shrink-0" style={{ backgroundColor: server?.color || 'var(--line-strong)' }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{vm.name} {server?.label && <Tag className="ml-1">{server.label}</Tag>}</span>
                  <span className="block truncate font-mono text-xs text-gray-400">{displayNode(vm.nodeRef)}/{vm.vmid}</span>
                </span>
                <span className="shrink-0 text-xs text-gray-400">{detail}</span>
              </>}
            </div>
          ))}
        </div>
        {!matches.length && <p className="p-4 text-center text-sm text-gray-400">{beside && !query ? 'There is no other VM of yours that runs and is set up for SSH.' : 'No VM or terminal matches.'}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
          <p className="pointer-coarse:hidden">↑ ↓ to choose, Enter to open, Esc to close</p>
          {!beside && <TextButton className="min-h-9" onClick={() => { onClose(); onSearchPortal(query); }}>Search the portal instead</TextButton>}
        </div>
      </div>
    </Modal>
  );
}

export function WorkspaceHelp({ onClose }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <div className="space-y-5 p-5 text-sm text-gray-400">
        {SHORTCUTS.map(({ title, keys }) => (
          <section key={title}>
            <h3 className="mb-1 text-sm font-medium text-gray-100">{title}</h3>
            <dl className="divide-y divide-gray-800">
              {keys.map(([name, combination]) => (
                <div key={name} className="flex flex-wrap justify-between gap-x-4 py-1.5"><dt>{name}</dt><dd><kbd className="font-mono text-xs text-gray-100">{combination}</kbd></dd></div>
              ))}
            </dl>
          </section>
        ))}
        <p className="text-xs text-gray-400">You can also drag VMs, tabs and the divider. A double click puts the divider in the middle. Each tab stays on its VM. An orange light marks new output in a hidden terminal.</p>
      </div>
    </Modal>
  );
}
