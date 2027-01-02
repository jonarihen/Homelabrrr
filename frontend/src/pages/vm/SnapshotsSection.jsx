import { useState, useEffect, useCallback } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button, Section } from '../../components/sections.jsx';
import Status, { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { dateTime } from '../../utils/dates.js';
import { startPolling } from '../../utils/polling.js';
import { NAME_RULE, snapshotNameProblem, snapshotOutcome, snapshotRows } from '../../utils/snapshots.js';

const EMPTY = { name: '', description: '', vmstate: false };
// “pre-update” from 2 Jan 2027, 14:20
const described = (snap) => `“${snap.name}”${snap.snaptime ? ` from ${dateTime(snap.snaptime * 1000)}` : ''}`;

export default function SnapshotsSection({ vm, node, vmid, onRolledBack }) {
  const base = `/vms/${node}/${vmid}`;
  const vmName = vm.name || `VM ${vmid}`;
  const confirm = useConfirm();
  const toast = useToast();
  const [snapshots, setSnapshots] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // null while the form is closed
  const [refused, setRefused] = useState({}); // { name, error }: about the name, or from the server
  // What Proxmox is doing for us: { kind, name, upid }. It works on one thing per VM at a time.
  const [work, setWork] = useState(null);

  const loadSnapshots = useCallback(async () => {
    try {
      const r = await api.get(`${base}/snapshots`);
      setSnapshots(r.data);
      setLoadError('');
    } catch (e) { setLoadError(e.response?.data?.error || 'The server did not answer.'); }
  }, [base]);
  useEffect(() => { loadSnapshots(); }, [loadSnapshots]);

  // `fail` shows why it was refused, in the place where it was asked for.
  const start = async (kind, name, request, { fail = setError, ...details } = {}) => {
    setError('');
    setWork({ kind, name, ...details });
    try {
      const { data } = await request();
      setWork({ kind, name, ...details, upid: data?.upid || '' });
      return true;
    } catch (e) {
      setWork(null);
      fail(e.response?.data?.error || 'The server did not answer. Try again.');
      return false;
    }
  };

  // Proxmox answers at once and then works for seconds or minutes, so follow it to the end.
  const upid = work?.upid;
  useEffect(() => {
    if (upid === undefined) return undefined;
    let task = { status: 'unknown' };
    return startPolling({
      interval: 1500,
      // A task that cannot be looked up is not worth asking for again; the list still tells.
      request: (signal) => (upid ? api.get(`${base}/snapshot-tasks/${encodeURIComponent(upid)}`, { signal }).then((r) => r.data, (e) => {
        if (e.response?.status < 500) return task;
        throw e;
      }) : task),
      onUpdate: (data) => { task = data; },
      shouldContinue: (data) => data.status === 'running',
      onComplete: async () => {
        await loadSnapshots();
        const { ok, error: failed } = snapshotOutcome(work, task, vmName);
        setWork(null);
        if (ok) toast.success(ok);
        if (failed) setError(failed);
        if (work.kind === 'rollback') onRolledBack();
      },
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one run per task
  }, [upid]);

  // Made or deleted from somewhere else, or before this page was opened.
  const elsewhere = !work && !!snapshots?.some((snap) => snap.snapstate);
  useEffect(() => {
    if (!elsewhere) return undefined;
    const timer = setInterval(loadSnapshots, 4000);
    return () => clearInterval(timer);
  }, [elsewhere, loadSnapshots]);

  const create = async () => {
    const body = { ...form, name: form.name.trim() };
    const problem = snapshotNameProblem(body.name, snapshots || []);
    setRefused({ name: problem });
    if (problem) return;
    if (await start('create', body.name, () => api.post(`${base}/snapshots`, body), { description: body.description, fail: (why) => setRefused({ error: why }) })) setForm(null);
  };
  const remove = async (snap) => {
    if (!await confirm({
      title: 'Delete snapshot',
      message: `Delete ${described(snap)}? ${vmName} stays as it is, but it can no longer go back to that moment.`,
      confirmLabel: 'Delete',
      danger: true,
    })) return;
    start('delete', snap.name, () => api.delete(`${base}/snapshots/${encodeURIComponent(snap.name)}`));
  };
  const rollback = async (snap) => {
    if (!await confirm({
      title: 'Roll back VM',
      message: `Take ${vmName} back to ${described(snap)}? Everything that changed on its disks since then is lost, and its settings go back too. ${snap.vmstate ? 'It carries on running from that moment.' : 'If it is running, it is switched off.'}`,
      confirmLabel: 'Roll back',
      danger: true,
    })) return;
    start('rollback', snap.name, () => api.post(`${base}/snapshots/${encodeURIComponent(snap.name)}/rollback`));
  };

  const set = (change) => setForm((current) => ({ ...current, ...change }));

  return (
    <Section
      title="Snapshots"
      about="Quick restore points on the same storage. They do not replace a backup."
      actions={<Button onClick={() => { setRefused({}); setForm(EMPTY); }} disabled={!!work}>New snapshot</Button>}
    >
      <ErrorCallout error={error} />
      {loadError && <Callout tone="danger" role="alert" title="Could not load the snapshots" actions={<Button size="small" onClick={loadSnapshots}>Try again</Button>}>{loadError}</Callout>}
      {!snapshots ? !loadError && <Loading label="Loading the snapshots…" rows={2} /> : (
        <Table
          label="Snapshots" rowKey="name" rows={snapshotRows(snapshots, work)}
          columns={[
            { key: 'name', title: 'Name', mono: true },
            { key: 'snaptime', title: 'Made', render: (snap) => snap.snaptime && <When at={snap.snaptime * 1000} exact /> },
            { key: 'description', title: 'Description', render: (snap) => (snap.vmstate || snap.description) && <span className="inline-flex flex-wrap items-center gap-2 max-md:justify-end">{snap.description}{!!snap.vmstate && <Tag title="What was in the memory is kept too">with memory</Tag>}</span> },
          ]}
          actions={(snap) => (snap.doing ? <span role="status"><Status tone="busy">{snap.doing}</Status></span> : <>
            <Button size="small" onClick={() => rollback(snap)} disabled={!!work} aria-label={`Roll back to ${snap.name}`}>Roll back</Button>
            <Button size="small" kind="danger" onClick={() => remove(snap)} disabled={!!work} aria-label={`Delete ${snap.name}`}>Delete</Button>
          </>)}
          empty={!loadError && <Empty title="No snapshots yet">Make one before an update, so that you can go back.</Empty>}
        />
      )}

      {form && (
        <Modal
          title={`New snapshot of ${vmName}`} onClose={() => setForm(null)} onSubmit={create}
          actions={<><Button onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={!!work}>Create snapshot</Button></>}
        >
          <Field label="Name" hint={!refused.name && NAME_RULE} error={refused.name}><Input mono value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="pre-update" autoFocus autoCapitalize="none" autoComplete="off" spellCheck="false" /></Field>
          <Field label="Description" optional><Input value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="Before applying updates" /></Field>
          {vm.type !== 'lxc' && (
            <Checkbox
              label="Keep what is in the memory too" checked={form.vmstate} disabled={vm.status !== 'running'} onChange={(e) => set({ vmstate: e.target.checked })}
              hint={vm.status === 'running' ? 'After going back, the VM carries on running from that moment.' : 'Only while the VM is running.'}
            />
          )}
          <ErrorCallout error={refused.error} />
        </Modal>
      )}
    </Section>
  );
}
