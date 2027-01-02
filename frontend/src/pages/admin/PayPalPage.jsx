import { useCallback, useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import api from '../../api.js';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Page from '../../components/Page.jsx';
import Tabs from '../../components/Tabs.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useIdentityCheck from '../../hooks/useIdentityCheck.jsx';
import { invalidateSupportStatus } from '../../hooks/useSupportStatus.js';
import { failureText } from '../../utils/energyErrors.js';
import KofiPanel from './KofiPanel.jsx';
import PayPalAccountPanel from './PayPalAccountPanel.jsx';
import SupportBudgetPanel from './SupportBudgetPanel.jsx';
import SupportMethodsPanel from './SupportMethodsPanel.jsx';
import SupportOverviewPanel from './SupportOverviewPanel.jsx';
import SupportTransfersPanel from './SupportTransfersPanel.jsx';

const BASE = '/admin/paypal';

// Everything about support payments for the owner. The counts beside the tabs are what waits for a decision.
export default function PayPalPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { run, busy, dialog } = useIdentityCheck();
  const { tab: requested = 'overview' } = useParams();
  const [data, setData] = useState({}); // configs, summary, bank, kofi, transfers, users; undefined while loading, null when it never came
  const [stale, setStale] = useState(false); // the last time, not everything could be read
  const [refreshKey, setRefreshKey] = useState(0);
  const load = useCallback(() => {
    // Every part settles on its own, so that one that fails never hides the others.
    const part = (key, url, pick = (answer) => answer, params) => api.get(url, { params }).then(
      // What is there stays when it cannot be read again, and so does what somebody typed below it.
      (response) => { setData((old) => ({ ...old, [key]: pick(response.data) })); return true; },
      () => { setData((old) => ({ ...old, [key]: old[key] ?? null })); return false; });
    return Promise.all([
      part('configs', '/payments/admin/config'),
      part('summary', '/payments/admin/summary'),
      part('bank', '/payments/status', (answer) => answer?.bankTransfer?.enabled !== false),
      part('kofi', '/payments/admin/kofi/config'),
      part('transfers', '/payments/admin/manual', (answer) => answer.items, { status: 'all' }),
      part('users', '/admin/users', (answer) => (Array.isArray(answer) ? [...answer].sort((a, b) => String(a.username).localeCompare(String(b.username))) : [])),
    ]).then((parts) => setStale(parts.includes(false)));
  }, []);
  useEffect(() => { load(); }, [load]);

  // One way for every change on this page: it may wait for the password, says how
  // it ended, and everything it can alter is read again. `then` runs as soon as it
  // has worked; a form passes `failed` to show what went wrong in its own dialog.
  const act = (key, request, { done = 'Saved.', then, failed = toast.error } = {}) => run(key, request, {
    done: async (response) => {
      toast.success(done); then?.(response);
      setRefreshKey((value) => value + 1); invalidateSupportStatus();
      await load();
    },
    failed: (err) => failed(failureText(err, 'That did not work.')),
  });

  const { configs, summary, bank, kofi, transfers, users } = data;
  const live = configs?.find((item) => item.environment === 'live');
  const loading = configs === undefined || bank === undefined || kofi === undefined;
  const memberName = (id) => (id == null ? 'Removed' : users?.find((user) => user.id === id)?.username || `#${id}`);
  // PayPal here always means the live account, because that is the only one members are ever offered.
  const toggleMethod = async (method, enabled) => {
    const done = enabled ? 'It is on. Members see it now.' : 'It is off. Members do not see it any more.';
    if (method === 'paypal') {
      if (enabled && !await confirm({ title: 'Turn on PayPal?', message: 'Members can then pay with real money.', confirmLabel: 'Turn on PayPal' })) return;
      act('method-paypal', () => api.post('/payments/admin/enabled', { environment: 'live', enabled, confirmLive: enabled, expectedVersion: live?.configVersion }), { done });
    } else if (method === 'kofi') {
      act('method-kofi', () => api.post('/payments/admin/kofi/enabled', { enabled }), { done });
    } else {
      if (!enabled && !await confirm({ title: 'Turn off bank transfers?', message: 'Members can no longer report a transfer. What they have reported stays, and you can still confirm it.', confirmLabel: 'Turn off bank transfers' })) return;
      act('method-bank', () => api.post('/payments/admin/bank-transfer/enabled', { enabled }), { done });
    }
  };
  const uncounted = summary ? (summary.unresolvedTransactions || 0) + (summary.reviewEvents || 0) : 0;
  const waiting = (count) => count || undefined;
  const tabs = [
    { key: 'overview', label: 'Overview' },
    { key: 'budget', label: 'Budget' },
    { key: 'paypal', label: 'PayPal' },
    { key: 'transfers', label: 'Bank transfers', count: waiting(transfers?.filter((item) => item.status === 'reported').length) },
    { key: 'ko-fi', label: 'Ko-fi', count: waiting((kofi?.counts?.needsReview || 0) + (kofi?.counts?.awaitingFee || 0)) },
  ];
  const tab = tabs.find((item) => item.key === requested)?.key;
  if (!tab) return <Navigate to={BASE} replace />;
  const shared = { act, busy, refreshKey };
  return <Page
    title="Support payments"
    about="What the lab costs, how much of it members have covered, and the ways they can contribute."
    tabs={<Tabs label="Support payments" items={tabs.map(({ key, label, count }) => ({ to: key === 'overview' ? BASE : `${BASE}/${key}`, label, count, end: key === 'overview' }))} />}
  >
    {(configs === null || summary === null || stale) && <ErrorCallout error="Some of the details could not be loaded. Reload the page to try again." />}
    {tab === 'overview' && <>
      <SupportOverviewPanel refreshKey={refreshKey} uncounted={uncounted} />
      <SupportMethodsPanel paypal={live} kofi={kofi} bank={bank ?? null} loading={loading} busy={busy} onToggle={toggleMethod} />
    </>}
    {tab === 'budget' && <SupportBudgetPanel {...shared} summary={summary} loading={summary === undefined} />}
    {tab === 'paypal' && <PayPalAccountPanel {...shared} configs={configs} memberName={memberName} />}
    {tab === 'transfers' && <SupportTransfersPanel {...shared} transfers={transfers} failed={transfers === null} memberName={memberName} />}
    {tab === 'ko-fi' && <KofiPanel {...shared} status={kofi} users={users || []} />}
    {dialog}
  </Page>;
}
