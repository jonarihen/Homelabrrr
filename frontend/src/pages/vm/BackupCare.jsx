import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { describeBackupSchedule } from '../../utils/backupSchedule.js';
import BackupScheduleModal from './BackupScheduleModal.jsx';

const Problem = ({ children }) => children && <span role="alert" className="mt-1 block text-red-300">{children}</span>;

function Schedule({ base }) {
  const confirm = useConfirm();
  const url = `${base}/backup-schedule`;
  const [state, setState] = useState(null); // { schedule, canEdit, off }
  const [storages, setStorages] = useState(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(url)
    .then((r) => { setState({ schedule: r.data?.schedule || null, canEdit: !!r.data?.canEdit, off: r.data?.enabled === false }); setError(''); })
    .catch((err) => setError(err.response?.data?.error || 'Could not load the backup schedule')), [url]);
  // Keeps the last result and the next time up to date while the tab is open.
  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    let current = true;
    api.get(`${base}/backup-storages`).then((r) => { if (current) setStorages(Array.isArray(r.data) ? r.data : []); }).catch(() => {});
    return () => { current = false; };
  }, [base]);

  const remove = async () => {
    if (!await confirm({ title: 'Remove the schedule', message: 'This VM is no longer backed up by itself. The backups it already has stay until you delete them.', confirmLabel: 'Remove', danger: true })) return;
    try { await api.delete(url); await load(); }
    catch (err) { setError(err.response?.data?.error || 'Could not remove the schedule'); }
  };

  if (!state) return <Row title="Automatic backups" about={<><span>{!error && 'Loading…'}</span><Problem>{error}</Problem></>} />;
  const { schedule, canEdit, off } = state;
  // Somebody else looks after the backups, but this VM has a schedule from before.
  if (off && !schedule) return null;
  const nowhere = storages?.length === 0;
  const { title, details } = schedule ? describeBackupSchedule(schedule) : {
    title: 'Automatic backups',
    details: [{ text: nowhere ? 'There is no backup storage you can use. Ask an administrator for one.' : 'The portal can make a backup at set times and keep the newest ones.' }],
  };
  return (
    <>
      <Row title={title} about={<>
        {off && <span className="block text-yellow-300">Switched off: an administrator has turned automatic backups off for the whole portal.</span>}
        {!off && details.map(({ text, bad }) => <span key={text} className={`block ${bad ? 'text-yellow-300' : ''}`}>{text}</span>)}
        <Problem>{error}</Problem>
      </>}>
        {canEdit && schedule && <Button onClick={remove} aria-label="Remove the backup schedule">Remove</Button>}
        {canEdit && !off && <Button kind={schedule ? 'plain' : 'primary'} onClick={() => setEditing(true)} disabled={!storages?.length}>{schedule ? 'Change' : 'Set up'}</Button>}
      </Row>
      {editing && <BackupScheduleModal url={url} schedule={schedule} storages={storages} onClose={() => setEditing(false)} onSaved={load} />}
    </>
  );
}

// Whether the portal mentions a missing backup of this VM.
function Reminder({ base, initial }) {
  const [enabled, setEnabled] = useState(initial.backupReminder !== false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const change = async (next) => {
    setSaving(true);
    setError('');
    try {
      await api.put(`${base}/backup-reminder`, { enabled: next });
      setEnabled(next);
    } catch (err) { setError(err.response?.data?.error || 'Could not change this'); }
    finally { setSaving(false); }
  };
  return (
    <Row title="Remind me of missing backups" about={<>
      Shown on your overview when there is no backup from the last 14 days. Switch it off for a VM that needs none.
      <Problem>{error}</Problem>
    </>}>
      <label className="flex items-center gap-2 text-xs text-gray-200 pointer-coarse:min-h-10">
        <input type="checkbox" role="switch" aria-label="Remind me of missing backups" checked={enabled} disabled={saving || !initial.canChange} onChange={(e) => change(e.target.checked)} className="h-4 w-4 accent-orange-600" />
        {enabled ? 'On' : 'Off'}
      </label>
    </Row>
  );
}

// Not there at all while the portal leaves backups to Proxmox, unless this VM
// still has a schedule, which does not run then.
export default function BackupCare({ node, vmid }) {
  const base = `/vms/${node}/${vmid}`;
  const [care, setCare] = useState(null);
  const [left, setLeft] = useState(false);
  useEffect(() => {
    let current = true;
    api.get(`${base}/attention`).then(async ({ data }) => {
      const schedule = data?.portalBackups === false && await api.get(`${base}/backup-schedule`).then((r) => r.data?.schedule).catch(() => null);
      if (current) { setCare(data || {}); setLeft(!!schedule); }
    }).catch(() => { if (current) setCare({}); });
    return () => { current = false; };
  }, [base]);
  if (!care || (care.portalBackups === false && !left)) return null;
  return (
    <Section title="Automatic">
      <Rows><Schedule base={base} />{care.portalBackups !== false && <Reminder base={base} initial={care} />}</Rows>
    </Section>
  );
}
