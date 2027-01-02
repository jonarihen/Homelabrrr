import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Loading } from '../components/Callout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Layout from '../components/Layout.jsx';
import NeedsAttention from '../components/NeedsAttention.jsx';
import Page from '../components/Page.jsx';
import NoVms from '../components/requests/NoVms.jsx';
import OverviewNews from '../components/requests/OverviewNews.jsx';
import { Button, Rows, Section } from '../components/sections.jsx';
import Status from '../components/Status.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import api from '../api.js';
import { routeNode, vmIdentityKey } from '../utils/nodeRef.js';
import { sizeOf } from '../utils/size.js';
import Hosts from './overview/Hosts.jsx';
import Links from './overview/Links.jsx';
import Notices from './overview/Notices.jsx';
import Setup from './overview/Setup.jsx';

const SHOWN = 8;

export default function WelcomePage() {
  const { user } = useAuth();
  const isAdmin = !!user?.isAdmin;
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [vms, setVms] = useState([]);
  const [vmsError, setVmsError] = useState('');
  const [notices, setNotices] = useState([]);
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadStatus = useCallback(async () => {
    try {
      const r = await api.get('/portal/status');
      setStatus(r.data);
      setStatusError('');
    } catch (e) {
      setStatusError(e.response?.data?.error || 'The state of the lab could not be loaded.');
    }
  }, []);

  const loadVms = useCallback(async () => {
    try {
      const r = await api.get('/vms');
      setVms(r.data);
      setVmsError('');
    } catch (e) {
      setVmsError(e.response?.data?.error || 'Your VMs could not be loaded. Reload the page to try again.');
    }
  }, []);

  const loadNotices = useCallback(async () => {
    try {
      const r = await api.get('/portal/notices', { params: isAdmin ? { all: 1 } : {} });
      setNotices(r.data);
    } catch { /* non-fatal */ }
  }, [isAdmin]);

  const loadLinks = useCallback(async () => {
    try {
      const r = await api.get('/portal/links');
      setLinks(r.data);
    } catch { /* non-fatal */ }
  }, []);

  useEffect(() => {
    Promise.allSettled([loadStatus(), loadVms(), loadNotices(), loadLinks()])
      .then(() => setLoading(false));
    const interval = setInterval(() => { loadStatus(); loadVms(); }, 30000);
    return () => clearInterval(interval);
  }, [loadStatus, loadVms, loadNotices, loadLinks]);

  // Somebody who sees every VM finds their own on top.
  const shown = useMemo(() => [...vms].sort((a, b) => (!!b.mine - !!a.mine)
    || ((b.status === 'running') - (a.status === 'running'))
    || (a.name || '').localeCompare(b.name || '')).slice(0, SHOWN), [vms]);
  const running = vms.filter((vm) => vm.status === 'running').length;

  return (
    <Layout>
      <Page title="Overview" facts={<LabLine status={status} error={statusError} />}>
        <OverviewNews />
        <NeedsAttention />

        {loading ? <Loading label="Loading the overview…" rows={4} /> : <>
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <div className="min-w-0 lg:col-span-2">
              <Section title="My VMs" about={vms.length > 0 && `${running} of ${vms.length} running`} actions={vms.length > 0 && <Button to="/dashboard">{vms.length > SHOWN ? `All ${vms.length} VMs` : 'Open list'}</Button>}>
                <ErrorCallout error={vmsError} />
                {vms.length > 0 ? <Rows>{shown.map((vm) => <VmLine key={vmIdentityKey(vm)} vm={vm} />)}</Rows> : !vmsError && <NoVms />}
              </Section>
            </div>
            <div className="min-w-0 space-y-6">
              <Notices notices={notices} vms={vms} maintenance={status?.maintenance} isAdmin={isAdmin} onChanged={loadNotices} />
              <Links links={links} isAdmin={isAdmin} onChanged={loadLinks} />
            </div>
          </div>
          {isAdmin && (
            <div className="grid items-start gap-6 lg:grid-cols-2">
              <Hosts status={status} />
              <Setup />
            </div>
          )}
        </>}
      </Page>
    </Layout>
  );
}

// The whole row leads to the VM: on a phone that is what a thumb aims at.
function VmLine({ vm }) {
  return (
    <Link to={`/vm/${routeNode(vm)}/${vm.vmid}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-2.5 hover:bg-gray-700 pointer-coarse:min-h-11 sm:grid-cols-[minmax(0,1fr)_8.5rem_6rem]">
      <span className="truncate text-sm font-medium text-gray-100">{vm.name || `VM ${vm.vmid}`}</span>
      <span className="font-mono text-xs text-gray-400 max-sm:hidden">{vm.detectedIp}</span>
      <StatusBadge status={vm.status} />
    </Link>
  );
}

const LAB = {
  operational: ['ok', () => 'The lab is up'],
  degraded: ['warning', ({ hostsTotal, hostsOnline }) => `${hostsTotal - hostsOnline} of ${hostsTotal} hosts ${hostsTotal - hostsOnline === 1 ? 'does' : 'do'} not answer`],
  down: ['danger', () => 'The lab is down'],
  unknown: ['off', () => 'There is no host yet'],
};

/** The state of the whole lab in one quiet line. */
function LabLine({ status, error }) {
  if (error) return <span>{error}</span>;
  if (!status) return <span>&nbsp;</span>;
  const [tone, words] = LAB[status.overall] || LAB.unknown;
  const { usage, maintenance = [] } = status;
  return <>
    <Status tone={tone}>{words(status)}</Status>
    {/* A drained node is in maintenance, which is no fault. */}
    {maintenance.map((m) => (
      <span key={m.id} className="inline-flex flex-wrap gap-x-2">
        <Status tone="warning">{m.node} is in maintenance{m.untilLabel && ` until about ${m.untilLabel}`}</Status>{m.reason}
      </span>
    ))}
    {usage && <>
      <span>CPU {Math.round(usage.cpuPct)}% of {usage.totalCores} cores</span>
      <span>Memory {sizeOf(usage.memUsed, usage.memTotal)}</span>
    </>}
  </>;
}
