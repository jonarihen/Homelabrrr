import { useState } from 'react';
import api from '../../api.js';
import DayPicker from '../../components/DayPicker.jsx';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import TimezoneField from '../../components/TimezoneField.jsx';
import { MAX_KEEP, scheduleForm } from '../../utils/backupSchedule.js';

export default function BackupScheduleModal({ url, schedule, storages, onClose, onSaved }) {
  const [form, setForm] = useState(() => scheduleForm(schedule, storages));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (change) => setForm((current) => ({ ...current, ...change }));

  const save = async (event) => {
    event.preventDefault();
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
    <Modal title="Automatic backups" onClose={onClose} size="md">
      <form onSubmit={save} className="space-y-5 p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-xs text-gray-400">
            Time
            <input type="time" required value={form.time} onChange={(e) => set({ time: e.target.value })} className="input mt-1.5" />
          </label>
          <TimezoneField value={form.timezone} onChange={(timezone) => set({ timezone })} />
        </div>
        <DayPicker value={form.days} onChange={(days) => set({ days })} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-xs text-gray-400">
            Storage
            <select required value={form.storage} onChange={(e) => set({ storage: e.target.value })} className="input mt-1.5">
              {storages.map(({ storage }) => <option key={storage} value={storage}>{storage}</option>)}
            </select>
          </label>
          <label className="block text-xs text-gray-400">
            Backups to keep (1 to {MAX_KEEP})
            <input type="number" inputMode="numeric" required min="1" max={MAX_KEEP} value={form.keep} onChange={(e) => set({ keep: e.target.value })} className="input mt-1.5" />
          </label>
        </div>
        <p className="text-xs text-gray-400">Older backups this schedule made are deleted once a new one has worked. Backups made by hand always stay.</p>

        {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </form>
    </Modal>
  );
}
