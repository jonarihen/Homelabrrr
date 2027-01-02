import { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api.js';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import { KINDS, discordProblem, mailProblem } from '../../utils/alarms.js';

export default function AlarmModal({ url, alarm, channels, disks, onClose, onSaved }) {
  const [form, setForm] = useState(() => (alarm
    ? { kind: alarm.kind, threshold: alarm.threshold ?? 85, minutes: alarm.minutes ?? 10, mountpoint: alarm.mountpoint, byMail: alarm.byMail, byDiscord: alarm.byDiscord }
    : { kind: 'disk', threshold: 85, minutes: 10, mountpoint: '', byMail: channels.mail === 'ready', byDiscord: false }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const kind = KINDS.find((item) => item.key === form.kind);
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  // A disk that is gone, or a VM that is off, must not lose the choice.
  const places = [...new Set([...disks, form.mountpoint].filter(Boolean))];
  const noMail = mailProblem(channels.mail);
  const noDiscord = discordProblem(channels.discord);

  const save = async (event) => {
    event.preventDefault();
    if (!form.byMail && !form.byDiscord) { setError('Choose mail, Discord or both.'); return; }
    setSaving(true);
    setError('');
    const body = { ...form, threshold: Number(form.threshold), minutes: Number(form.minutes) };
    try {
      await (alarm ? api.put(`${url}/${alarm.id}`, body) : api.post(url, body));
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the alarm');
      setSaving(false);
    }
  };

  return (
    <Modal title={alarm ? 'Change alarm' : 'New alarm'} onClose={onClose} size="md">
      <form onSubmit={save} className="space-y-5 p-5">
        <div>
          <label className="block text-xs text-gray-400">
            Tell me when
            <select value={form.kind} onChange={(e) => set({ kind: e.target.value, threshold: KINDS.find((item) => item.key === e.target.value).suggested ?? form.threshold })} className="input mt-1.5">
              {KINDS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </label>
          <p className="mt-1.5 text-xs text-gray-400">{kind.about}</p>
        </div>

        {kind.level && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {form.kind === 'disk' && (
              <label className="block text-xs text-gray-400">
                Disk
                <select value={form.mountpoint} onChange={(e) => set({ mountpoint: e.target.value })} className="input mt-1.5">
                  <option value="">Any disk</option>
                  {places.map((place) => <option key={place} value={place}>{place}</option>)}
                </select>
              </label>
            )}
            <label className="block text-xs text-gray-400">
              Above (percent)
              <input type="number" required min={1} max={99} value={form.threshold} onChange={(e) => set({ threshold: e.target.value })} className="input mt-1.5" />
            </label>
            {kind.timed && (
              <label className="block text-xs text-gray-400">
                For (minutes)
                <input type="number" required min={1} max={120} value={form.minutes} onChange={(e) => set({ minutes: e.target.value })} className="input mt-1.5" />
              </label>
            )}
          </div>
        )}

        <fieldset className="space-y-3">
          <legend className="mb-2 text-xs text-gray-400">Send it to</legend>
          <Channel label="Mail" checked={form.byMail} onChange={(byMail) => set({ byMail })} blocked={noMail && !alarm?.byMail}>
            {noMail ? <>{noMail} {channels.mail !== 'no_server' && <Link to="/account/notifications" className="text-orange-400 hover:text-orange-300">Open notification settings</Link>}</> : 'Only you get it.'}
          </Channel>
          <Channel label="Discord" checked={form.byDiscord} onChange={(byDiscord) => set({ byDiscord })} blocked={noDiscord && !alarm?.byDiscord}>
            {noDiscord ? <>{noDiscord} {channels.discord.names.length > 0 && <Link to="/account/notifications" className="text-orange-400 hover:text-orange-300">Open notification settings</Link>}</>
              : <>Goes to {channels.discord.names.join(', ')}, a shared channel.</>}
          </Channel>
          {form.byDiscord && !noDiscord && (
            <p role="note" className="border border-yellow-600/40 bg-yellow-900/10 p-2.5 text-xs text-yellow-300">
              Everyone with access to that Discord server can read these alarms, including the name of your VM and what happened to it. Use mail to keep them to yourself.
            </p>
          )}
        </fieldset>

        {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={saving}>{saving ? 'Saving…' : 'Save alarm'}</Button>
        </div>
      </form>
    </Modal>
  );
}

// A channel that does not work cannot be chosen, but one chosen before can be switched off and on again.
function Channel({ label, checked, onChange, blocked, children }) {
  return (
    <div className="flex items-start gap-3">
      <input id={`alarm-${label}`} type="checkbox" checked={checked} disabled={!!blocked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 accent-orange-600" />
      <div>
        <label htmlFor={`alarm-${label}`} className="text-sm text-gray-200">{label}</label>
        <p className="text-xs text-gray-400">{children}</p>
      </div>
    </div>
  );
}
