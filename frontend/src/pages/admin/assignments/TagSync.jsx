import { useCallback, useEffect, useState } from 'react';
import api from '../../../api.js';
import { Loading } from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import { Input, Switch } from '../../../components/Field.jsx';
import Meter from '../../../components/Meter.jsx';
import When from '../../../components/When.jsx';
import { Button, Row, Rows, Section } from '../../../components/sections.jsx';
import { useToast } from '../../../contexts/FeedbackContext.jsx';
import { displayNode } from '../../../utils/nodeRef.js';

const duration = (ms) => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
const counted = (run) => `${run.checked} checked, ${run.updated} changed${run.failed ? `, ${run.failed} failed` : ''}`;

/** The owner and networks of every VM as tags in Proxmox: the schedule, and the last run. */
export default function TagSync() {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); // a setting is being saved
  const [asked, setAsked] = useState(false); // a run that was started here is under way
  const [hours, setHours] = useState(null); // while it is being changed
  const [failuresShown, setFailuresShown] = useState(false);

  const load = useCallback(() => api.get('/admin/tag-sync/status').then(({ data }) => { setStatus(data); setError(''); })
    .catch((err) => setError(err.response?.data?.error || 'The state of the tags could not be loaded.')), []);
  useEffect(() => { load(); }, [load]);

  // Live while a run is under way, by hand or on schedule.
  const following = asked || !!status?.running;
  useEffect(() => {
    if (!following) return undefined;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [following, load]);

  const save = async (path, body, failed) => {
    setBusy(true);
    try { setStatus((await api.post(path, body)).data); return true; }
    catch (err) { toast.error(err.response?.data?.error || failed); return false; }
    finally { setBusy(false); }
  };
  const saveHours = async (event) => {
    event.preventDefault();
    if (await save('/admin/tag-sync/interval', { intervalHours: Number(hours) }, 'Could not change how often. Try again.')) setHours(null);
  };

  const run = async () => {
    setAsked(true);
    try {
      const { data } = await api.post('/admin/sync-vm-tags');
      toast[data.failed ? 'error' : 'success'](`Tags updated: ${counted(data)}.`);
    } catch (err) {
      toast.error(err.response?.status === 409 ? 'The tags are being updated already.' : err.response?.data?.error || 'Could not update the tags. Try again.');
    } finally { setAsked(false); load(); }
  };

  const last = status?.lastRun;
  const { progress } = status || {};
  return (
    <Section title="Tags in Proxmox" about="The portal writes the owner and the networks of each VM into its tags, so that you see them in Proxmox too.">
      <ErrorCallout error={error} />
      {!status && !error && <Loading label="Loading the tags…" rows={2} />}
      {status && (
        <Rows>
          <Row
            title="Update the tags automatically"
            about={status.paused ? <>Paused{status.pausedBy && ` by ${status.pausedBy}`}{status.pausedAt && <> <When at={status.pausedAt} /></>}.</> : 'Also corrects what somebody changed in Proxmox.'}
          >
            <Switch label={status.paused ? 'Paused' : 'On'} aria-label="Update the tags automatically" checked={!status.paused} disabled={busy} onChange={(event) => save(`/admin/tag-sync/${event.target.checked ? 'resume' : 'pause'}`, undefined, 'Could not change this. Try again.')} />
          </Row>
          <Row title="How often">
            <form onSubmit={saveHours} className="flex items-center gap-2 text-[13px] text-gray-400">
              every
              <span className="w-20"><Input mono type="number" min="1" step="1" required aria-label="Hours between two updates" value={hours ?? status.intervalHours ?? ''} onChange={(event) => setHours(event.target.value)} /></span>
              hours
              {hours !== null && hours !== String(status.intervalHours) && <Button type="submit" busy={busy}>Save</Button>}
            </form>
          </Row>
          <Row title="Last update" about={last ? <><When at={last.time} />, {last.trigger === 'scheduled' ? 'automatic' : 'by hand'}, in {duration(last.durationMs)}: {counted(last)}.</> : 'None yet.'}>
            {last?.failures?.length > 0 && <Button size="small" kind="quiet" aria-expanded={failuresShown} onClick={() => setFailuresShown(!failuresShown)}>{failuresShown ? 'Hide' : 'Show'} what failed</Button>}
            <Button size="small" busy={following} onClick={run}>{following ? 'Updating' : 'Update now'}</Button>
          </Row>
          {following && progress && (
            <div className="px-4 py-3">
              <Meter label={`${progress.updated} changed${progress.failed ? `, ${progress.failed} failed` : ''}`} percent={progress.total ? progress.checked / progress.total * 100 : 0} text={`${progress.checked} of ${progress.total} VMs`} warn={101} danger={101} />
            </div>
          )}
          {failuresShown && last?.failures?.map((failure, i) => (
            <Row key={`${failure.node}-${failure.vmid}-${i}`} title={failure.name || `VM ${failure.vmid}`} about={<span className="text-red-400">{failure.error}</span>}>
              <span className="font-mono text-xs text-gray-400">{displayNode(failure.node)} / {failure.vmid}</span>
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}
