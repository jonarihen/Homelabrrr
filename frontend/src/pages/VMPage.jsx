import { useState, useEffect, useCallback, useContext, useMemo } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import Layout from '../components/Layout.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import VLANModal from '../components/VLANModal.jsx';
import VMHardwareModal from '../components/VMHardwareModal.jsx';
import VMScheduleModal from '../components/VMScheduleModal.jsx';
import ActionMenu from '../components/ActionMenu.jsx';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import useGuestAgent from '../hooks/useGuestAgent.js';
import { useConsoleSessions } from '../contexts/ConsoleSessionsContext.jsx';
import { OpenInWorkspace } from '../contexts/MinimizedWorkspace.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import api from '../api.js';
import { displayNode, routeNode } from '../utils/nodeRef.js';
import { usePhone } from '../utils/touchDevice.js';
import { sleepLabel, describeDays } from '../utils/schedule.js';
import { vmDisks } from '../utils/diskLabel.js';
import { primaryIp } from '../utils/guestAgentView.js';
import { leaseText } from '../utils/lease.js';
import { startPolling } from '../utils/polling.js';
import { WATCHING, powerOutcome, powerQuestion } from '../utils/powerAction.js';
import { POWER_ICONS } from './vm/icons.js';
import { Button, TextButton } from '../components/sections.jsx';
import { Empty, Loading } from '../components/Callout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Page from '../components/Page.jsx';
import { Tag } from '../components/Status.jsx';
import Tabs from '../components/Tabs.jsx';
import PerformanceSection from './vm/PerformanceSection.jsx';
import GuestAgentModal from './vm/GuestAgentModal.jsx';
import CloudInitCredentialsModal from './vm/CloudInitCredentialsModal.jsx';
import DeleteVMModal from './vm/DeleteVMModal.jsx';
import SnapshotsSection from './vm/SnapshotsSection.jsx';
import BackupsSection from './vm/BackupsSection.jsx';
import BackupCare from './vm/BackupCare.jsx';
import OverviewTab from './vm/OverviewTab.jsx';
import ConsoleTab from './vm/ConsoleTab.jsx';
import NetworkingTab from './vm/NetworkingTab.jsx';
import PowerTab from './vm/PowerTab.jsx';
import AlarmsTab from './vm/AlarmsTab.jsx';
import SettingsTab from './vm/SettingsTab.jsx';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'graphs', label: 'Graphs' },
  { key: 'console', label: 'Console' },
  { key: 'networking', label: 'Networking' },
  { key: 'backups', label: 'Backups' },
  { key: 'power', label: 'Power' },
  { key: 'alarms', label: 'Alarms' },
  { key: 'settings', label: 'Settings' },
];
// The page used to be one long scroll; its section links still find their way.
const OLD_SECTIONS = { '#vm-performance': 'graphs', '#vm-snapshots': 'backups', '#vm-backups': 'backups', '#vm-ip': 'networking', '#vm-ssh': 'networking' };

export default function VMPage() {
  const { node, vmid, tab: requested = 'overview', view } = useParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const base = `/vm/${node}/${vmid}`;
  const tab = TABS.some((item) => item.key === requested) ? requested : 'overview';

  const [vm, setVm] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [started, setStarted] = useState(null); // the last power action, until it has worked out
  const [actionError, setActionError] = useState('');
  const confirm = useConfirm();
  const toast = useToast();

  const { openSshSession, openVncSession } = useConsoleSessions();
  const openInWorkspace = useContext(OpenInWorkspace);
  const phone = usePhone();
  const [consoleLive, setConsoleLive] = useState(false); // in the Console tab

  const [config, setConfig] = useState(null);
  const [vlanModal, setVlanModal] = useState(''); // the interface to change
  const [networkVersion, setNetworkVersion] = useState(0);
  const [hardwareModal, setHardwareModal] = useState(false);
  const [scheduleModal, setScheduleModal] = useState(false);
  const [schedule, setSchedule] = useState(null);
  const [deleteModal, setDeleteModal] = useState(false);
  const [credModal, setCredModal] = useState(false);
  const [agentModal, setAgentModal] = useState(false);
  const [cloudInit, setCloudInit] = useState({ canReset: false, ciuser: '' });
  const [detectedIp, setDetectedIp] = useState('');
  const [ipCopied, setIpCopied] = useState(false);
  const { user } = useAuth();
  const canEditHw = !!(user?.isAdmin || user?.permissions?.canEditVmHardware);

  useDocumentTitle('VM', !vm);

  const loadVm = useCallback(async () => {
    try {
      const r = await api.get(`/vms/${node}/${vmid}/status`);
      setVm({
        ...r.data,
        nodeRef: r.data.nodeRef || node,
        node: r.data.node || displayNode(node),
        vmid: parseInt(vmid, 10),
      });
      setError('');
      return r.data;
    } catch (e) {
      if (e.response?.status === 403) setError('This VM does not exist, or you have no access to it.');
      else setError(e.response?.data?.error || 'Could not load the VM. Reload the page to try again.');
      return null;
    } finally { setLoading(false); }
  }, [node, vmid]);

  useEffect(() => {
    loadVm();
    const interval = setInterval(loadVm, 15000);
    return () => clearInterval(interval);
  }, [loadVm]);

  const loadConfig = useCallback(() => {
    return api.get(`/vms/${node}/${vmid}/config`).then((r) => setConfig(r.data)).catch(() => {});
  }, [node, vmid]);
  useEffect(() => { setConfig(null); loadConfig(); }, [loadConfig]);

  const disks = useMemo(() => vmDisks(config), [config]);
  const vlans = useMemo(() => Object.entries(config || {})
    .filter(([key, value]) => /^net\d+$/.test(key) && typeof value === 'string')
    .map(([name, value]) => ({ name, tag: value.match(/(?:^|,)tag=(\d+)/)?.[1] || '' })), [config]);

  const loadSchedule = useCallback(() => {
    api.get(`/vms/${node}/${vmid}/schedule`)
      .then(r => setSchedule(r.data?.schedule || null))
      .catch(() => {});
  }, [node, vmid]);

  useEffect(() => { loadSchedule(); }, [loadSchedule]);
  // Whether a cloud-init credential reset is offered (owner + cloud-init drive).
  const loadCloudInit = useCallback(() => {
    api.get(`/vms/${node}/${vmid}/cloudinit`)
      .then(r => setCloudInit({ canReset: !!r.data?.canReset, ciuser: r.data?.ciuser || '' }))
      .catch(() => setCloudInit({ canReset: false, ciuser: '' }));
  }, [node, vmid]);

  useEffect(() => { loadCloudInit(); }, [loadCloudInit]);

  const vmStatus = vm?.status;
  // Containers have no agent; the section and its menu entry stay hidden for them.
  const { agent, error: agentError, reload: reloadAgent } = useGuestAgent(node, vmid, vm?.type === 'lxc' ? undefined : vmStatus);
  // The agent can answer long after address discovery has stopped trying.
  const shownIp = detectedIp || primaryIp(agent?.guest);
  useEffect(() => {
    setDetectedIp('');
    if (!vmStatus) return undefined;
    let cancelled = false;
    let retryTimer;
    let attempts = 0;
    const controller = new AbortController();
    const discover = async () => {
      attempts += 1;
      let ip = '';
      try {
        const r = await api.get(`/vms/${node}/${vmid}/detected-ips`, { signal: controller.signal });
        ip = r.data?.candidates?.[0]?.ip || '';
      } catch {}
      if (cancelled) return;
      setDetectedIp(ip);
      if (!ip && vmStatus === 'running' && attempts < 20) {
        retryTimer = setTimeout(discover, 15000);
      }
    };
    discover();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(retryTimer);
    };
  }, [node, vmid, vmStatus]);

  const copyIp = async () => {
    try {
      await navigator.clipboard.writeText(shownIp);
      setIpCopied(true);
      setTimeout(() => setIpCopied(false), 1500);
    } catch { /* clipboard blocked (insecure context) — the IP is still selectable */ }
  };

  const vmName = vm?.name || `VM ${vmid}`;
  // Under way on this VM; the page may be showing another one by now.
  const power = started?.page === base ? started : null;

  // True when it was asked for. `asked`: the person has just confirmed it somewhere else.
  const action = async (act, { asked = false } = {}) => {
    const question = !asked && powerQuestion(act, vmName);
    if (question && !await confirm(question)) return false;
    const asking = { page: base, action: act, since: Date.now() };
    setActionLoading(true); setActionError(''); setStarted(asking);
    try {
      await api.post(`/vms/${node}/${vmid}/action`, { action: act });
      setStarted({ ...asking, accepted: true });
      return true;
    } catch (e) {
      setActionError(e.response?.data?.error || 'The server did not answer. Try again.');
      setStarted(null);
      return false;
    } finally { setActionLoading(false); }
  };

  // Look at the VM until what was asked for has happened, and say so.
  useEffect(() => {
    if (!power?.accepted) return undefined;
    let end = {};
    return startPolling({
      interval: 2000,
      request: loadVm,
      onUpdate: (now) => { end = powerOutcome(power.action, now, (Date.now() - power.since) / 1000, vmName); },
      shouldContinue: () => !end.ok && !end.error,
      onComplete: () => {
        setStarted(null);
        if (end.ok) toast.success(end.ok);
        else toast.error(end.error);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one run per action
  }, [power]);

  const renewLease = async () => {
    setActionLoading(true); setActionError('');
    try {
      const { data } = await api.post(`/vms/${node}/${vmid}/lease/renew`);
      const until = leaseText(data?.lease);
      toast.success(until ? `Lease renewed. ${until}.` : 'Lease renewed.');
      await loadVm();
    } catch (e) {
      setActionError(e.response?.data?.error || 'Could not renew the lease. Try again.');
    } finally { setActionLoading(false); }
  };

  const isRunning = vm?.status === 'running';

  // The console alone, as a page of its own.
  const consolePage = (kind) => {
    const query = new URLSearchParams({ ...(vm.name && { name: vm.name }), ...(kind === 'files' && { view: 'files' }) });
    return `/${kind === 'files' ? 'ssh' : kind}/${routeNode(vm)}/${vm.vmid}${query.size ? `?${query}` : ''}`;
  };

  // SSH to a VM of one's own goes to the workspace, which can be minimized. That
  // leaves this page, so it is not for when a console is open here. The rest opens
  // in a window; a phone has no room for those, so there it is a page.
  const workspace = !!vm?.assigned && !consoleLive;
  const openConsole = (kind, asWindow = false) => {
    if (kind !== 'vnc' && workspace && !asWindow) openInWorkspace(vm, { files: kind === 'files' });
    else if (phone) navigate(consolePage(kind));
    else if (kind === 'vnc') openVncSession(vm);
    else openSshSession(vm, { files: kind === 'files' });
  };

  // The running agent is still the old one, so give the guest a moment before asking again.
  const rebootForAgent = async (options) => {
    if (await action('reboot', options)) setTimeout(reloadAgent, 5000);
  };

  // Asked for and not there yet. Only Stop can still end a reboot or shutdown that hangs.
  const doing = power?.action || '';
  const cannotRestart = doing ? { disabled: true, hint: WATCHING[doing] } : {};
  const powerItems = [
    { label: 'Reboot', icon: POWER_ICONS.reboot, onSelect: () => action('reboot'), ...cannotRestart },
    { label: 'Shut down', icon: POWER_ICONS.shutdown, onSelect: () => action('shutdown'), ...cannotRestart },
    null,
    { label: 'Stop', icon: POWER_ICONS.stop, onSelect: () => action('stop'), danger: true, hint: 'Cuts the power' },
  ];
  const canForward = !!(user?.isAdmin || user?.permissions?.canManageFirewalls || user?.permissions?.canManagePortForwards);

  // ── Loading state ──
  if (loading) {
    return (
      <Layout>
        <Page title={`VM ${vmid}`} back={{ to: '/dashboard', label: 'My VMs' }}><Loading label="Loading the VM…" rows={4} /></Page>
      </Layout>
    );
  }

  // ── Error state ──
  if (error && !vm) {
    return (
      <Layout>
        <Page title={`VM ${vmid}`} back={{ to: '/dashboard', label: 'My VMs' }}><ErrorCallout error={error} /></Page>
      </Layout>
    );
  }

  if (OLD_SECTIONS[hash]) return <Navigate to={`${base}/${OLD_SECTIONS[hash]}`} replace />;
  if (requested !== tab) return <Navigate to={base} replace />;

  return (
    <Layout>
      <Page
        sticky
        title={vmName}
        back={{ to: '/dashboard', label: 'My VMs' }}
        status={<>
          <StatusBadge status={vm.status} />
          <span role="status" className={doing ? 'text-[13px] text-gray-400' : 'sr-only'}>{WATCHING[doing] || `The VM is ${vm.status}`}</span>
          {schedule?.enabled && <Tag title={`${sleepLabel(schedule)}, ${describeDays(schedule.days)}, ${schedule.timezone}`}>{sleepLabel(schedule)}{schedule.skipActive ? ', skipping next' : ''}</Tag>}
        </>}
        facts={<>
          <span className="font-mono">{vm.vmid}</span>
          <span>{[vm.hostName, displayNode(vm.node)].filter(Boolean).join(' / ')}</span>
          {shownIp && (
            <p>
              <span className="select-all font-mono text-gray-100">{shownIp}</span>
              <TextButton onClick={copyIp} aria-label={ipCopied ? `Copied IP address ${shownIp}` : `Copy IP address ${shownIp}`} className="ml-2">{ipCopied ? 'Copied' : 'Copy'}</TextButton>
              <span role="status" aria-live="polite" className="sr-only">{ipCopied ? 'IP address copied' : ''}</span>
            </p>
          )}
        </>}
        actions={isRunning ? <>
          <ConsoleButton label="SSH" workspace={workspace} onWindow={() => openConsole('ssh')} page={consolePage('ssh')} />
          <ConsoleButton label="VNC" onWindow={() => openConsole('vnc')} page={consolePage('vnc')} />
          <ConsoleButton label="Files" workspace={workspace} onWindow={() => openConsole('files')} page={consolePage('files')} />
          <ActionMenu label="Power" items={powerItems} />
        </> : <Button kind="primary" onClick={() => action('start')} disabled={!!doing}>Start</Button>}
        tabs={<Tabs label="VM sections" items={TABS.map((item) => ({ to: item.key === 'overview' ? base : `${base}/${item.key}`, label: item.label, end: item.key === 'overview' }))} />}
      >
        <ErrorCallout error={actionError} />

        {tab === 'overview' && (
          <OverviewTab
            vm={vm} base={base} ip={shownIp} vlans={vlans} disks={disks} schedule={schedule}
            agent={agent} agentError={agentError} onReloadAgent={reloadAgent} onAgentSettings={() => setAgentModal(true)} onRebootForAgent={() => rebootForAgent()}
            rebooting={!!doing} busy={actionLoading} onRenewLease={renewLease}
          />
        )}
        {tab === 'graphs' && (isRunning ? <PerformanceSection node={node} vmid={vmid} vm={vm} />
          : <Empty title="No graphs while the VM is off">They are recorded while it runs. Start it to see them.</Empty>)}
        {/* Stays mounted, so a console survives a look at another tab. */}
        <ConsoleTab
          key={`${node}/${vmid}`} vm={vm} base={base} visible={tab === 'console'} running={isRunning} busy={!!doing} onStart={() => action('start')}
          onWindow={openConsole} onLive={setConsoleLive} page={consolePage}
          view={view} onView={(kind) => navigate(`${base}/console/${kind}`, { replace: true })}
        />
        {tab === 'networking' && <NetworkingTab vm={vm} node={node} vmid={vmid} ip={shownIp} agent={agent} canForward={canForward} onChangeVlan={setVlanModal} reloadKey={networkVersion} />}
        {tab === 'backups' && <div key={`backups ${node}/${vmid}`} className="space-y-6"><SnapshotsSection vm={vm} node={node} vmid={vmid} onRolledBack={() => { loadVm(); loadConfig(); }} /><BackupCare node={node} vmid={vmid} /><BackupsSection vm={vm} node={node} vmid={vmid} /></div>}
        {tab === 'power' && (
          <PowerTab
            vm={vm} node={node} vmid={vmid} autostart={config ? Number(config.onboot) === 1 : null} onAutostartChanged={loadConfig}
            running={isRunning} doing={doing} onAction={action} schedule={schedule} onEditSchedule={() => setScheduleModal(true)}
          />
        )}
        {tab === 'alarms' && <AlarmsTab vm={vm} node={node} vmid={vmid} agent={agent} />}
        {tab === 'settings' && (
          <SettingsTab
            vm={vm} disks={disks} agent={agent} canEditHardware={canEditHw} onHardware={() => setHardwareModal(true)} onDiskGrown={() => { loadVm(); loadConfig(); }} onAgent={() => setAgentModal(true)}
            canResetLogin={cloudInit.canReset} onResetLogin={() => setCredModal(true)} onDelete={vm.canDelete === false ? null : () => setDeleteModal(true)}
          />
        )}
      </Page>

      {vlanModal && <VLANModal vm={vm} netInterface={vlanModal} onClose={() => setVlanModal('')} onSaved={() => { loadVm(); loadConfig(); setNetworkVersion((n) => n + 1); }} />}
      {hardwareModal && <VMHardwareModal vm={vm} disks={disks} onClose={() => setHardwareModal(false)} onSaved={() => { loadVm(); loadConfig(); }} />}
      {scheduleModal && <VMScheduleModal vm={vm} node={node} vmid={vmid} onClose={() => setScheduleModal(false)} onSaved={(s) => setSchedule(s)} />}
      {deleteModal && <DeleteVMModal vm={vm} node={node} onClose={() => setDeleteModal(false)} />}
      {agentModal && agent?.settings && (
        <GuestAgentModal vm={vm} node={node} vmid={vmid} agent={agent} onClose={() => setAgentModal(false)} onSaved={reloadAgent} onReboot={() => rebootForAgent({ asked: true })} />
      )}
      {credModal && (
        <CloudInitCredentialsModal
          vm={vm}
          node={node}
          vmid={vmid}
          ciuser={cloudInit.ciuser}
          onClose={() => setCredModal(false)}
          onApplied={loadVm}
        />
      )}
    </Layout>
  );
}

// Opens the console in the workspace or as a window in the portal, or with the arrow in its own browser tab.
function ConsoleButton({ label, workspace, onWindow, page }) {
  if (usePhone()) return <Button onClick={onWindow}>{label}</Button>;
  return (
    <span className="flex">
      <Button onClick={onWindow} title={`Open ${label} in ${workspace ? 'your workspace' : 'a window'}`}>{label}</Button>
      <a href={page} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} in a new tab`} title={`Open ${label} in a new tab`} className="-ml-px flex items-center border border-gray-700 px-2 text-gray-400 transition-colors hover:bg-gray-700 hover:text-gray-100">
        <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" /></svg>
      </a>
    </span>
  );
}
