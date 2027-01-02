import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import useLinkedRow from '../../hooks/useLinkedRow.js';
import HardwareConnection from './HardwareConnection.jsx';
import HostModal from './hosts/HostModal.jsx';
import MaintenanceModal from './hosts/MaintenanceModal.jsx';
import MemoryCheck from './hosts/MemoryCheck.jsx';
import StorageForMembers from './hosts/StorageForMembers.jsx';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Meter from '../../components/Meter.jsx';
import Page from '../../components/Page.jsx';
import Status from '../../components/Status.jsx';
import When from '../../components/When.jsx';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';

const nodeRefOf = (host, node) => node.nodeRef || `${host.id}~${node.node}`;
const gb = (bytes) => Math.round(bytes / 1024 ** 3);
const uptime = (seconds) => {
  const days = Math.floor(seconds / 86400), hours = Math.floor((seconds % 86400) / 3600);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h`;
};
const trust = (host) => (host.tls_fingerprint ? 'certificate pinned' : host.verify_tls !== false ? 'certificate checked' : 'certificate not checked');

export default function PVEHostsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const linked = useLinkedRow('host');
  const [hosts, setHosts] = useState(null);
  const [error, setError] = useState('');
  const [statuses, setStatuses] = useState({}); // host id → what it answered; missing while it is asked the first time
  const [form, setForm] = useState(null); // { host } while the dialog is open, without one to add
  const [maintenance, setMaintenance] = useState(null); // { host, node }

  const check = useCallback((id) => {
    setStatuses((old) => ({ ...old, [id]: { ...old[id], loading: true } }));
    return api.get(`/admin/pve-hosts/${id}/status`).then(({ data }) => data, () => ({ online: false, error: 'The portal did not get an answer about this host.' }))
      .then((status) => setStatuses((old) => ({ ...old, [id]: status })));
  }, []);
  const load = useCallback(() => {
    api.get('/admin/pve-hosts').then(({ data }) => {
      setHosts(data); setError('');
      data.forEach((host) => check(host.id));
    }).catch((err) => setError(err.response?.data?.error || 'The hosts could not be loaded. Reload the page to try again.'));
  }, [check]);
  useEffect(load, [load]);

  const remove = async ({ id, name }) => {
    try {
      const { data: report } = await api.get(`/admin/pve-hosts/${id}/dependencies`);
      if (report.total > 0) {
        const lines = report.dependencies.map((item) => `${item.label}: ${item.count}`).join('\n');
        toast.error(`${name} cannot be deleted while the portal still uses it:\n\n${lines}\n\nReassign or remove those first.`);
        return;
      }
      if (!await confirm({ title: `Delete ${name}?`, message: 'The portal forgets the address and API token of this host. Nothing in the portal uses it, and the host itself is not changed.', confirmLabel: 'Delete host', danger: true })) return;
      await api.delete(`/admin/pve-hosts/${id}`);
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || `Could not delete ${name}. Try again.`);
    }
  };

  const endMaintenance = async (host, node) => {
    if (!await confirm({ title: `End maintenance on ${node.node}?`, message: 'New VMs can be placed on it again, and the notice on the overview goes away.', confirmLabel: 'End maintenance' })) return;
    try {
      await api.delete(`/admin/node-maintenance/${node.maintenance.id}`);
      check(host.id);
    } catch (err) {
      toast.error(err.response?.data?.error || `Could not end the maintenance on ${node.node}. Try again.`);
    }
  };

  const nodesOf = (host) => statuses[host.id]?.nodes || [];

  return (
    <Page title="Proxmox hosts" about="The servers that your VMs run on." actions={<Button kind="primary" onClick={() => setForm({})}>Add host</Button>}>
      <ErrorCallout error={error} />
      {!hosts && !error && <Loading label="Loading the hosts…" rows={4} />}
      {hosts?.length === 0 && (
        <Empty title="No host yet" action={<Button onClick={() => setForm({})}>Add host</Button>}>Add a Proxmox server with an API token. Its VMs then appear in the portal.</Empty>
      )}

      {hosts?.map((host) => {
        const status = statuses[host.id];
        return (
          <div key={host.id} {...linked(host.id)}>
            <Section
              title={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{host.name} <HostStatus status={status} /></span>}
              about={<HostFacts host={host} status={status} />}
              actions={<>
                <Button size="small" onClick={() => setForm({ host })} aria-label={`Edit host ${host.name}`}>Edit</Button>
                <Button size="small" kind="danger" onClick={() => remove(host)} aria-label={`Delete host ${host.name}`}>Delete</Button>
              </>}
            >
              {!status || (status.loading && !status.nodes && !status.error) ? <Loading label={`Asking ${host.name}…`} rows={1} />
                : !status.online ? (
                  <Rows>
                    <Row title="The portal cannot reach this host" about={status.error}>
                      <Button size="small" busy={status.loading} onClick={() => check(host.id)}>Try again</Button>
                    </Row>
                  </Rows>
                ) : (
                  <Rows>
                    {nodesOf(host).map((node) => <Node key={node.node} node={node} nodeRef={nodeRefOf(host, node)} onStart={() => setMaintenance({ host, node })} onEnd={() => endMaintenance(host, node)} />)}
                    <StorageForMembers hostId={host.id} hostName={host.name} />
                  </Rows>
                )}
            </Section>
          </div>
        );
      })}

      <MemoryCheck />

      {form && (
        <HostModal
          host={form.host} nodes={form.host ? nodesOf(form.host) : []}
          // The nodes that every host reports now: where an iLO may be moved to.
          rebindTargets={hosts?.flatMap((host) => nodesOf(host).map((node) => nodeRefOf(host, node)))}
          onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }}
        />
      )}
      {maintenance && (
        <MaintenanceModal
          node={maintenance.node.node} nodeRef={nodeRefOf(maintenance.host, maintenance.node)}
          onClose={() => setMaintenance(null)} onStarted={() => { check(maintenance.host.id); setMaintenance(null); }}
        />
      )}
    </Page>
  );
}

function HostStatus({ status }) {
  if (!status || status.loading) return <Status tone="off">Checking</Status>;
  return status.online ? <Status tone="ok">Online</Status> : <Status tone="danger">Offline</Status>;
}

function HostFacts({ host, status }) {
  const vms = status?.vmCount || 0;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      <span className="break-all font-mono">{host.host}:{host.port}</span>
      {status?.online && <><span>Proxmox VE {status.version}</span><span>{`${vms} ${vms === 1 ? 'VM' : 'VMs'}, ${status.runningVms || 0} running`}</span></>}
      <span className={trust(host).includes('not') ? 'text-yellow-400' : ''}>{trust(host)}</span>
    </span>
  );
}

// One server of the host: is it there, how busy is it, and its iLO.
function Node({ node, nodeRef, onStart, onEnd }) {
  const { maintenance } = node;
  const online = node.status === 'online';
  return (
    <div className="px-4 py-3">
      {/* On a phone the bars and the button go below the name. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-44">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm font-medium text-gray-100">{node.node}</span>
            {!online ? <Status tone="danger">Offline</Status> : maintenance && <Status tone="warning">In maintenance</Status>}
          </div>
          <div className="mt-0.5 space-x-3 break-words text-xs text-gray-400">
            {online && node.uptime > 0 && <span>{`up ${uptime(node.uptime)}`}</span>}
            {maintenance && (maintenance.until ? <span>ends <When at={maintenance.until} /></span> : maintenance.untilLabel && <span>{`until ${maintenance.untilLabel}`}</span>)}
            {maintenance?.reason && <span>{maintenance.reason}</span>}
          </div>
        </div>
        {online && (
          <div className="grid grid-cols-2 gap-4 max-sm:w-full sm:w-80">
            <Meter label="CPU" percent={(node.cpu || 0) * 100} />
            <Meter label="Memory" percent={node.maxmem ? node.mem / node.maxmem * 100 : undefined} text={node.maxmem ? `${gb(node.mem)} of ${gb(node.maxmem)} GB` : undefined} />
          </div>
        )}
        {maintenance ? <Button size="small" onClick={onEnd} aria-label={`End maintenance on ${node.node}`}>End maintenance</Button>
          : <Button size="small" onClick={onStart} aria-label={`Maintenance on ${node.node}`}>Maintenance</Button>}
      </div>
      <HardwareConnection nodeRef={nodeRef} />
    </div>
  );
}
