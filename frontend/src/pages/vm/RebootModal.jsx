import { useState } from 'react';
import api from '../../api.js';
import DayPicker from '../../components/DayPicker.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import { Segmented } from '../../components/Tabs.jsx';
import TimezoneField from '../../components/TimezoneField.jsx';
import { defaultRebootTime } from '../../utils/reboots.js';
import { ALL_DAYS, localTimezone } from '../../utils/schedule.js';

export default function RebootModal({ vm, node, vmid, onClose, onSaved }) {
  const [repeats, setRepeats] = useState(false);
  const [at, setAt] = useState(defaultRebootTime);
  const [weekly, setWeekly] = useState({ time: '03:00', days: ALL_DAYS, timezone: localTimezone() });
  const [force, setForce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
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
    <Modal
      title={`Schedule a reboot of ${vm.name || `VM ${vmid}`}`} onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>Schedule reboot</Button></>}
    >
      <Segmented label="How often" options={[{ value: false, label: 'Once' }, { value: true, label: 'Repeating' }]} value={repeats} onChange={setRepeats} />
      {repeats ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Time"><Input type="time" required value={weekly.time} onChange={(e) => setWeekly({ ...weekly, time: e.target.value })} /></Field>
            <TimezoneField value={weekly.timezone} onChange={(timezone) => setWeekly({ ...weekly, timezone })} />
          </div>
          <DayPicker value={weekly.days} onChange={(days) => setWeekly({ ...weekly, days })} />
        </>
      ) : (
        <Field label="Date and time (your time)"><Input type="datetime-local" required value={at} onChange={(e) => setAt(e.target.value)} /></Field>
      )}
      {vm.type !== 'lxc' && (
        <Checkbox label="Reset the VM if it has not shut down after 5 minutes" hint="Like the reset button on a computer. Unsaved data in the VM is lost." checked={force} onChange={(e) => setForce(e.target.checked)} />
      )}
      <ErrorCallout error={error} />
    </Modal>
  );
}
