import { useState } from 'react';
import { Link } from 'react-router-dom';
import { displayNode } from '../../utils/nodeRef.js';

export function ServerIcon({ className = 'h-4 w-4' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4h18v6H3zM3 14h18v6H3zM6 7h1M6 17h1" />
    </svg>
  );
}

export default function ServerDirectory({ vms, servers = [], open, refresh, refreshing, busy }) {
  const [query, setQuery] = useState('');
  const matches = vms.filter((vm) => [vm.name, vm.nodeRef, vm.vmid, vm.hostName].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section className="min-w-0">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="aaris-display mr-auto text-base text-gray-100">All servers <span className="ml-1 font-mono text-xs text-gray-400">{matches.length}</span></h2>
        <input type="search" aria-label="Search servers" placeholder="Search name, node or VM ID" className="input min-w-0 sm:!w-64" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className="text-xs text-gray-400 hover:text-white" onClick={refresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      <div className="divide-y divide-gray-800 border border-gray-800 bg-gray-900">
        {matches.map((vm) => {
          const present = servers.some((s) => s.id === vm.id);
          const base = '/vm/' + vm.nodeRef + '/' + vm.vmid;
          return (
            <div key={base} className="flex items-center gap-3 px-3 py-3 sm:px-4">
              <ServerIcon className="hidden h-4 w-4 shrink-0 text-gray-400 sm:block" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-gray-100" title={vm.name}>{vm.name}</div>
                <div className="truncate font-mono text-xs text-gray-400">{vm.hostName} · {displayNode(vm.nodeRef)} / {vm.vmid}</div>
              </div>
              <span className="flex items-center gap-2 text-xs text-gray-400 sm:w-28">
                <span className={'aaris-led ' + (vm.status === 'running' ? 'aaris-led--ok' : '')} />
                {vm.status}
              </span>
              {vm.id ? (
                <button type="button" disabled={busy} className="shrink-0 text-right text-xs font-medium text-orange-400 hover:text-orange-300 disabled:opacity-50 sm:w-28" onClick={() => open(vm.id)} aria-label={(present ? 'Switch to ' : 'Open ') + vm.name}>
                  {present ? 'Switch to' : 'Open SSH'} <span aria-hidden="true">→</span>
                </button>
              ) : <Link to={base + '/networking'} target="_blank" rel="noopener" className="shrink-0 text-right text-xs text-gray-400 hover:text-white sm:w-28">Set up SSH ↗</Link>}
            </div>
          );
        })}
        {!matches.length && <p className="p-6 text-center text-sm text-gray-400">{query ? 'No matching servers.' : 'No servers available for SSH.'}</p>}
      </div>
    </section>
  );
}
