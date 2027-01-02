import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../api.js';
import Callout, { Empty, Loading } from '../components/Callout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Field, { Input, Radio } from '../components/Field.jsx';
import Layout from '../components/Layout.jsx';
import Page from '../components/Page.jsx';
import { Button, Panel, Row, Rows, Section } from '../components/sections.jsx';
import Status, { Tag } from '../components/Status.jsx';
import SupportCoverage from '../components/SupportCoverage.jsx';
import Table from '../components/Table.jsx';
import { useConfirm } from '../contexts/FeedbackContext.jsx';
import { day } from '../utils/dates.js';
import { failureText } from '../utils/energyErrors.js';
import { isOver, money, postingKind, subscriptionStatus, toAmount, transferStatus } from '../utils/payments.js';
import { supportMethods } from '../utils/supportStatus.js';

const KOFI_STATUS = { awaiting_fee: ['warning', 'Waits until the owner knows the fee'], counted: ['ok', 'Counted'], reversed: ['off', 'Reversed'], voided: ['off', 'Void'] };
// The link leaves the portal, so only a Ko-fi page address is ever rendered.
const kofiPage = (kofi) => kofi?.enabled && /^https:\/\/(www\.)?ko-fi\.com\//.test(kofi.pageUrl || '') ? kofi.pageUrl : null;
const LATER = 'The payment is not verified yet. Look at your payments below later, or ask the owner.';

// The member's own Ko-fi email(s). Only a masked hint ever comes back from the
// server; the address itself is not stored. Rows the owner linked are listed
// but can only be removed by the owner. Saved rows stay removable while Ko-fi
// is switched off; only adding needs it on.
function KofiEmails({ emails, onChange, canAdd }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const run = async (key, request, done) => {
    setBusy(key); setError('');
    try { const { data } = await request(); onChange(data.items || []); done?.(); }
    catch (err) { setError(failureText(err, 'The change could not be saved. Try again.')); }
    finally { setBusy(''); }
  };
  const add = (event) => { event.preventDefault(); run('add', () => api.post('/payments/kofi-emails', { email: email.trim() }), () => setEmail('')); };
  return <>
    {emails.length > 0 && <Rows>{emails.map((item) => <Row key={item.id} title={<span className="break-all font-mono text-[13px]">{item.emailHint}</span>} about={item.verified === false ? 'The owner confirms it with your first payment from it.' : 'Payments from it are yours.'}>
      {item.removable ? <Button size="small" busy={busy === `remove:${item.id}`} disabled={!!busy} aria-label={`Remove ${item.emailHint}`} onClick={() => run(`remove:${item.id}`, () => api.delete(`/payments/kofi-emails/${item.id}`))}>Remove</Button>
        : <span className="text-xs text-gray-400">Linked by the owner</span>}
    </Row>)}</Rows>}
    {canAdd && <Panel title="Your Ko-fi email" about="So that your payments are found. Only a masked version stays visible; the owner sees that you added it.">
      <form onSubmit={add} className="flex flex-wrap items-end gap-4">
        <Field label="Email you use on Ko-fi" className="min-w-56 max-w-md flex-1"><Input type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
        <Button type="submit" busy={busy === 'add'} disabled={!!busy || !email.trim()}>Save email</Button>
      </form>
    </Panel>}
    <ErrorCallout error={error} />
  </>;
}

export default function SupportPage() {
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState(null);
  const [history, setHistory] = useState({ items: [], postings: [], subscriptions: [] });
  const [amount, setAmount] = useState('50');
  const [busy, setBusy] = useState('');
  const [notice, setNoticeState] = useState({ text: '', tone: 'info' });
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const setNotice = (text, tone = 'info') => setNoticeState({ text, tone });
  const [error, setError] = useState('');
  const [monthlyAmount, setMonthlyAmount] = useState(null);
  const [transfer, setTransfer] = useState({ amount: '', reference: '', receivedOn: '' });
  const refresh = useCallback(async () => {
    const [{ data: nextStatus }, { data: nextHistory }] = await Promise.all([api.get('/payments/status'), api.get('/payments/mine')]);
    setStatus(nextStatus); setHistory(nextHistory); setLoadFailed(false);
  }, []);
  useEffect(() => { refresh().catch(() => { setLoadFailed(true); setError('Your payments could not be loaded. Reload the page to try again.'); }).finally(() => setLoaded(true)); }, [refresh]);
  useEffect(() => {
    const returned = searchParams.get('paypal');
    if (!returned) return;
    const pending = sessionStorage.getItem('paypalPendingIntent');
    sessionStorage.removeItem('paypalPendingIntent');
    setSearchParams({}, { replace: true });
    if (returned === 'cancelled') { setNotice('You cancelled at PayPal. Nothing was paid.', 'warning'); return; }
    if (returned !== 'one-off' || !pending) {
      setNotice('You are back from PayPal. Your payments below are updated once PayPal has confirmed it.');
      return;
    }
    setBusy('capture');
    api.post(`/payments/one-off/${encodeURIComponent(pending)}/capture`).then(({ data }) => {
      if (data.status === 'verified') setNotice('Your contribution is verified. Thank you.', 'ok'); else setNotice(LATER, 'warning');
      refresh().catch(() => {});
    }).catch(() => setNotice(LATER, 'warning'))
      .finally(() => setBusy(''));
  }, [searchParams, setSearchParams, refresh]);
  const options = status?.monthlyOptions || [];
  const monthlyChoice = options.includes(monthlyAmount) ? monthlyAmount : options[0] ?? null;
  const begin = async (kind) => {
    setBusy(kind); setError(''); setNotice('');
    try {
      const { data } = await api.post(kind === 'monthly' ? '/payments/monthly' : '/payments/one-off',
        kind === 'monthly' ? { environment: 'live', amount: monthlyChoice != null ? (monthlyChoice / 100).toFixed(2) : undefined } : { amount: toAmount(amount), environment: 'live' });
      sessionStorage.setItem('paypalPendingIntent', data.intentId);
      window.location.assign(data.approvalUrl);
    } catch (err) { setError(failureText(err, 'PayPal could not be opened.')); setBusy(''); }
  };
  const reportTransfer = async (event) => {
    event.preventDefault();
    setBusy('manual'); setError(''); setNotice('');
    try {
      await api.post('/payments/manual-reports', { ...transfer, amount: toAmount(transfer.amount) ?? transfer.amount });
      setTransfer({ amount: '', reference: '', receivedOn: '' });
      setNotice('Transfer reported. It counts once the owner has found it on the bank statement.', 'ok'); await refresh();
    } catch (err) {
      setError(failureText(err, 'The transfer could not be reported.'));
      if (err.response?.data?.error === 'BANK_TRANSFER_DISABLED') refresh().catch(() => {});
    } finally { setBusy(''); }
  };
  const change = async (subscription, target) => {
    if (!await confirm({ title: `Change to ${money(target)} a month?`, message: 'Your current subscription is cancelled at PayPal first. You then approve the new amount at PayPal. If you do not approve it, no monthly contribution goes on.', confirmLabel: 'Change the amount' })) return;
    setBusy(`change:${subscription.id}:${target}`); setError(''); setNotice('');
    try {
      const { data } = await api.post(`/payments/monthly/${encodeURIComponent(subscription.id)}/change`, { environment: 'live', amount: (target / 100).toFixed(2) });
      if (data.status === 'cancellation_unknown') { setNotice('PayPal has not confirmed the cancellation of the current subscription, so no new one was started. Try again later.', 'warning'); await refresh(); setBusy(''); return; }
      sessionStorage.setItem('paypalPendingIntent', data.intentId);
      window.location.assign(data.approvalUrl);
    } catch (err) { setError(failureText(err, 'The monthly amount could not be changed.')); setBusy(''); }
  };
  const cancel = async (subscription) => {
    if (!await confirm({ title: 'Cancel your monthly contribution?', message: `PayPal may still take a payment of ${money(subscription.amountOre)} that is already due. After that, nothing more is paid.`, confirmLabel: 'Cancel contribution', cancelLabel: 'Keep it', danger: true })) return;
    setBusy(`cancel:${subscription.id}`); setError('');
    try { await api.post(`/payments/monthly/${encodeURIComponent(subscription.id)}/cancel`); await refresh(); setNotice('Cancelled. PayPal is asked to confirm it.', 'ok'); }
    catch (err) { setError(failureText(err, 'The subscription could not be cancelled.')); }
    finally { setBusy(''); }
  };
  const loading = !loaded;
  const kofiUrl = kofiPage(status?.kofi);
  const kofiReceipts = history.kofiReceipts || [];
  const kofiEmails = history.kofiEmails || [];
  const manualReports = history.manualReports || [];
  // No method is offered until the status answer is known: showing PayPal or
  // the transfer form first and removing it a moment later looks like a glitch.
  // A placeholder holds the space while loading.
  const methods = supportMethods(status);
  const amountValid = toAmount(amount) !== null;
  const primary = methods.paypal ? 'paypal' : kofiUrl ? 'kofi' : 'bank';
  const kind = (method) => (method === primary ? 'primary' : 'plain');
  const unavailable = <Empty title="Not available right now" />;
  const payments = [
    ...kofiReceipts.map((item, index) => ({ key: `kofi-${index}`, what: `Ko-fi ${item.kind === 'subscription' ? 'subscription' : 'donation'}`, at: item.receivedAt, amount: item.amountOre, status: KOFI_STATUS[item.status] || ['off', item.status] })),
    ...manualReports.map((item) => ({ key: `bank-${item.id}`, what: 'Bank transfer', reference: item.reference, at: item.receivedAt, amount: item.amountOre, status: transferStatus(item.status) })),
  ];
  return <Layout><Page title="Support the lab" about="Support is entirely voluntary. It never changes your permissions, limits or priority.">
    <ErrorCallout error={error} />
    {busy === 'capture' && <Callout role="status">Checking your payment with PayPal…</Callout>}
    {notice.text && busy !== 'capture' && <Callout role="status" tone={notice.tone}>{notice.text}</Callout>}
    {loaded && status && !methods.paypal && !kofiUrl && !methods.bankTransfer && <Callout>There is no way to contribute right now. What you gave before stays listed below.</Callout>}

    <Section title="What the lab costs" about="Electricity over the last 24 months, and how much of it members have covered. Totals only; nobody is named." actions={<Button to="/energy/months">Month by month</Button>}>
      <SupportCoverage />
    </Section>

    {loading && <Loading label="Loading the ways to contribute…" />}
    {methods.paypal && <Section title="PayPal">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="One-off contribution" about="PayPal shows the payment once more before you approve it.">
          <form className="flex flex-wrap items-end gap-4" onSubmit={(event) => { event.preventDefault(); begin('one-off'); }}>
            <Field label="Amount in kroner" className="w-40" error={amount && !amountValid ? 'Write it like 50 or 50,50.' : undefined}><Input mono inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
            <Button type="submit" kind={kind('paypal')} busy={busy === 'one-off'} disabled={!status?.checkoutEnabled || !!busy || !amountValid}>Continue to PayPal</Button>
          </form>
        </Panel>
        <Panel title="Monthly contribution" about="The first payment is when you approve it at PayPal. A missed payment is never collected later, and you can cancel here at any time.">
          {options.length === 0 ? <p className="text-[13px] text-gray-400">Not available right now.</p> : <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); begin('monthly'); }}>
            <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
              <legend className="sr-only">Amount a month</legend>
              {options.map((ore) => <Radio key={ore} name="monthly-amount" label={`${money(ore)} a month`} checked={monthlyChoice === ore} onChange={() => setMonthlyAmount(ore)} />)}
            </fieldset>
            <Button type="submit" busy={busy === 'monthly'} disabled={!status?.monthlyAvailable || !!busy}>Start at PayPal</Button>
          </form>}
        </Panel>
      </div>
    </Section>}

    {(kofiUrl || kofiEmails.length > 0) && <Section title="Ko-fi" about={kofiUrl ? 'You pay on the page of Ko-fi, not here.' : 'Ko-fi is switched off right now. You can still remove the emails you saved.'}
      actions={kofiUrl && <Button kind={kind('kofi')} href={kofiUrl} target="_blank" rel="noopener noreferrer">Open the Ko-fi page</Button>}>
      {kofiUrl && <Panel><ul className="list-disc space-y-1.5 pl-5 text-[13px] text-gray-400">
        <li>Use the same email address on Ko-fi every time, and save it below. That is how a payment is found to be yours.</li>
        <li>The owner matches your first payment by hand, so it can take a while before it shows here.</li>
        <li>A payment counts once the owner knows the actual fee. Another currency counts with the kroner that really arrived.</li>
        <li>Do not also report it as a bank transfer.</li>
      </ul></Panel>}
      <KofiEmails emails={kofiEmails} canAdd={!!kofiUrl} onChange={(items) => setHistory((old) => ({ ...old, kofiEmails: items }))} />
    </Section>}

    {methods.bankTransfer && !loading && <Section title="Bank transfer" about="Paid by bank transfer? Report it here, so that the owner can find it on the bank statement. It counts once it is confirmed.">
      <Panel>
        <form onSubmit={reportTransfer} className="flex flex-wrap items-end gap-4">
          <Field label="Transferred amount in kroner" className="w-48"><Input mono inputMode="decimal" value={transfer.amount} onChange={(event) => setTransfer((old) => ({ ...old, amount: event.target.value }))} /></Field>
          <Field label="Bank reference" className="min-w-48 flex-1"><Input value={transfer.reference} onChange={(event) => setTransfer((old) => ({ ...old, reference: event.target.value }))} /></Field>
          <Field label="Date sent" className="w-44"><Input type="date" value={transfer.receivedOn} onChange={(event) => setTransfer((old) => ({ ...old, receivedOn: event.target.value }))} /></Field>
          <Button type="submit" kind={kind('bank')} busy={busy === 'manual'} disabled={!!busy || !transfer.amount || !transfer.reference || !transfer.receivedOn}>Report transfer</Button>
        </form>
      </Panel>
    </Section>}

    <Section title="Your monthly contribution">
      {loading ? <Loading label="Loading your subscriptions…" rows={1} /> : loadFailed ? unavailable : history.subscriptions.length === 0 ? <Empty title="You have none" />
        : <Rows>{history.subscriptions.map((item) => {
          const [tone, word] = subscriptionStatus(item.status);
          return <Row key={item.id} title={<>{money(item.amountOre)} a month{item.environment === 'sandbox' && <Tag className="ml-2">Test</Tag>}</>} about={item.nextBillingAt && !isOver(item.status) ? `Next payment ${day(item.nextBillingAt)}` : ''}>
            <Status tone={tone}>{word}</Status>
            {!isOver(item.status) && <>
              {item.environment === 'live' && options.filter((ore) => ore !== item.amountOre).map((ore) => <Button key={ore} size="small" busy={busy === `change:${item.id}:${ore}`} disabled={!!busy} onClick={() => change(item, ore)}>Change to {money(ore)}</Button>)}
              <Button size="small" kind="danger" busy={busy === `cancel:${item.id}`} disabled={!!busy} onClick={() => cancel(item)}>Cancel subscription</Button>
            </>}
          </Row>;
        })}</Rows>}
    </Section>

    {payments.length > 0 && <Section title="Reported and Ko-fi payments" about="What you reported, and what came in through Ko-fi. Not all of it counts yet.">
      <Table label="Reported and Ko-fi payments" rows={payments} rowKey="key" columns={[
        { key: 'what', title: 'Payment' },
        { key: 'reference', title: 'Reference', mono: true },
        { key: 'at', title: 'Date', className: 'whitespace-nowrap', render: (item) => day(item.at) },
        { key: 'amount', title: 'Amount', mono: true, align: 'right', render: (item) => money(item.amount) },
        { key: 'status', title: 'Status', render: (item) => <Status tone={item.status[0]}>{item.status[1]}</Status> },
      ]} />
    </Section>}

    <Section title="Your counted payments" about="Only these count toward the cost of the lab. Fees and refunds are taken off. Nobody but you and the owner sees them.">
      {loading ? <Loading label="Loading your payments…" /> : loadFailed ? unavailable : <Table label="Your counted payments" rows={history.postings.map((item, index) => ({ ...item, key: index }))} rowKey="key" empty={<Empty title="No payments counted yet" />} columns={[
        { key: 'kind', title: 'Payment', render: (item) => <>{postingKind(item.postingKind)}{item.environment === 'sandbox' && <Tag className="ml-2">Test</Tag>}</> },
        { key: 'at', title: 'Date', className: 'whitespace-nowrap', render: (item) => day(item.effectiveAt) },
        { key: 'amount', title: 'Amount', mono: true, align: 'right', render: (item) => money(item.amountOre) },
      ]} />}
    </Section>
  </Page></Layout>;
}
