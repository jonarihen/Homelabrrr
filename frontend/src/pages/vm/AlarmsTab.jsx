import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import { Button, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import { describeAlarm, discordProblem, mailProblem, noChannel } from '../../utils/alarms.js';
import AlarmModal from './AlarmModal.jsx';

const STATE = { firing: ['danger', 'Going off'], blind: ['warning', 'Not watched'], ok: ['ok', 'Quiet'] };

const SettingsButton = () => <Button size="small" to="/account/notifications">Open notification settings</Button>;

export default function AlarmsTab({ vm, node, vmid, agent }) {
  const url = `/vms/${node}/${vmid}/alarms`;
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null); // an alarm, or 'new'
  const [error, setError] = useState('');
  const toast = useToast();
  const fail = (err, fallback) => setError(err.response?.data?.error || fallback);

  const load = useCallback(() => api.get(url)
    .then((r) => setData({ alarms: [], canEdit: false, channels: { mail: 'no_server', discord: { names: [], optedOut: false } }, ...r.data }))
    .catch((err) => fail(err, 'Could not load the alarms')), [url]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const remove = async (id) => { try { await api.delete(`${url}/${id}`); setError(''); await load(); } catch (err) { fail(err, 'Could not remove the alarm'); } };
  const test = async (alarm) => {
    try { await api.post(`${url}/${alarm.id}/test`); setError(''); toast.success(`Test sent by ${describeAlarm(alarm).channels}.`); }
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
      actions={data?.canEdit && <Button kind={vm.status === 'running' ? 'primary' : 'plain'} onClick={() => setEditing('new')} disabled={!!nowhere} aria-describedby={nowhere ? 'no-alarm-channel' : undefined}>New alarm</Button>}
    >
      <ErrorCallout error={error} />
      {nowhere && (
        <Callout tone="warning" role="note" id="no-alarm-channel" title="Alarms cannot reach you yet, so you cannot add one" actions={nowhere.own && <SettingsButton />}>{nowhere.why}</Callout>
      )}
      {problems.length > 0 && <Callout tone="warning" role="note" title="Some alarms cannot reach you" actions={<SettingsButton />}>{problems.join(' ')}</Callout>}
      {!data ? !error && <Loading label="Loading the alarms…" rows={2} /> : (
        <Table
          label="Alarms" rows={data.alarms}
          columns={[
            { key: 'title', title: 'Alarm', render: (alarm) => describeAlarm(alarm).title },
            { key: 'state', title: 'State', render: (alarm) => { const { tone, status } = describeAlarm(alarm); return <><Status tone={STATE[tone][0]}>{STATE[tone][1]}</Status>{status && <span className="mt-0.5 block text-xs text-gray-400">{status}</span>}</>; } },
            { key: 'channels', title: 'Sent by', render: (alarm) => describeAlarm(alarm).channels },
          ]}
          actions={(alarm) => {
            const { title } = describeAlarm(alarm);
            return <>
              {data.canEdit && <Button size="small" onClick={() => test(alarm)} aria-label={`Send a test: ${title}`}>Test</Button>}
              {data.canEdit && <Button size="small" onClick={() => setEditing(alarm)} aria-label={`Change: ${title}`}>Change</Button>}
              <Button size="small" onClick={() => remove(alarm.id)} aria-label={`Remove: ${title}`}>Remove</Button>
            </>;
          }}
          empty={data.canEdit ? <Empty title="No alarms yet">A common first one is a disk above 85%.</Empty> : <Empty title="No alarms">Only the owner of a VM can set alarms on it.</Empty>}
        />
      )}
      {editing && <AlarmModal url={url} alarm={editing === 'new' ? null : editing} channels={data.channels} disks={disks} onClose={() => setEditing(null)} onSaved={load} />}
    </Section>
  );
}
