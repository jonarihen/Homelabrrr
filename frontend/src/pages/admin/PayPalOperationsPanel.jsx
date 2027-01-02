import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input } from '../../components/Field.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Fact, Panel, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import When from '../../components/When.jsx';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { day } from '../../utils/dates.js';
import { downloadFile } from '../../utils/download.js';
import { codeText } from '../../utils/energyErrors.js';
import { isOver, money, subscriptionStatus } from '../../utils/payments.js';

const HEALTH = { ok: ['ok', 'In order'], partial: ['warning', 'Not complete'], running: ['busy', 'Running'], never_run: ['off', 'Never run'], error: ['danger', 'Failed'], failed: ['danger', 'Failed'] };

function DismissDialog({ item, onDismiss, ...dialog }) {
  const [note, setNote] = useState('');
  return <FormDialog {...dialog} title="Dismiss the event" submit="Dismiss event" kind="destroy" disabled={note.trim().length < 3} onSubmit={() => onDismiss(note)}>
    <p className="text-[13px] text-gray-400"><span className="break-all font-mono text-gray-100">{item.eventType}</span> is recorded as no income of the lab, and nothing is counted for it.</p>
    <Field label="Why is it no income of the lab?" hint="Only administrators see it."><Input required minLength={3} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
  </FormDialog>;
}

// How the record here compares with PayPal, what it could not make sense of, and the running subscriptions.
export default function PayPalOperationsPanel({ environment, configured, memberName, act, busy, refreshKey }) {
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [dismissing, setDismissing] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const get = (path) => api.get(`/payments/admin/${path}`, { params: { environment } }).then((response) => response.data);
    try {
      const [health, review, subscriptions] = await Promise.all([get('health'), get('review'), get('subscriptions')]);
      setData({ health, review: review.items, subscriptions: subscriptions.items }); setFailed(false);
    } catch { setFailed(true); }
  }, [environment]);
  useEffect(() => { load(); }, [load, refreshKey]);
  const cancel = async (item) => {
    if (!await confirm({ title: `Cancel the subscription of ${memberName(item.userId)}?`, message: `${money(item.amountOre)} a month is cancelled at PayPal. A payment that is already on its way may still come in.`, confirmLabel: 'Cancel subscription', cancelLabel: 'Keep it', danger: true })) return;
    act(`cancel-${item.id}`, () => api.post(`/payments/admin/subscriptions/${encodeURIComponent(item.id)}/cancel`, { environment }), { done: 'PayPal is asked to cancel it.' });
  };
  const dismiss = (note) => {
    setError('');
    act('dismiss', () => api.post(`/payments/admin/review/${encodeURIComponent(dismissing.id)}/dismiss`, { environment, note }), { done: 'Event dismissed.', then: () => setDismissing(null), failed: setError });
  };
  const { health } = data || {};
  const [tone, word] = HEALTH[health?.status] || ['off', String(health?.status || 'Unknown').replaceAll('_', ' ')];
  return <>
    <Section title="Comparison with PayPal" about="Covers only what this portal created at PayPal. It is not the balance of your PayPal account."
      actions={<>
        <Button busy={busy === 'export'} disabled={!!busy} onClick={() => act('export', () => downloadFile('/payments/admin/export.csv', { environment }, `paypal-ledger-${environment}.csv`), { done: 'Export downloaded.' })}>Export CSV</Button>
        <Button busy={busy === 'reconcile'} disabled={!!busy || !configured} onClick={() => act('reconcile', () => api.post('/payments/admin/reconcile', { environment }), { done: 'Compared with PayPal.' })}>Compare now</Button>
      </>}>
      {failed && <ErrorCallout error="The PayPal details could not be loaded. Reload the page to try again." />}
      {!data ? !failed && <Loading label="Loading the comparison…" /> : <Panel title="State" actions={<Status tone={tone}>{word}</Status>}>
        <dl className="grid gap-x-8 md:grid-cols-2 md:[&>*:nth-child(2)]:border-t-0">
          <Fact label="Last run"><When at={health.lastRunAt} /></Fact>
          <Fact label="Last complete run"><When at={health.lastSuccessAt} /></Fact>
          <Fact label="Events read until"><When at={health.eventCursorAt} /></Fact>
          <Fact label="Last problem">{health.errorCode ? codeText(health.errorCode) : 'None'}</Fact>
          <Fact label="Failed in the last run">{health.failedItems}</Fact>
          <Fact label="Incomplete runs in a row">{health.consecutiveFailures}</Fact>
          <Fact label="Payments without a known fee">{health.unresolvedTransactions}</Fact>
          <Fact label="Payments with an unknown result">{health.uncertainCaptures}</Fact>
          <Fact label="Events to review">{health.reviewEvents}</Fact>
          <Fact label="Events waiting">{health.pendingInboxEvents}</Fact>
          <Fact label="Subscriptions that fail to update">{health.failingSubscriptions}</Fact>
          <Fact label="Cancellations not confirmed">{health.cancellationsAwaitingConfirmation}</Fact>
        </dl>
      </Panel>}
    </Section>
    {data && <Section title="Events to review" about="The portal could not make sense of these, and the net stays open until they are handled.">
      <Table label="PayPal events to review" rows={data.review} empty={<Empty title="Nothing to review" />} columns={[
        { key: 'eventType', title: 'Event', mono: true },
        { key: 'reason', title: 'Why', render: (item) => codeText(item.errorCode || 'REVIEW') },
        { key: 'received', title: 'Received', className: 'whitespace-nowrap', render: (item) => <When at={item.receivedAt} /> },
        { key: 'attemptCount', title: 'Tries', align: 'right' },
      ]} actions={(item) => <>
        <Button size="small" busy={busy === `retry-${item.id}`} disabled={!!busy} onClick={() => act(`retry-${item.id}`, () => api.post(`/payments/admin/review/${encodeURIComponent(item.id)}/retry`, { environment }), { done: 'The event is tried again.' })}>Try again</Button>
        <Button size="small" kind="danger" disabled={!!busy} onClick={() => { setError(''); setDismissing(item); }}>Dismiss</Button>
      </>} />
    </Section>}
    {data && <Section title="Monthly subscriptions">
      <Table label="Monthly subscriptions" rows={data.subscriptions} empty={<Empty title="No subscriptions yet" />} columns={[
        { key: 'member', title: 'Member', render: (item) => memberName(item.userId) },
        { key: 'amount', title: 'A month', mono: true, align: 'right', render: (item) => money(item.amountOre) },
        { key: 'next', title: 'Next payment', className: 'whitespace-nowrap', render: (item) => (item.nextBillingAt && !isOver(item.status) ? day(item.nextBillingAt) : '') },
        { key: 'problem', title: 'Last problem', render: (item) => (item.reconcileErrorCode ? codeText(item.reconcileErrorCode) : '') },
        { key: 'status', title: 'Status', className: 'whitespace-nowrap', render: (item) => { const [color, text] = subscriptionStatus(item.status); return <Status tone={color}>{text}</Status>; } },
      ]} actions={(item) => !isOver(item.status) && <Button size="small" kind="danger" busy={busy === `cancel-${item.id}`} disabled={!!busy} onClick={() => cancel(item)}>Cancel at PayPal</Button>} />
    </Section>}
    {dismissing && <DismissDialog item={dismissing} busy={!!busy} error={error} onDismiss={dismiss} onClose={() => setDismissing(null)} />}
  </>;
}
