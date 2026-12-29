import { useState } from 'react';
import api from '../../api.js';
import DayPicker from '../../components/DayPicker.jsx';
import Modal from '../../components/Modal.jsx';
import TimezoneField from '../../components/TimezoneField.jsx';
import { defaultRebootTime } from '../../utils/reboots.js';
import { ALL_DAYS, localTimezone } from '../../utils/schedule.js';
import { Button } from '../../components/sections.jsx';

export default function RebootModal({ vm, node, vmid, onClose, onSaved }) {
  const [repeats, setRepeats] = useState(false);
  const [at, setAt] = useState(defaultRebootTime);
  const [weekly, setWeekly] = useState({ time: '03:00', days: ALL_DAYS, timezone: localTimezone() });
  const [force, setForce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event) => {
    event.preventDefault();
    if (!repeats && !at) { setError('Choose a date and time'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post(`/vms/${node}/${vmid}/reboots`, { force, ...(repeats ? weekly : { at: new Date(at).toISOString() }) });
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not schedule the reboot');
      setSaving(false);
    }
  };

  return (
    <Modal title={`Schedule a reboot of ${vm.name || `VM ${vmid}`}`} onClose={onClose} size="md">
      <form onSubmit={save} className="space-y-5 p-5">
        <div role="group" aria-label="How often" className="flex w-fit bg-gray-800/50 p-0.5">
          {[[false, 'Once'], [true, 'Repeating']].map(([value, label]) => (
            <button key={label} type="button" aria-pressed={repeats === value} onClick={() => setRepeats(value)} className={`px-3 py-1.5 text-xs transition-colors ${repeats === value ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'}`}>{label}</button>
          ))}
        </div>

        {repeats ? (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block text-xs text-gray-400">
                Time
                <input type="time" required value={weekly.time} onChange={(e) => setWeekly({ ...weekly, time: e.target.value })} className="input mt-1.5" />
              </label>
              <TimezoneField value={weekly.timezone} onChange={(timezone) => setWeekly({ ...weekly, timezone })} />
            </div>
            <DayPicker value={weekly.days} onChange={(days) => setWeekly({ ...weekly, days })} />
          </>
        ) : (
          <label className="block text-xs text-gray-400">
            Date and time (your time)
            <input type="datetime-local" required value={at} onChange={(e) => setAt(e.target.value)} className="input mt-1.5" />
          </label>
        )}

        {vm.type !== 'lxc' && (
          <label className="flex items-start gap-3 text-sm text-gray-200">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} className="mt-0.5 accent-orange-600" />
            <span>Reset the VM if it has not shut down after 5 minutes<span className="mt-0.5 block text-xs text-gray-400">Like the reset button on a computer. Unsaved data in the VM is lost.</span></span>
          </label>
        )}

        {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={saving}>{saving ? 'Saving…' : 'Schedule reboot'}</Button>
        </div>
      </form>
    </Modal>
  );
}
