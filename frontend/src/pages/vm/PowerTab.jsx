import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { describeReboot } from '../../utils/reboots.js';
import { WATCHING } from '../../utils/powerAction.js';
import { describeDays, sleepLabel } from '../../utils/schedule.js';
import RebootModal from './RebootModal.jsx';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';

function Autostart({ base, enabled, hasLease, onChanged }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const change = async (next) => {
    setSaving(true);
    setError('');
    try {
      await api.put(`${base}/autostart`, { enabled: next });
      await onChanged();
    } catch (err) { setError(err.response?.data?.error || 'Could not change this'); }
    finally { setSaving(false); }
  };
  return (
    <Row title="Start with the host" about={<>
      Start this VM by itself when the host has been shut down or restarted, for example after a power cut.
      {hasLease && ' Turned off when the lease expires.'}
      {error && <span role="alert" className="mt-1 block text-red-300">{error}</span>}
    </>}>
      <label className="flex items-center gap-2 text-xs text-gray-200">
        <input type="checkbox" role="switch" aria-label="Start with the host" checked={!!enabled} disabled={saving || enabled === null} onChange={(e) => change(e.target.checked)} className="h-4 w-4 accent-orange-600" />
        {enabled === null ? 'Loading…' : enabled ? 'On' : 'Off'}
      </label>
    </Row>
  );
}

function Reboots({ vm, node, vmid }) {
  const url = `/vms/${node}/${vmid}/reboots`;
  const [state, setState] = useState({ reboots: null, canEdit: false });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(url)
    .then((r) => { setState({ reboots: r.data?.reboots || [], canEdit: !!r.data?.canEdit }); setError(''); })
    .catch((err) => { setState((current) => ({ ...current, reboots: current.reboots || [] })); setError(err.response?.data?.error || 'Could not load the scheduled reboots'); }), [url]);
  // Keeps the result and the next time up to date while the tab is open.
  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);
  const remove = async (id) => {
    try { await api.delete(`${url}/${id}`); await load(); }
    catch (err) { setError(err.response?.data?.error || 'Could not remove it'); }
  };

  return (
    <Section
      title="Scheduled reboots"
      about="The host reboots the VM at the time you choose, so nothing has to be set up inside it."
      actions={state.canEdit && <Button onClick={() => setAdding(true)}>Schedule a reboot</Button>}
    >
      {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{error}</p>}
      <Rows>
        {state.reboots === null ? <Row title="Loading…" /> : state.reboots.length === 0 ? <Row about="None planned." /> : state.reboots.map((reboot) => {
          const { title, details, failed } = describeReboot(reboot);
          return (
            <Row key={reboot.id} title={title} about={details.map((text) => <span key={text} className={`block ${failed && /^(Last|Failed|Skipped)/.test(text) ? 'text-yellow-300' : ''}`}>{text}</span>)}>
              {state.canEdit && <Button onClick={() => remove(reboot.id)} aria-label={`Remove: ${title}`}>Remove</Button>}
            </Row>
          );
        })}
      </Rows>
      {adding && <RebootModal vm={vm} node={node} vmid={vmid} onClose={() => setAdding(false)} onSaved={load} />}
    </Section>
  );
}

export default function PowerTab({ vm, node, vmid, autostart, onAutostartChanged, running, doing, onAction, schedule, onEditSchedule }) {
  const label = (action, text) => (doing === action ? WATCHING[action] : text);
  return (
    <div className="space-y-8">
      <Section title="Power" about="These go through the host, so they work even when you cannot sign in to the VM.">
        <Rows>
          {running ? <>
            <Row title="Reboot" about="Asks the operating system to shut down, then starts the VM again. Also applies hardware changes that are waiting.">
              <Button onClick={() => onAction('reboot')} disabled={!!doing}>{label('reboot', 'Reboot')}</Button>
            </Row>
            <Row title="Shut down" about="Asks the operating system to shut down cleanly.">
              <Button onClick={() => onAction('shutdown')} disabled={!!doing}>{label('shutdown', 'Shut down')}</Button>
            </Row>
            <Row title="Stop" about="Cuts the power at once. Unsaved data in the VM is lost.">
              <Button kind="danger" onClick={() => onAction('stop')} disabled={doing === 'stop'}>{label('stop', 'Stop')}</Button>
            </Row>
          </> : (
            <Row title="Start" about="The VM is off.">
              <Button kind="primary" onClick={() => onAction('start')} disabled={!!doing}>{WATCHING[doing] || 'Start'}</Button>
            </Row>
          )}
        </Rows>
      </Section>

      <Section title="Automatic">
        <Rows>
          <Autostart base={`/vms/${node}/${vmid}`} enabled={autostart} hasLease={!!vm.lease?.hasLease && !vm.lease.exempt} onChanged={onAutostartChanged} />
          <Row title="Off hours" about={schedule?.enabled
            ? `${sleepLabel(schedule).replace(/^s/, 'S')}, ${describeDays(schedule.days).toLowerCase()} (${schedule.timezone})${schedule.skipActive ? '. The next shutdown is skipped.' : ''}`
            : 'Shut the VM down and start it again at set times, for example overnight.'}
          >
            <Button onClick={onEditSchedule}>{schedule ? 'Change' : 'Set up'}</Button>
          </Row>
        </Rows>
      </Section>

      <Reboots vm={vm} node={node} vmid={vmid} />
    </div>
  );
}
