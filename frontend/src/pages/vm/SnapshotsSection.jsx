import { useState, useEffect, useCallback } from 'react';
import api from '../../api.js';
import Field from '../../components/Field.jsx';
import { Button, Panel, Row, Rows, Section } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { startPolling } from '../../utils/polling.js';
import { NAME_RULE, snapshotNameProblem, snapshotOutcome, snapshotRows } from '../../utils/snapshots.js';

const EMPTY = { name: '', description: '', vmstate: false };
const when = (snap) => new Date(snap.snaptime * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
// “pre-update” from 2 Jan 2027, 14:20
const described = (snap) => `“${snap.name}”${snap.snaptime ? ` from ${when(snap)}` : ''}`;

export default function SnapshotsSection({ vm, node, vmid, onRolledBack }) {
  const base = `/vms/${node}/${vmid}`;
  const vmName = vm.name || `VM ${vmid}`;
  const confirm = useConfirm();
  const toast = useToast();
  const [snapshots, setSnapshots] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // null while the form is closed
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

  const start = async (kind, name, request, details = {}) => {
    setError('');
    setWork({ kind, name, ...details });
    try {
      const { data } = await request();
      setWork({ kind, name, ...details, upid: data?.upid || '' });
      return true;
    } catch (e) {
      setWork(null);
      setError(e.response?.data?.error || 'The server did not answer. Try again.');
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

  const create = async (event) => {
    event.preventDefault();
    const body = { ...form, name: form.name.trim() };
    const problem = snapshotNameProblem(body.name, snapshots || []);
    if (problem) { setError(problem); return; }
    if (await start('create', body.name, () => api.post(`${base}/snapshots`, body), { description: body.description })) setForm(null);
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

  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const rows = snapshotRows(snapshots || [], work);

  return (
    <Section
      title="Snapshots"
      about="Quick restore points on the same storage. They do not replace a backup."
      actions={<Button onClick={() => { setError(''); setForm(form ? null : EMPTY); }} disabled={!form && !!work}>{form ? 'Cancel' : 'New snapshot'}</Button>}
    >
      {error && <p role="alert" className="break-words border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{error}</p>}

      {form && (
        <Panel>
          <form onSubmit={create} className="space-y-4" aria-label="New snapshot">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Name">
                <input value={form.name} onChange={(e) => set('name')(e.target.value)} placeholder="pre-update" autoFocus autoCapitalize="none" autoComplete="off" spellCheck="false" aria-describedby="snapshot-name-rule" className="input" />
                <p id="snapshot-name-rule" className="mt-1.5 text-xs text-gray-400">{NAME_RULE}</p>
              </Field>
              <Field label="Description (optional)">
                <input value={form.description} onChange={(e) => set('description')(e.target.value)} placeholder="Before applying updates" className="input" />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {vm.type === 'lxc' ? <span /> : (
                <label className="flex items-center gap-2 text-xs text-gray-300">
                  <input type="checkbox" checked={form.vmstate} disabled={vm.status !== 'running'} onChange={(e) => set('vmstate')(e.target.checked)} className="h-4 w-4 accent-orange-600" />
                  Include RAM state (VM must be running)
                </label>
              )}
              <Button type="submit" kind="primary" disabled={!!work}>{work ? 'Starting…' : 'Create snapshot'}</Button>
            </div>
          </form>
        </Panel>
      )}

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">
          <p className="min-w-0 break-words">Could not load the snapshots. {loadError}</p>
          <Button onClick={loadSnapshots}>Try again</Button>
        </div>
      )}
      {!snapshots ? !loadError && <div className="h-16 animate-pulse bg-gray-800/50" /> : rows.length === 0 ? (
        !loadError && <Panel><p className="text-sm text-gray-400">No snapshots yet. Make one before an update, so that you can go back.</p></Panel>
      ) : (
        <Rows>
          {rows.map((snap) => (
            <Row
              key={snap.name}
              title={<span className="break-all font-mono">{snap.name}</span>}
              about={<span className="break-words">{[snap.snaptime ? when(snap) : '', snap.vmstate ? 'with RAM state' : '', snap.description].filter(Boolean).join(' · ')}</span>}
            >
              {snap.doing ? <span role="status" className="font-mono text-xs text-blue-300"><span aria-hidden="true" className="mr-2 inline-block h-1.5 w-1.5 animate-pulse bg-blue-400 align-middle" />{snap.doing}</span> : <>
                <Button onClick={() => rollback(snap)} disabled={!!work} aria-label={`Roll back to ${snap.name}`}>Roll back</Button>
                <Button kind="danger" onClick={() => remove(snap)} disabled={!!work} aria-label={`Delete ${snap.name}`}>Delete</Button>
              </>}
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}
