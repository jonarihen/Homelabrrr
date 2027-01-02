import { useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Loading } from '../../components/Callout.jsx';
import { Button, Panel, Section, TextLink } from '../../components/sections.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import Steps from '../../components/Steps.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { routeNode } from '../../utils/nodeRef.js';
import { PROVISION_FAILED, PROVISION_TERMINAL } from '../../utils/provisionStatus.js';
import { startPolling } from '../../utils/polling.js';

const READY = ['ready', 'warning'];

/** A VM on its way, step by step, until it is ready or has failed. */
export function Progress({ job, onAnother }) {
  const [row, setRow] = useState(null);
  const [lost, setLost] = useState(false);
  useEffect(() => startPolling({
    interval: 2000,
    request: (signal) => api.get(`/provision/status/${job.id}`, { signal }).then((r) => { setLost(false); return r.data; }, (err) => { if (!signal.aborted) setLost(true); throw err; }),
    onUpdate: setRow,
    shouldContinue: (now) => !PROVISION_TERMINAL.includes(now.status),
  }), [job.id]);

  const status = row?.status;
  const ready = READY.includes(status);
  const failed = PROVISION_FAILED.includes(status);
  return (
    <Section
      title={job.name || `VM ${job.vmid}`}
      about={ready ? 'Your VM is ready.' : failed ? 'The VM could not be created.' : 'This takes a few minutes. You can leave this page; it goes on without you.'}
      actions={row && <StatusBadge status={status} />}
    >
      <span role="status" className="sr-only">{ready ? `${job.name} is ready` : failed ? `${job.name} could not be created` : `${job.name} is being created`}</span>
      {status === 'warning' && row.status_detail && <Callout tone="warning" title="It works, with one thing to know">{row.status_detail}</Callout>}
      {failed && <Callout tone="danger" role="alert" title="What went wrong">{row.status_detail || 'The Proxmox task failed. An administrator can read more in the task log of Proxmox.'}</Callout>}
      {row ? <Panel><Steps label="Steps" steps={row.steps || []} /></Panel> : <Loading label="Starting…" rows={4} />}
      {lost && !ready && !failed && <p className="text-xs text-gray-400">The server does not answer. Trying again…</p>}
      <div className="flex flex-wrap gap-2">
        {ready && <Button kind="primary" to={`/vm/${job.nodeRef}/${job.vmid}`}>Open VM</Button>}
        <Button onClick={() => onAnother({ failed })}>{failed ? 'Try again' : 'Create another VM'}</Button>
      </div>
    </Section>
  );
}

const SHOWN = 5;

/** The VMs that were created here lately, and how that went. */
export function Recent() {
  const [jobs, setJobs] = useState([]);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const load = () => api.get('/provision/status').then((r) => setJobs(r.data)).catch(() => {});
    load();
    const interval = setInterval(load, 10_000);
    return () => clearInterval(interval);
  }, []);
  if (!jobs.length) return null;

  const columns = [
    { key: 'name', title: 'Name', render: (job) => <>
      {READY.includes(job.status) ? <TextLink to={`/vm/${routeNode(job)}/${job.vmid}`}>{job.name}</TextLink> : job.name}
      {job.status_detail && <span className={`mt-0.5 block text-xs font-normal ${job.status === 'warning' ? 'text-yellow-400' : 'text-gray-400'}`}>{job.status_detail}</span>}
    </> },
    { key: 'status', title: 'State', render: (job) => <StatusBadge status={job.status} /> },
    { key: 'source', title: 'From', render: (job) => job.template_name || job.image_name },
    { key: 'vmid', title: 'ID', mono: true },
    { key: 'created_at', title: 'Created', render: (job) => <When at={job.created_at} /> },
  ];
  return (
    <Section title="Created lately" actions={jobs.length > SHOWN && <Button aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${jobs.length}`}</Button>}>
      <Table label="Created lately" columns={columns} rows={all ? jobs : jobs.slice(0, SHOWN)} />
    </Section>
  );
}
