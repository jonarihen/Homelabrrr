import { useState } from 'react';
import api from '../../api.js';
import Callout from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button, TextLink } from '../../components/sections.jsx';
import { KINDS, discordProblem, mailProblem } from '../../utils/alarms.js';

const SettingsLink = () => <TextLink to="/account/notifications">Open notification settings</TextLink>;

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

  const save = async () => {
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
    <Modal
      title={alarm ? 'Change alarm' : 'New alarm'} onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>Save alarm</Button></>}
    >
      <Field label="Tell me when" hint={kind.about}>
        <Select value={form.kind} onChange={(e) => set({ kind: e.target.value, threshold: KINDS.find((item) => item.key === e.target.value).suggested ?? form.threshold })}>
          {KINDS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
        </Select>
      </Field>

      {kind.level && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {form.kind === 'disk' && (
            <Field label="Disk">
              <Select value={form.mountpoint} onChange={(e) => set({ mountpoint: e.target.value })}>
                <option value="">Any disk</option>
                {places.map((place) => <option key={place} value={place}>{place}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Above (percent)"><Input type="number" required min={1} max={99} value={form.threshold} onChange={(e) => set({ threshold: e.target.value })} /></Field>
          {kind.timed && <Field label="For (minutes)"><Input type="number" required min={1} max={120} value={form.minutes} onChange={(e) => set({ minutes: e.target.value })} /></Field>}
        </div>
      )}

      {/* A channel that does not work cannot be chosen, but one chosen before can be switched off and on again. */}
      <fieldset className="space-y-3">
        <legend className="mb-2 text-xs text-gray-400">Send it to</legend>
        <Checkbox
          label="Mail" checked={form.byMail} disabled={!!noMail && !alarm?.byMail} onChange={(e) => set({ byMail: e.target.checked })}
          hint={noMail ? <>{noMail} {channels.mail !== 'no_server' && <SettingsLink />}</> : 'Only you get it.'}
        />
        <Checkbox
          label="Discord" checked={form.byDiscord} disabled={!!noDiscord && !alarm?.byDiscord} onChange={(e) => set({ byDiscord: e.target.checked })}
          hint={noDiscord ? <>{noDiscord} {channels.discord.names.length > 0 && <SettingsLink />}</> : `Goes to ${channels.discord.names.join(', ')}, a shared channel.`}
        />
        {form.byDiscord && !noDiscord && (
          <Callout tone="warning" role="note">
            Everyone with access to that Discord server can read these alarms, including the name of your VM and what happened to it. Use mail to keep them to yourself.
          </Callout>
        )}
      </fieldset>
      <ErrorCallout error={error} />
    </Modal>
  );
}
