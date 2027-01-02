import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Callout, { Empty, Loading } from '../components/Callout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import { Checkbox, Input } from '../components/Field.jsx';
import Layout from '../components/Layout.jsx';
import Page from '../components/Page.jsx';
import NoVms from '../components/requests/NoVms.jsx';
import { Button, Row, Rows, Section, TextLink } from '../components/sections.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import Table from '../components/Table.jsx';
import { Segmented } from '../components/Tabs.jsx';
import VMCard, { cpuPercent, memoryPercent, vmHost, vmName, vmPath, VmTags } from '../components/VMCard.jsx';
import VmOwners from '../components/VmOwners.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import api from '../api.js';
import { routeNode, vmIdentityKey } from '../utils/nodeRef.js';
import { manyQuestion, powerQuestion, WATCHING } from '../utils/powerAction.js';
import { sizeOf } from '../utils/size.js';
import { matchesVm, OWNER_FILTERS } from '../utils/vmOwners.js';

const STATE_FILTERS = { All: () => true, Running: (vm) => vm.status === 'running', 'Not running': (vm) => vm.status !== 'running' };
const TYPE_FILTERS = { All: () => true, VM: (vm) => vm.type !== 'lxc', LXC: (vm) => vm.type === 'lxc' };
const choices = (filters) => Object.keys(filters).map((value) => ({ value, label: value }));
const NO_FILTERS = { search: '', owner: 'All', state: 'All', type: 'All' };

// A few VMs are cards, more than that a list that is quick to scan.
const FEW = 6;
const percent = (value) => (value === undefined ? null : `${Math.round(value)}%`);

export default function Dashboard() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const mayCreate = !!(user?.isAdmin || user?.canProvision || user?.canCreateVms);
  const [vms, setVms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState(NO_FILTERS);
  const filter = (key) => (value) => setFilters((old) => ({ ...old, [key]: value }));
  // A link can ask for something: /dashboard?search=maja
  const asked = useSearchParams()[0].get('search');
  useEffect(() => { if (asked !== null) setFilters((old) => ({ ...old, search: asked })); }, [asked]);

  const [selected, setSelected] = useState(new Set());
  const [doing, setDoing] = useState(''); // the action that is being sent
  const [bulkError, setBulkError] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api.get('/vms');
      setVms(r.data);
      setError('');
    } catch (e) {
      setError(e.response?.data?.error || 'Your VMs could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const interval = setInterval(load, 15000);
    return () => clearInterval(interval);
  }, [load]);

  const showsOwners = vms.some((vm) => vm.owners);
  const showsTypes = vms.some(TYPE_FILTERS.LXC) && vms.some(TYPE_FILTERS.VM);
  const shown = useMemo(() => vms
    .filter((vm) => matchesVm(vm, filters.search) && OWNER_FILTERS[filters.owner](vm) && STATE_FILTERS[filters.state](vm) && TYPE_FILTERS[filters.type](vm))
    .sort((a, b) => vmName(a).localeCompare(vmName(b), 'en', { numeric: true })), [vms, filters]);

  const toggle = useCallback((vm) => setSelected((old) => {
    const next = new Set(old);
    if (!next.delete(vmIdentityKey(vm))) next.add(vmIdentityKey(vm));
    return next;
  }), []);
  // Only what can be seen is acted on.
  const chosen = shown.filter((vm) => selected.has(vmIdentityKey(vm)));
  const allChosen = shown.length > 0 && chosen.length === shown.length;

  const runOnChosen = async (action) => {
    const names = chosen.map(vmName);
    const question = names.length === 1 ? powerQuestion(action, names[0]) : manyQuestion(action, names);
    if (question && !await confirm(question)) return;
    setDoing(action);
    setBulkError('');
    const results = await Promise.allSettled(chosen.map((vm) => api.post(`/vms/${routeNode(vm)}/${vm.vmid}/action`, { action })));
    const failed = results.flatMap((result, i) => (result.status === 'rejected' ? [`${names[i]}: ${result.reason.response?.data?.error || 'the server did not answer'}`] : []));
    if (failed.length) setBulkError({ title: `${failed.length} of ${names.length} did not work`, detail: failed.join('. ') });
    if (failed.length < names.length) toast.info(`${WATCHING[action].replace('…', '')} ${names.length - failed.length === 1 && names.length === 1 ? names[0] : `${names.length - failed.length} VMs`}.`);
    setDoing('');
    setSelected(new Set());
    // Proxmox needs a moment before it shows.
    for (const seconds of [2, 5, 10]) setTimeout(load, seconds * 1000);
  };

  const select = (vm) => <Checkbox checked={selected.has(vmIdentityKey(vm))} onChange={() => toggle(vm)} aria-label={`Select ${vmName(vm)}`} className="pointer-coarse:-my-3" />;
  const columns = [
    { key: 'name', title: 'Name', sort: vmName, render: (vm) => (
      <span className="flex items-start gap-3">
        {select(vm)}
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <Link to={vmPath(vm)} className="underline-offset-2 hover:underline">{vmName(vm)}</Link>
          <VmTags vm={vm} />
        </span>
        <span className="md:hidden"><StatusBadge status={vm.status} /></span>
      </span>
    ) },
    { key: 'status', title: 'State', sort: (vm) => vm.status, hideOnPhone: true, render: (vm) => <StatusBadge status={vm.status} /> },
    { key: 'ip', title: 'Address', mono: true, sort: (vm) => vm.detectedIp, render: (vm) => vm.detectedIp },
    { key: 'cpu', title: 'CPU', mono: true, align: 'right', sort: cpuPercent, render: (vm) => percent(cpuPercent(vm)) },
    { key: 'memory', title: 'Memory', mono: true, align: 'right', sort: memoryPercent, render: (vm) => percent(memoryPercent(vm)) },
    ...(showsOwners ? [{ key: 'owner', title: 'Belongs to', sort: (vm) => vm.owners?.[0]?.name, render: (vm) => <VmOwners vm={vm} /> }] : []),
    { key: 'host', title: 'Host', sort: vmHost, hideOnPhone: true, render: vmHost },
    { key: 'vmid', title: 'ID', mono: true, align: 'right', sort: (vm) => vm.vmid, hideOnPhone: true },
  ];

  return (
    <Layout>
      <Page
        title="My VMs"
        facts={<Facts vms={vms} loading={loading} />}
        actions={<>
          <Button onClick={load}>Refresh</Button>
          {mayCreate && vms.length > 0 && <Button kind="primary" to="/provision">New VM</Button>}
        </>}
      >
        <ErrorCallout error={error} />
        <LeaseNotes vms={vms} />
        {loading ? <Loading label="Loading your VMs…" rows={4} /> : vms.length === 0 ? !error && <NoVms /> : <>
          {vms.length > 1 && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-full sm:w-72">
                <Input type="search" aria-label="Search VMs" value={filters.search} onChange={(event) => filter('search')(event.target.value)} placeholder={showsOwners ? 'Name, number, address or owner' : 'Name, number or address'} />
              </div>
              <Segmented label="State" options={choices(STATE_FILTERS)} value={filters.state} onChange={filter('state')} />
              {showsTypes && <Segmented label="Kind" options={choices(TYPE_FILTERS)} value={filters.type} onChange={filter('type')} />}
              {showsOwners && <Segmented label="Whose" options={choices(OWNER_FILTERS)} value={filters.owner} onChange={filter('owner')} />}
              <Checkbox label="Select all" checked={allChosen} onChange={() => setSelected(new Set(allChosen ? [] : shown.map(vmIdentityKey)))} className="text-[13px]! text-gray-400! sm:ml-auto" />
            </div>
          )}
          {shown.length === 0 ? <Empty title="No VM matches" action={<Button onClick={() => setFilters(NO_FILTERS)}>Show all VMs</Button>} />
            : vms.length <= FEW ? (
              <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
                {shown.map((vm) => <VMCard key={vmIdentityKey(vm)} vm={vm} selected={selected.has(vmIdentityKey(vm))} onSelect={toggle} />)}
              </div>
            ) : <Table label="VMs" columns={columns} rows={shown} rowKey={vmIdentityKey} sortBy={{ key: 'name', desc: false }} rowClass={(vm) => (selected.has(vmIdentityKey(vm)) ? 'bg-gray-800' : '')} />}
          {vms.length === 1 && <WhatNext path={vmPath(vms[0])} />}
          <ErrorCallout error={bulkError} />
          {chosen.length > 0 && (
            <div role="group" aria-label="Selected VMs" className="sticky bottom-0 z-20 flex flex-wrap items-center justify-end gap-2 border border-gray-700 bg-gray-800 px-4 py-3">
              <span className="flex items-center justify-between gap-2 max-sm:w-full sm:mr-2">
                <span role="status" className="text-sm text-gray-100">{chosen.length} selected</span>
                <Button kind="quiet" onClick={() => setSelected(new Set())}>Clear</Button>
              </span>
              <Button className="max-sm:flex-1" onClick={() => runOnChosen('start')} disabled={!!doing} busy={doing === 'start'}>Start</Button>
              <Button className="max-sm:flex-1" onClick={() => runOnChosen('shutdown')} disabled={!!doing} busy={doing === 'shutdown'}>Shut down</Button>
              <Button className="max-sm:flex-1" kind="danger" onClick={() => runOnChosen('stop')} disabled={!!doing} busy={doing === 'stop'} title="Cuts the power">Stop</Button>
            </div>
          )}
        </>}
      </Page>
    </Layout>
  );
}

// With a single VM there is room to say what one does with it.
const DOORS = [
  { to: 'console', title: 'Console', about: 'Work on it here in the browser.', label: 'Open console' },
  { to: 'networking', title: 'Networking', about: 'Its address, its network, and how it can be reached from outside.', label: 'Open networking' },
  { to: 'backups', title: 'Snapshots and backups', about: 'The way back when something goes wrong.', label: 'Open backups' },
  { to: 'settings', title: 'Settings', about: 'Processor, memory, disks and sign-in.', label: 'Open settings' },
];
function WhatNext({ path }) {
  return (
    <Section title="What you can do with it">
      <Rows>{DOORS.map(({ to, title, about, label }) => <Row key={to} title={title} about={about}><Button to={`${path}/${to}`}>{label}</Button></Row>)}</Rows>
    </Section>
  );
}

function Facts({ vms, loading }) {
  if (loading) return <span>&nbsp;</span>;
  if (!vms.length) return null;
  const running = vms.filter((vm) => vm.status === 'running');
  const sum = (key) => running.reduce((total, vm) => total + (vm[key] || 0), 0);
  return <>
    <span>{running.length} of {vms.length} running</span>
    {running.length > 1 && <>
      <span>CPU {Math.round(sum('cpu') / running.length * 100)}% on average</span>
      <span>Memory {sizeOf(sum('mem'), sum('maxmem'))}</span>
    </>}
  </>;
}

// A lease that has ended comes first. The ones that end soon wait until that is solved.
function LeaseNotes({ vms }) {
  const ended = vms.filter((vm) => vm.lease?.status === 'expired');
  const ending = vms.filter((vm) => vm.lease?.status === 'expiring');
  const list = ended.length ? ended : ending;
  if (!list.length) return null;
  const names = list.map((vm) => <TextLink key={vmIdentityKey(vm)} to={vmPath(vm)}>{vmName(vm)}{!ended.length && ` (${vm.lease.daysRemaining} ${vm.lease.daysRemaining === 1 ? 'day' : 'days'})`}</TextLink>);
  return (
    <Callout
      tone={ended.length ? 'danger' : 'warning'}
      title={ended.length ? `The lease of ${ended.length === 1 ? '1 VM' : `${ended.length} VMs`} has ended, and ${ended.length === 1 ? 'it was' : 'they were'} shut down`
        : `The lease of ${ending.length === 1 ? '1 VM' : `${ending.length} VMs`} ends soon`}
    >
      <p>{ended.length ? 'Open the VM and renew its lease to start it again. Later, an administrator may remove it.' : 'Open the VM and renew its lease, or it is shut down then.'}</p>
      <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">{names}</p>
    </Callout>
  );
}
