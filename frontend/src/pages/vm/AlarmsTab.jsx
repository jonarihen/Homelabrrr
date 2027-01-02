import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api.js';
import { Button, Panel, Row, Rows, Section } from '../../components/sections.jsx';
import { describeAlarm, discordProblem, mailProblem, noChannel } from '../../utils/alarms.js';
import AlarmModal from './AlarmModal.jsx';

const LED = { firing: 'aaris-led--error', blind: 'aaris-led--warning', ok: 'aaris-led--ok' };
const STATE = { firing: 'Going off', blind: 'Not watched', ok: 'Quiet' };

export default function AlarmsTab({ vm, node, vmid, agent }) {
  const url = `/vms/${node}/${vmid}/alarms`;
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null); // an alarm, or 'new'
  const [message, setMessage] = useState({ ok: '', error: '' });
  const fail = (err, fallback) => setMessage({ ok: '', error: err.response?.data?.error || fallback });

  const load = useCallback(() => api.get(url)
    .then((r) => setData({ alarms: [], canEdit: false, channels: { mail: 'no_server', discord: { names: [], optedOut: false } }, ...r.data }))
    .catch((err) => fail(err, 'Could not load the alarms')), [url]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const remove = async (id) => { try { await api.delete(`${url}/${id}`); setMessage({ ok: '', error: '' }); await load(); } catch (err) { fail(err, 'Could not remove the alarm'); } };
  const test = async (alarm) => {
    try { await api.post(`${url}/${alarm.id}/test`); setMessage({ ok: `Test sent by ${describeAlarm(alarm).channels}.`, error: '' }); }
    catch (err) { fail(err, 'Could not send the test'); }
  };

  // Said before the form is filled in, not when it is sent.
  const nowhere = data?.canEdit ? noChannel(data.channels) : null;
  const problems = data && !nowhere ? [
    data.alarms.some((alarm) => alarm.byMail) && mailProblem(data.channels.mail),
    data.alarms.some((alarm) => alarm.byDiscord) && discordProblem(data.channels.discord),
  ].filter(Boolean) : [];
  const disks = (agent?.guest?.filesystems || []).map((fs) => fs.mountpoint);

  return (
    <Section
      title="Alarms"
      about={`Get a message when something happens to ${vm.name || 'this VM'}. Alarms are yours alone and only for this VM.`}
      actions={data?.canEdit && <Button kind="primary" onClick={() => setEditing('new')} disabled={!!nowhere} aria-describedby={nowhere ? 'no-alarm-channel' : undefined}>New alarm</Button>}
    >
      {message.error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{message.error}</p>}
      <p role="status" className="text-xs text-green-400">{message.ok}</p>
      {nowhere && (
        <p role="note" id="no-alarm-channel" className="border border-yellow-600/40 bg-yellow-900/10 p-2.5 text-xs text-yellow-300">
          Alarms cannot reach you yet, so you cannot add one. {nowhere.why} {nowhere.own && <Link to="/account/notifications" className="underline">Open notification settings</Link>}
        </p>
      )}
      {problems.length > 0 && (
        <p role="note" className="border border-yellow-600/40 bg-yellow-900/10 p-2.5 text-xs text-yellow-300">
          Some alarms cannot reach you. {problems.join(' ')} <Link to="/account/notifications" className="underline">Notification settings</Link>
        </p>
      )}
      {!data ? !message.error && <div className="h-24 animate-pulse bg-gray-800/50" /> : data.alarms.length === 0 ? (
        <Panel><p className="text-sm text-gray-400">{data.canEdit ? 'No alarms yet. A common first one is a disk above 85%.' : 'Only the owner of a VM can set alarms on it.'}</p></Panel>
      ) : (
        <Rows>
          {data.alarms.map((alarm) => {
            const { title, status, channels, tone } = describeAlarm(alarm);
            return (
              <Row
                key={alarm.id}
                title={<span className="flex items-center gap-2"><span aria-hidden="true" className={`aaris-led ${LED[tone]}`} /><span className="sr-only">{STATE[tone]}: </span>{title}</span>}
                about={`${status} By ${channels}.`.trim()}
              >
                {data.canEdit && <Button onClick={() => test(alarm)} aria-label={`Send a test: ${title}`}>Test</Button>}
                {data.canEdit && <Button onClick={() => setEditing(alarm)} aria-label={`Change: ${title}`}>Change</Button>}
                <Button onClick={() => remove(alarm.id)} aria-label={`Remove: ${title}`}>Remove</Button>
              </Row>
            );
          })}
        </Rows>
      )}
      {editing && <AlarmModal url={url} alarm={editing === 'new' ? null : editing} channels={data.channels} disks={disks} onClose={() => setEditing(null)} onSaved={load} />}
    </Section>
  );
}
