import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input, Select } from '../../components/Field.jsx';
import Meter from '../../components/Meter.jsx';
import Modal from '../../components/Modal.jsx';
import { Button, Panel, Section } from '../../components/sections.jsx';
import Status, { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { dateTime } from '../../utils/dates.js';
import BackupFilesModal from './BackupFilesModal.jsx';
import { fmt } from './format.js';

const made = (backup) => (backup.ctime ? dateTime(backup.ctime * 1000) : backup.volid?.split('/').pop());
// PVE reports these as 1, '1' or true; `encrypted` also as a key fingerprint or a crypt-mode string.
const isProtected = (backup) => [1, '1', true].includes(backup.protected);
const isEncrypted = ({ encrypted }) => encrypted === 1 || encrypted === true || (typeof encrypted === 'string' && !['', '0', 'none', 'sign-only'].includes(encrypted));
const VERIFIED = {
  ok: ['ok', 'Verified', 'The backup server has checked it'],
  failed: ['danger', 'Verification failed', 'The backup server found it damaged. Do not rely on it.'],
};

export default function BackupsSection({ vm, node, vmid }) {
  const confirm = useConfirm();
  const base = `/vms/${node}/${vmid}`;
  const vmName = vm.name || `VM ${vmid}`;
  const [backups, setBackups] = useState(null); // null until loaded
  const [loadError, setLoadError] = useState(null);
  const [storages, setStorages] = useState(null); // null while loading
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState(null); // the backup that is being put back
  const [dialog, setDialog] = useState(null); // { kind: 'new' | 'restore' | 'files', backup }
  // Backup tasks tracked by the backend. Proxmox lists the archive it is still
  // writing, so without these a half-written dump looks like a finished backup.
  const [tasks, setTasks] = useState([]);
  const [dismissedTaskId, setDismissedTaskId] = useState(null);

  const loadBackups = useCallback(async () => {
    try {
      const r = await api.get(`${base}/backups`);
      setBackups(r.data);
      setLoadError(null);
    } catch (e) { setLoadError(e); }
  }, [base]);

  const loadTasks = useCallback(async () => {
    try {
      const r = await api.get(`${base}/backup-tasks`);
      setTasks(r.data || []);
      return r.data || [];
    } catch { return []; }
  }, [base]);

  useEffect(() => { loadBackups(); }, [loadBackups]);

  // The newest task as last seen, and how often to load the archives again for it.
  const followed = useRef({ task: null, reloads: 0 });
  const newest = (list) => (list[0] ? `${list[0].id} ${list[0].status}` : '');

  // Picked up on mount too, so a dump that outlived the tab is still reported.
  useEffect(() => { loadTasks().then((list) => { followed.current.task = newest(list); }); }, [loadTasks]);

  const latestTask = tasks[0] || null;
  const runningTask = tasks.find(t => t.status === 'running') || null;
  const runningTaskId = runningTask?.id ?? null;

  // Often while something runs, now and then otherwise: a schedule starts backups
  // by itself. The row id is stable across polls, so the interval isn't torn
  // down and rebuilt on every tick.
  useEffect(() => {
    const timer = setInterval(async () => {
      const task = newest(await loadTasks());
      const state = followed.current;
      // Started or finished: the archive appears, or loses its in-progress flag
      // and gets its real size. A schedule then deletes old ones, a moment later.
      if (task !== state.task) followed.current = { task, reloads: 3 };
      if (followed.current.reloads > 0) { followed.current.reloads -= 1; loadBackups(); }
    }, runningTaskId == null ? 15_000 : 5000);
    return () => clearInterval(timer);
  }, [runningTaskId, loadTasks, loadBackups]);

  useEffect(() => {
    api.get(`${base}/backup-storages`).then((r) => setStorages(r.data)).catch(() => setStorages([]));
  }, [base]);

  // How many there are on each storage, and how full that is.
  const places = useMemo(() => [...new Set(backups?.map((backup) => backup.storage))].sort().map((storage) => {
    const items = backups.filter((backup) => backup.storage === storage);
    const { total, used, type } = (storages || []).find((item) => item.storage === storage) || {};
    return {
      storage, used, total, count: items.length, size: items.reduce((sum, item) => sum + (item.size || 0), 0),
      full: total > 0 && used != null ? Math.round(used / total * 100) : null,
      // Only Proxmox Backup Server encrypts and verifies.
      pbs: type === 'pbs' || items.some((item) => /^pbs-/.test(item.format || '')),
    };
  }), [backups, storages]);
  const onPbs = (backup) => places.some((place) => place.storage === backup.storage && place.pbs);

  const create = async (form) => {
    await api.post(`${base}/backup`, form);
    setDialog(null);
    setError('');
    setDismissedTaskId(null);
    // No optimistic reload: the progress panel takes it from here and the
    // list is refreshed once the task actually finishes. Reloading at a fixed
    // delay is what used to render a half-written archive as a finished one.
    await Promise.all([loadTasks(), loadBackups()]);
  };
  const restore = async (backup, storage) => {
    await api.post(`${base}/restore`, { archive: backup.volid, ...(storage && { storage }) });
    setDialog(null);
    setError('');
    setRestored(backup);
  };
  const remove = async (backup) => {
    if (!await confirm({ title: 'Delete backup', message: `Delete the backup of ${vmName} from ${made(backup)}? This cannot be undone.`, confirmLabel: 'Delete', danger: true })) return;
    setDeleting(backup.volid);
    setError('');
    try {
      await api.delete(`${base}/backups/${backup.storage}/${backup.volid}`);
      setBackups((list) => list.filter((item) => item.volid !== backup.volid));
    } catch (e) {
      setError(e.response?.data?.error || 'Could not delete the backup. Try again.');
    } finally { setDeleting(null); }
  };

  const total = places.reduce((sum, { size }) => sum + size, 0);
  return (
    <Section
      title="Backups"
      about={`Full copies on backup storage.${backups?.length ? ` ${backups.length} so far, ${fmt(total)}.` : ''}`}
      actions={<Button kind={vm.status === 'running' ? 'primary' : 'plain'} onClick={() => setDialog({ kind: 'new' })}>New backup</Button>}
    >
      <ErrorCallout error={error} />
      {restored && (
        <Callout role="status" title={`Putting back the backup from ${made(restored)}`}>This can take several minutes. Start {vmName} again when it is done.</Callout>
      )}

      {/* Survives a reload, because the server keeps track of the task. */}
      {runningTask && (
        <Panel className="space-y-3">
          <Status tone="busy">Backing up{runningTask.storage ? ` to ${runningTask.storage}` : ''}</Status>
          {/* No percentage for a container, or before the first line: then it says nothing instead of 0%. */}
          <Meter percent={runningTask.progress ?? undefined} text={runningTask.progress == null ? '' : undefined} label={runningTask.progress_detail || 'Waiting for Proxmox to say how far it is…'} warn={101} danger={101} />
          <p className="text-xs text-gray-400">Leave the VM alone until this is done. Switching it off, moving or deleting it now leaves the backup incomplete.</p>
        </Panel>
      )}
      {/* One that failed on the way leaves a partial archive in the list. */}
      {!runningTask && latestTask?.status === 'failed' && latestTask.id !== dismissedTaskId && (
        <Callout tone="danger" role="alert" title={`The last backup failed${latestTask.storage ? ` on ${latestTask.storage}` : ''}`} actions={<Button size="small" onClick={() => setDismissedTaskId(latestTask.id)}>Dismiss</Button>}>
          <p>Anything it left behind is incomplete. Delete that before you rely on the backups of this VM.</p>
          {latestTask.status_detail && <p className="mt-1 break-all font-mono text-xs">{latestTask.status_detail}</p>}
        </Callout>
      )}

      <ErrorCallout error={loadError} fallback="Could not load the backups. Reload the page to try again." />
      {!backups ? !loadError && <Loading label="Loading the backups…" /> : (
        <Table
          label="Backups" rows={backups} rowKey="volid" sortBy={{ key: 'ctime', desc: true }}
          columns={[
            { key: 'ctime', title: 'Made', sort: (backup) => backup.ctime || 0, render: (backup) => (
              <span title={backup.volid} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {backup.ctime ? <When at={backup.ctime * 1000} exact /> : made(backup)}
                {isProtected(backup) && <Tag tone="warning" title="Cannot be deleted until somebody takes the protection off in Proxmox">protected</Tag>}
              </span>
            ) },
            // Everything else describes a finished archive, so an unfinished one says only that.
            { key: 'state', title: 'State', render: (backup) => {
              if (backup.inProgress) return <Status tone="busy">Being made</Status>;
              if (!onPbs(backup)) return null;
              const [tone, label, title] = VERIFIED[backup.verification?.state] || ['off', 'Not verified', 'The backup server has not checked it yet'];
              return <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 max-md:justify-end"><span title={title} className="inline-flex"><Status tone={tone}>{label}</Status></span><Tag>{isEncrypted(backup) ? 'encrypted' : 'not encrypted'}</Tag></span>;
            } },
            ...(backups.some((backup) => backup.notes) ? [{ key: 'notes', title: 'Notes' }] : []),
            { key: 'storage', title: 'Storage', mono: true },
            { key: 'size', title: 'Size', align: 'right', mono: true, sort: (backup) => backup.size || 0, render: (backup) => (backup.inProgress || !backup.size ? '' : fmt(backup.size)) },
          ]}
          actions={(backup) => {
            // It is incomplete, and if the task fails it is about to be garbage.
            const wait = backup.inProgress === true;
            const later = 'Possible once the backup is finished';
            const name = (verb) => ({ 'aria-label': `${verb} ${made(backup)}` });
            return <>
              <Button size="small" {...name('Files in the backup from')} onClick={() => setDialog({ kind: 'files', backup })} disabled={wait} title={wait ? later : 'Look at single files and download them'}>Files</Button>
              <Button size="small" {...name('Restore the backup from')} onClick={() => setDialog({ kind: 'restore', backup })} disabled={wait} title={wait ? later : 'Replace the whole VM with this backup'}>Restore</Button>
              <Button size="small" kind="danger" {...name('Delete the backup from')} onClick={() => remove(backup)} busy={deleting === backup.volid} disabled={wait} title={wait ? 'Cancel the backup in Proxmox first' : undefined}>Delete</Button>
            </>;
          }}
          empty={<Empty title="No backups yet">Make one now, or let the portal or Proxmox make them at set times.</Empty>}
        >
          <ul className="flex flex-wrap gap-x-6 gap-y-1">
            {places.map((place) => (
              <li key={place.storage} title={place.full === null ? undefined : `${fmt(place.used)} of ${fmt(place.total)} used`}>
                <span className="font-mono text-gray-100">{place.storage}</span>: {place.count} {place.count === 1 ? 'backup' : 'backups'}, {fmt(place.size)}
                {place.full !== null && <span className={place.full >= 85 ? 'text-yellow-400' : ''}>, {place.full}% full</span>}
              </li>
            ))}
          </ul>
        </Table>
      )}

      {dialog?.kind === 'new' && <NewBackupModal name={vmName} storages={storages} onCreate={create} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'restore' && <RestoreModal name={vmName} running={vm.status === 'running'} backup={dialog.backup} storages={storages} onRestore={restore} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'files' && <BackupFilesModal base={base} backup={dialog.backup} title={`Files in the backup from ${made(dialog.backup)}`} onClose={() => setDialog(null)} />}
    </Section>
  );
}

// Runs what a dialog is for. It closes by itself when that works, and says why when not.
function useSubmit(action, fallback) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(e.response?.data?.error || fallback); setBusy(false); }
  };
  return { busy, error, submit };
}

function NewBackupModal({ name, storages, onCreate, onClose }) {
  const [typed, setForm] = useState({ mode: 'snapshot', compress: 'zstd', notes: '' });
  const form = { storage: storages?.[0]?.storage || '', ...typed }; // the list may still be on its way
  const { busy, error, submit } = useSubmit(() => onCreate(form), 'Could not start the backup. Try again.');
  const set = (key) => ({ value: form[key], onChange: (e) => setForm({ ...typed, [key]: e.target.value }) });
  return (
    <Modal
      title={`New backup of ${name}`} onClose={onClose} onSubmit={submit}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!form.storage}>Start backup</Button></>}
    >
      {storages?.length === 0 && <Callout tone="warning">There is no backup storage you can use. Ask an administrator for one.</Callout>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Storage">
          <Select {...set('storage')}>{(storages || []).map(({ storage }) => <option key={storage} value={storage}>{storage}</option>)}</Select>
        </Field>
        <Field label="Compression">
          <Select {...set('compress')}>
            <option value="zstd">Zstandard</option>
            <option value="lzo">LZO, faster</option>
            <option value="gzip">gzip</option>
            <option value="0">None</option>
          </Select>
        </Field>
      </div>
      <Field label="While it is made, the VM">
        <Select {...set('mode')}>
          <option value="snapshot">keeps running (snapshot)</option>
          <option value="suspend">is paused (suspend)</option>
          <option value="stop">is shut down and started again (stop)</option>
        </Select>
      </Field>
      <Field label="Notes" optional><Input {...set('notes')} placeholder="Before the upgrade" /></Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}

function RestoreModal({ name, running, backup, storages, onRestore, onClose }) {
  const [storage, setStorage] = useState('');
  const { busy, error, submit } = useSubmit(() => onRestore(backup, storage), 'Could not start the restore. Try again.');
  return (
    <Modal
      title="Restore VM" onClose={onClose} onSubmit={submit}
      actions={<><Button onClick={onClose} autoFocus>Cancel</Button><Button type="submit" kind="destroy" busy={busy}>Restore</Button></>}
    >
      <Callout tone="danger" title={`Everything on ${name} is replaced`}>
        It goes back to the backup from {made(backup)}. What changed on it since then is lost. This cannot be undone.
      </Callout>
      {running && <p className="text-[13px] text-yellow-400">{name} is running. It has to be off for this, so shut it down first.</p>}
      <Field label="Storage for the disks">
        <Select value={storage} onChange={(e) => setStorage(e.target.value)}>
          <option value="">The same as before</option>
          {(storages || []).map((item) => <option key={item.storage} value={item.storage}>{item.storage}</option>)}
        </Select>
      </Field>
      <p className="break-all font-mono text-xs text-gray-400">{backup.volid?.split('/').pop()}</p>
      <ErrorCallout error={error} />
    </Modal>
  );
}
