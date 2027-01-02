import { useState } from 'react';
import api from '../../api.js';
import DayPicker from '../../components/DayPicker.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input, Select } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import TimezoneField from '../../components/TimezoneField.jsx';
import { MAX_KEEP, scheduleForm } from '../../utils/backupSchedule.js';

export default function BackupScheduleModal({ url, schedule, storages, onClose, onSaved }) {
  const [form, setForm] = useState(() => scheduleForm(schedule, storages));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (change) => setForm((current) => ({ ...current, ...change }));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api.put(url, { ...form, keep: Number(form.keep) });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the schedule');
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Automatic backups" onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>Save</Button></>}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Time"><Input type="time" required value={form.time} onChange={(e) => set({ time: e.target.value })} /></Field>
        <TimezoneField value={form.timezone} onChange={(timezone) => set({ timezone })} />
      </div>
      <DayPicker value={form.days} onChange={(days) => set({ days })} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Storage">
          <Select required value={form.storage} onChange={(e) => set({ storage: e.target.value })}>
            {storages.map(({ storage }) => <option key={storage} value={storage}>{storage}</option>)}
          </Select>
        </Field>
        <Field label={`Backups to keep (1 to ${MAX_KEEP})`}>
          <Input type="number" inputMode="numeric" required min="1" max={MAX_KEEP} value={form.keep} onChange={(e) => set({ keep: e.target.value })} />
        </Field>
      </div>
      <p className="text-xs text-gray-400">Older backups this schedule made are deleted once a new one has worked. Backups made by hand always stay.</p>
      <ErrorCallout error={error} />
    </Modal>
  );
}
