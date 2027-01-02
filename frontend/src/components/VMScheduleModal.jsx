import { useState, useEffect } from 'react';
import api from '../api.js';
import { useConfirm } from '../contexts/FeedbackContext.jsx';
import { ALL_DAYS, localTimezone } from '../utils/schedule.js';
import Callout, { Loading } from './Callout.jsx';
import DayPicker from './DayPicker.jsx';
import ErrorCallout from './ErrorCallout.jsx';
import Field, { Checkbox, Input } from './Field.jsx';
import Modal from './Modal.jsx';
import { Button } from './sections.jsx';
import TimezoneField from './TimezoneField.jsx';
import When from './When.jsx';

export default function VMScheduleModal({ vm, node, vmid, onClose, onSaved }) {
  const confirm = useConfirm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [existing, setExisting] = useState(null);
  const [form, setForm] = useState({
    enabled: true,
    stopTime: '23:00',
    startTime: '08:00',
    days: ALL_DAYS,
    timezone: localTimezone(),
  });

  useEffect(() => {
    let cancelled = false;
    api.get(`/vms/${node}/${vmid}/schedule`)
      .then((r) => {
        if (cancelled) return;
        const s = r.data?.schedule;
        setExisting(s || null);
        if (s) {
          setForm({
            enabled: s.enabled,
            stopTime: s.stopTime || '23:00',
            startTime: s.startTime || '08:00',
            days: s.days || ALL_DAYS,
            timezone: s.timezone || localTimezone(),
          });
        }
      })
      .catch((e) => { if (!cancelled) setError(e.response?.data?.error || 'Could not load the schedule. Close this and try again.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [node, vmid]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    if (!form.stopTime || !form.startTime) return setError('Enter a time to stop and one to start.');
    if (form.stopTime === form.startTime) return setError('The times to stop and to start cannot be the same.');
    if (!form.days) return setError('Choose at least one day.');
    setSaving(true); setError('');
    try {
      const r = await api.put(`/vms/${node}/${vmid}/schedule`, {
        enabled: form.enabled,
        stopTime: form.stopTime,
        startTime: form.startTime,
        days: form.days,
        timezone: form.timezone,
      });
      onSaved?.(r.data?.schedule || null);
      onClose();
    } catch (e) {
      setError(e.response?.data?.error || 'Could not save the schedule. Try again.');
    } finally { setSaving(false); }
  };

  const remove = async () => {
    if (!await confirm({ title: 'Remove off hours', message: `${vm?.name || `VM ${vmid}`} is no longer shut down and started by itself.`, confirmLabel: 'Remove', danger: true })) return;
    setSaving(true); setError('');
    try {
      await api.delete(`/vms/${node}/${vmid}/schedule`);
      onSaved?.(null);
      onClose();
    } catch (e) {
      setError(e.response?.data?.error || 'Could not remove the schedule. Try again.');
      setSaving(false);
    }
  };

  const skip = async (on) => {
    setSaving(true); setError(''); setNotice('');
    try {
      const url = `/vms/${node}/${vmid}/schedule/skip`;
      const r = await (on ? api.post(url) : api.delete(url));
      setExisting(r.data?.schedule || null);
      onSaved?.(r.data?.schedule || null);
      setNotice(on ? 'The next stop is skipped.' : 'The next stop is not skipped.');
    } catch (e) {
      setError(e.response?.data?.error || 'Could not change this. Try again.');
    } finally { setSaving(false); }
  };

  const { skipActive } = existing || {};

  return (
    <Modal
      title="Off hours" onClose={saving ? () => {} : onClose} onSubmit={save}
      actions={<>
        {existing && <Button kind="danger" className="mr-auto" onClick={remove} disabled={saving}>Remove</Button>}
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" kind="primary" busy={saving} disabled={loading}>Save schedule</Button>
      </>}
    >
      {loading ? <Loading label="Loading the schedule…" /> : <>
        <p className="text-[13px] text-gray-400">
          Shuts {vm?.name || `VM ${vmid}`} down and starts it again at set times. If it does not shut down by itself, its power is cut. Started by hand in between, it runs until the next stop.
        </p>
        <Checkbox label="Use off hours" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Stop at"><Input type="time" required value={form.stopTime} onChange={(e) => set({ stopTime: e.target.value })} /></Field>
          <Field label="Start at"><Input type="time" required value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} /></Field>
        </div>
        <DayPicker value={form.days} onChange={(days) => set({ days })} />
        <TimezoneField value={form.timezone} onChange={(timezone) => set({ timezone })} />
        {existing?.enabled && (
          <Callout
            tone={skipActive ? 'warning' : 'info'}
            actions={skipActive ? <Button size="small" onClick={() => skip(false)} disabled={saving}>Do not skip</Button> : <Button size="small" onClick={() => skip(true)} disabled={saving}>Skip the next stop</Button>}
          >
            {skipActive ? <>The next stop is skipped. Off hours apply again from <When at={existing.skipUntil} exact />.</> : 'Need it tonight? The next stop can be skipped once.'}
          </Callout>
        )}
        <p role="status" className="sr-only">{notice}</p>
        <ErrorCallout error={error} />
      </>}
    </Modal>
  );
}
