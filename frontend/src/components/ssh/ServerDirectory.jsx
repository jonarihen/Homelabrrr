import { useState } from 'react';
import { displayNode } from '../../utils/nodeRef.js';
import { Empty } from '../Callout.jsx';
import { Input } from '../Field.jsx';
import { Button, Section } from '../sections.jsx';
import StatusBadge from '../StatusBadge.jsx';
import Table from '../Table.jsx';

export function ServerIcon({ className = 'h-4 w-4' }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4h18v6H3zM3 14h18v6H3zM6 7h1M6 17h1" />
    </svg>
  );
}

/** The person's own VMs, to open one over SSH. `servers` are those of the open workspace. */
export default function ServerDirectory({ vms, servers = [], open, refresh, refreshing, busy }) {
  const [query, setQuery] = useState('');
  const matches = vms.filter((vm) => [vm.name, vm.nodeRef, vm.vmid, vm.hostName].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Section
      title="My VMs"
      actions={<>
        <Input type="search" aria-label="Search my VMs" placeholder="Name, host or number" className="w-auto min-w-0 flex-1 basis-40 sm:w-64 sm:flex-none" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button onClick={refresh} busy={refreshing}>Refresh</Button>
      </>}
    >
      <Table
        label="My VMs" rows={matches} rowKey={(vm) => `${vm.nodeRef}/${vm.vmid}`}
        columns={[
          { key: 'name', title: 'Name' },
          { key: 'status', title: 'State', render: (vm) => <StatusBadge status={vm.status} /> },
          { key: 'where', title: 'Host', render: (vm) => [vm.hostName, displayNode(vm.nodeRef)].filter(Boolean).join(' / ') },
          { key: 'vmid', title: 'ID', mono: true },
        ]}
        actions={(vm) => {
          if (!vm.id) return <Button size="small" kind="quiet" to={`/vm/${vm.nodeRef}/${vm.vmid}/networking`} target="_blank" rel="noopener">Set up SSH ↗</Button>;
          const present = servers.some((server) => server.id === vm.id);
          return <Button size="small" disabled={busy} onClick={() => open(vm.id)} aria-label={`${present ? 'Switch to' : 'Open'} ${vm.name}`}>{present ? 'Switch' : 'Open'}</Button>;
        }}
        empty={query ? <Empty title="No VM matches">Try another name or number.</Empty> : <Empty title="You have no VMs yet">The ones that are assigned to you appear here.</Empty>}
      />
    </Section>
  );
}
