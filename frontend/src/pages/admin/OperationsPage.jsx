import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import RecentReauthDialog from '../../components/account/RecentReauthDialog.jsx';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Page from '../../components/Page.jsx';
import { Button, Section } from '../../components/sections.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { operationNeedsReview, operationTitle } from '../../utils/operationRecovery.js';
import JobHistory from './operations/JobHistory.jsx';
import PortalData from './operations/PortalData.jsx';
import StuckJob, { FinishedModal, failedQuestion } from './operations/StuckJob.jsx';
import VmBackupsSection from './VmBackupsSection.jsx';

const keyOf = (operation) => `${operation.type}-${operation.id}`;
const pathOf = (operation) => `/admin/operations/${operation.type}/${operation.id}`;

/** Jobs that stopped halfway, and the upkeep of the portal itself. */
export default function OperationsPage() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(''); // what is being done
  const [finishing, setFinishing] = useState(null); // the job that somebody says is finished
  const [finishError, setFinishError] = useState('');
  const [reauth, setReauth] = useState(null); // what waits until the person has confirmed who they are
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState('');

  const load = useCallback(() => api.get('/admin/operations').then(({ data: result }) => { setData(result); setError(''); })
    .catch((err) => setError(err.response?.data?.error || 'This page could not be loaded. Try again with Refresh.')), []);
  useEffect(() => { load(); }, [load]);

  // `task`: { key, request, done(answer), failed(message) }
  const run = async (task) => {
    setBusy(task.key);
    try {
      const { data: answer } = await task.request();
      task.done?.(answer);
      load();
    } catch (err) {
      if (err.response?.data?.code === 'REAUTHENTICATION_REQUIRED') { setReauthError(''); setReauth(task); }
      else (task.failed || toast.error)(err.response?.data?.error || 'That did not work. Try again.');
    } finally { setBusy(''); }
  };
  const confirmReauth = async (credentials) => {
    setReauthBusy(true);
    try {
      await api.post('/auth/reauthenticate', credentials);
      const task = reauth;
      setReauth(null);
      await run(task);
      return true;
    } catch (err) { setReauthError(err.response?.data?.error || 'That did not work. Try again.'); return false; }
    finally { setReauthBusy(false); }
  };

  const ask = (operation) => run({
    key: `ask-${keyOf(operation)}`,
    request: () => api.post(`${pathOf(operation)}/reconcile`),
    done: ({ status, upstream }) => {
      if (status === 'error') toast.error(`The task in Proxmox failed${upstream?.exitstatus ? `: ${upstream.exitstatus}` : ''}. The job is closed.`);
      else if (upstream?.status === 'stopped') toast.success('The task in Proxmox ended well. Look at the VM there, then mark the job as finished.');
      else toast.info('Proxmox is still working on it. Ask again later.');
    },
  });
  const finish = (body) => {
    setFinishError('');
    return run({
      key: `finished-${keyOf(finishing)}`,
      request: () => api.post(`${pathOf(finishing)}/resolve`, body),
      done: () => { setFinishing(null); toast.success(`${operationTitle(finishing)}: finished.`); },
      failed: setFinishError,
    });
  };
  const fail = async (operation) => {
    if (!await confirm(failedQuestion(operation))) return;
    run({ key: `failed-${keyOf(operation)}`, request: () => api.post(`${pathOf(operation)}/resolve`, { status: 'error' }), done: () => toast.success(`${operationTitle(operation)}: closed as failed.`) });
  };
  const remove = async (operation) => {
    if (!await confirm({ title: 'Remove this job from the list?', message: `${operationTitle(operation)}.\n\nOnly the record in the portal goes. No task is stopped, and no VM, disk or setting is deleted in Proxmox.`, confirmLabel: 'Remove', danger: true })) return;
    run({ key: `remove-${keyOf(operation)}`, request: () => api.delete(pathOf(operation)) });
  };

  const isAdmin = !!user?.isAdmin;
  const stuck = data?.operations.filter(operationNeedsReview) || [];
  return (
    <Page title="Operations" about="Jobs that stopped halfway, and the upkeep of the portal." actions={<Button onClick={load}>Refresh</Button>}>
      <ErrorCallout error={error} />
      {!data && !error && <Loading label="Loading the jobs…" rows={4} />}
      {data && <>
        <Section title="Needs attention" about={stuck.length ? 'The portal does not know how these ended. Nothing happens to them until you decide.' : undefined}>
          {stuck.length === 0 && <Empty title="Nothing is stuck">A job that was interrupted, for example by a restart of the portal, waits here for a decision.</Empty>}
          {stuck.map((operation) => (
            <StuckJob
              key={keyOf(operation)} operation={operation} isAdmin={isAdmin} only={stuck.length === 1} busy={busy}
              onAsk={() => ask(operation)} onFinished={() => { setFinishError(''); setFinishing(operation); }} onFailed={() => fail(operation)}
            />
          ))}
        </Section>
        <PortalData
          data={data} isAdmin={isAdmin} busy={busy}
          onClean={() => run({
            key: 'clean', request: () => api.post('/admin/operations/database-maintenance'),
            done: ({ deleted }) => { const count = Object.values(deleted || {}).reduce((sum, each) => sum + each, 0); toast.success(count ? `Cleaned up: ${count} old ${count === 1 ? 'entry' : 'entries'} deleted.` : 'There was nothing old enough to delete.'); },
          })}
          onBackup={() => run({ key: 'backup', request: () => api.post('/admin/operations/backups'), done: () => toast.success('The backup is made, and restoring it worked.') })}
          onRotate={() => run({ key: 'rotate', request: () => api.post('/admin/operations/encryption/rotate'), done: () => toast.success('Every secret uses the current key now.') })}
        />
        <VmBackupsSection />
        <JobHistory operations={data.operations} busy={busy} onRemove={remove} />
      </>}

      {finishing && <FinishedModal operation={finishing} busy={busy.startsWith('finished-')} error={finishError} onClose={() => setFinishing(null)} onConfirm={finish} />}
      {/* After the other dialog, so that it opens on top of it. */}
      <RecentReauthDialog open={!!reauth} busy={reauthBusy} error={reauthError} onCancel={() => setReauth(null)} onConfirm={confirmReauth} />
    </Page>
  );
}
