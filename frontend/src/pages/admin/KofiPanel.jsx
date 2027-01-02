import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api.js';
import Callout, { Empty, Loading } from '../../components/Callout.jsx';
import CopyLine from '../../components/CopyLine.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Fact, Panel, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { Segmented } from '../../components/Tabs.jsx';
import When from '../../components/When.jsx';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { day } from '../../utils/dates.js';
import { codeText } from '../../utils/energyErrors.js';
import { capital } from '../../utils/energyView.js';
import { money, toAmount, toOre } from '../../utils/payments.js';

const BASE = '/payments/admin/kofi';
const GROSS_MIN_ORE = 100;
const GROSS_MAX_ORE = 1000000;

// Why a payment waits for the owner.
const REASONS = {
  MEMBER_UNMATCHED: 'The email belongs to no member yet',
  EMAIL_MISSING: 'There is no email to match',
  CURRENCY_NOT_DKK: 'Paid in another currency',
  INVALID_CURRENCY: 'The currency is not right',
  UNSUPPORTED_TYPE: 'Commissions and shop orders are not recorded',
  UNKNOWN_TYPE: 'An event the portal does not know',
  INVALID_AMOUNT: 'The amount is missing or out of range',
  INVALID_TRANSACTION_ID: 'The transaction number is missing',
  INVALID_TIMESTAMP: 'The time is missing or not right',
  DUPLICATE_MANUAL_RECEIPT: 'Already recorded by hand',
  TRANSACTION_CONFLICT: 'The same payment with another amount or kind',
  PROCESSING_FAILED: 'It failed several times',
};
const REVIEW_FILTERS = [['needs_review', 'Waiting'], ['resolved', 'Done'], ['all', 'All']];
const RECEIPT_FILTERS = [['net_unresolved', 'Waiting for the fee'], ['posted', 'Counted'], ['reversed', 'Reversed'], ['voided', 'Void'], ['all', 'All']];
const RECEIPT_STATUS = { net_unresolved: ['warning', 'Waits for the fee'], posted: ['ok', 'Counted'], reversed: ['off', 'Reversed'], voided: ['off', 'Void'] };
const SOURCES = { admin_link: 'Linked from a payment', admin_entry: 'Added by you', member_entry: 'Added by the member, not checked', member_verified: 'Added by the member, checked' };
const EVENTS = { Donation: 'Donation', Subscription: 'Subscription' };

// A list answer as { items, nextOffset }, whatever came back.
const page = (data) => ({ items: Array.isArray(data?.items) ? data.items : [], nextOffset: data?.nextOffset ?? null });
const options = (list) => list.map(([value, label]) => ({ value, label }));

// '' = nothing chosen yet; 'none' = deliberately no member (sent as userId: null).
// `known` keeps an already linked member selectable when the user list did not load.
function MemberSelect({ users, none = false, known = null, ...props }) {
  return <Select required {...props}>
    <option value="" disabled>Choose…</option>
    {none && <option value="none">No member (it counts, but for nobody)</option>}
    {known && !users.some((user) => user.id === known.id) && <option value={known.id}>{known.username || `#${known.id}`}</option>}
    {users.map((user) => <option key={user.id} value={user.id}>{user.username}</option>)}
  </Select>;
}
const pickedUserId = (value) => (value === 'none' ? null : Number(value));

// The net that will count, shown before the administrator confirms. It stays
// blank until both amounts are valid, so a half-typed value never shows a figure.
function NetLine({ grossOre, feeOre }) {
  const known = grossOre != null && feeOre != null && feeOre <= grossOre;
  return <p className="text-[13px] text-gray-400">Counts as: {known ? <><span className="font-mono text-sm text-gray-100">{money(grossOre - feeOre)}</span>, {money(grossOre)} less {money(feeOre)}</> : '—'}</p>;
}
const FEE_HINT = 'What was taken from this payment, read from the payout. Write 0 if nothing was.';

const payment = (item) => <>{EVENTS[item.eventType] || item.eventType}{item.amount != null && <> of <span className="font-mono text-gray-100">{item.amount} {item.currency}</span></>}{item.fromName && <> from <span className="text-gray-100">{item.fromName}</span></>}</>;

// Link a payment in kroner to a member, or record one in another currency with the kroner that arrived.
function MatchDialog({ item, settle, users, onSave, ...dialog }) {
  const [form, setForm] = useState({ member: settle && item.matchedVerified ? String(item.matchedUserId) : '', remember: item.matchedUserId == null, gross: '', fee: '', note: '' });
  const text = (key) => ({ value: form[key], onChange: (event) => setForm((old) => ({ ...old, [key]: event.target.value })) });
  // An email can only be remembered for a chosen member, when the event has a usable one that is not verified yet.
  // Remembering it verifies an unverified member claim, so for claimed emails it is never on by default.
  const canRemember = !!form.member && form.member !== 'none' && !!item.email && item.reason !== 'EMAIL_MISSING' && !item.matchedVerified;
  const grossOre = toOre(form.gross);
  const feeOre = toOre(form.fee);
  const grossOk = grossOre != null && grossOre >= GROSS_MIN_ORE && grossOre <= GROSS_MAX_ORE;
  const feeOk = feeOre != null && (grossOre == null || feeOre <= grossOre);
  const save = () => {
    const who = { userId: pickedUserId(form.member), rememberEmail: canRemember && form.remember };
    const note = form.note.trim();
    onSave(settle ? { ...who, grossDkk: toAmount(form.gross), fee: toAmount(form.fee), ...(note ? { note } : {}) } : who);
  };
  return <FormDialog {...dialog} title={settle ? 'Record the payment in kroner' : 'Link the payment to a member'} submit={settle ? 'Record payment' : 'Link payment'} disabled={!form.member || (settle && (!grossOk || !feeOk))} onSubmit={save}>
    <p className="break-words text-[13px] text-gray-400">{payment(item)}. {settle ? 'Nothing is converted here: read both amounts from the payout.' : 'It counts once you enter its fee.'}</p>
    <Field label="Member"><MemberSelect none users={users} known={settle && item.matchedUserId != null ? { id: item.matchedUserId, username: item.matchedUsername } : null} {...text('member')} /></Field>
    {settle && <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Kroner before the fee" hint="The converted amount in your payout." error={form.gross && !grossOk ? 'Enter an amount between 1,00 and 10.000,00.' : undefined}><Input mono inputMode="decimal" autoComplete="off" placeholder="37,25" {...text('gross')} /></Field>
        <Field label="Fee in kroner" hint={FEE_HINT} error={form.fee && !feeOk ? 'The fee cannot be more than the amount before it.' : undefined}><Input mono inputMode="decimal" autoComplete="off" placeholder="1,95" {...text('fee')} /></Field>
      </div>
      <NetLine grossOre={grossOk ? grossOre : null} feeOre={feeOk ? feeOre : null} />
      <Field label="Note" optional hint="Only administrators see it."><Input maxLength={500} autoComplete="off" {...text('note')} /></Field>
    </>}
    {canRemember && <Checkbox label="Remember this email for this member" hint="Later payments from it are matched by themselves." checked={form.remember} onChange={(event) => setForm((old) => ({ ...old, remember: event.target.checked }))} />}
  </FormDialog>;
}

function ReasonDialog({ about, label, onSave, children, ...dialog }) {
  const [reason, setReason] = useState('');
  return <FormDialog {...dialog} kind="destroy" disabled={dialog.disabled || reason.trim().length < 3} onSubmit={() => onSave(reason.trim())}>
    <p className="break-words text-[13px] text-gray-400">{about}</p>
    <Field label={label} hint="Only administrators see it."><Input required minLength={3} maxLength={500} autoComplete="off" value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
    {children}
  </FormDialog>;
}

function FeeDialog({ item, about, onSave, ...dialog }) {
  const [fee, setFee] = useState('');
  const [note, setNote] = useState('');
  const feeOre = toOre(fee);
  const ok = feeOre != null && feeOre <= item.grossOre;
  return <FormDialog {...dialog} title="Enter the fee" submit="Count the payment" disabled={!ok} onSubmit={() => onSave({ fee: toAmount(fee), ...(note.trim() ? { note: note.trim() } : {}) })}>
    <p className="break-words text-[13px] text-gray-400">{about}{item.originalAmount && `, paid as ${item.originalAmount} ${item.originalCurrency}`}. A fee cannot be changed afterwards.</p>
    <Field label="Fee in kroner" hint={FEE_HINT} error={fee && !ok ? 'The fee cannot be more than the amount before it.' : undefined}><Input mono inputMode="decimal" autoComplete="off" placeholder="1,95" value={fee} onChange={(event) => setFee(event.target.value)} /></Field>
    <NetLine grossOre={item.grossOre} feeOre={ok ? feeOre : null} />
    <Field label="Note" optional hint="Only administrators see it."><Input maxLength={500} autoComplete="off" value={note} onChange={(event) => setNote(event.target.value)} /></Field>
  </FormDialog>;
}

// Reverse covers both: a counted receipt is reversed, one without a fee is voided.
function ReverseDialog({ item, about, onSave, ...dialog }) {
  const [credit, setCredit] = useState('');
  const counted = item.status === 'posted';
  const creditOre = toOre(credit);
  const ok = !credit || (creditOre != null && creditOre <= (item.feeOre ?? 0));
  return <ReasonDialog {...dialog} title={counted ? 'Reverse the payment' : 'Void the payment'} submit={counted ? 'Reverse payment' : 'Void payment'} label="Why" disabled={!ok}
    about={<>{about}. {counted ? 'An entry that takes back the full amount is added. This cannot be undone.' : 'Nothing is counted, and this payment cannot be recorded again.'}</>}
    onSave={(reason) => onSave({ reason, ...(counted && credit ? { feeCredit: toAmount(credit) } : {}) })}>
    {counted && <Field label="Fee you got back, in kroner" optional hint={`At most ${money(item.feeOre)}`} error={ok ? undefined : `Enter at most ${money(item.feeOre)}`}><Input mono inputMode="decimal" autoComplete="off" placeholder="0" value={credit} onChange={(event) => setCredit(event.target.value)} /></Field>}
  </ReasonDialog>;
}

function Setup({ status, act, busy }) {
  const confirm = useConfirm();
  const [pageUrl, setPageUrl] = useState(status.pageUrl || '');
  const [token, setToken] = useState('');
  const save = (event) => {
    event.preventDefault();
    const secret = token.trim();
    act('kofi-save', () => api.post(`${BASE}/config`, { pageUrl: pageUrl.trim(), ...(secret ? { verificationToken: secret } : {}) }), { done: 'Ko-fi settings saved.', then: ({ data }) => { setToken(''); setPageUrl(data?.pageUrl || pageUrl.trim()); } });
  };
  const toggle = async () => {
    const enabled = !status.enabled;
    if (!enabled && !await confirm({ title: 'Turn off Ko-fi?', message: 'Members do not see it any more. What Ko-fi reports while it is off is not stored here and does not come back later.', confirmLabel: 'Turn off Ko-fi', danger: true })) return;
    act('kofi-toggle', () => api.post(`${BASE}/enabled`, { enabled }), { done: enabled ? 'Ko-fi is on.' : 'Ko-fi is off.' });
  };
  const counts = status.counts || {};
  return <Section title="Settings" actions={<>
    <Status tone={status.enabled ? 'ok' : 'off'}>{status.enabled ? 'On' : status.configured ? 'Off' : 'Not set up'}</Status>
    <Button busy={busy === 'kofi-toggle'} disabled={!!busy || (!status.enabled && !status.configured)} onClick={toggle}>{status.enabled ? 'Turn off Ko-fi' : 'Turn on Ko-fi'}</Button>
  </>}>
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Panel title="Connection" about="At ko-fi.com/manage/webhooks, paste the address below and copy the verification token shown there.">
        <div className="space-y-4">
          {status.webhookUrl ? <div><p className="mb-1.5 text-xs text-gray-400">Webhook address</p><CopyLine text={status.webhookUrl} /></div> : <Callout tone="warning">{status.webhookUrlError ? codeText(status.webhookUrlError) : 'The webhook address is not available.'}</Callout>}
          <form onSubmit={save} aria-label="Ko-fi settings" className="space-y-4">
            <Field label="Your Ko-fi page"><Input required autoComplete="off" placeholder="https://ko-fi.com/yourpage" value={pageUrl} onChange={(event) => setPageUrl(event.target.value)} /></Field>
            <Field label="Verification token" hint={status.tokenStored ? 'Leave it empty to keep the saved one. It is never shown again.' : 'Stored encrypted and never shown again.'}><Input type="password" mono autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} /></Field>
            <Button type="submit" busy={busy === 'kofi-save'} disabled={!!busy}>Save Ko-fi settings</Button>
          </form>
        </div>
      </Panel>
      <Panel title="What came in"><dl>
        <Fact label="Last event">{status.lastEventAt ? <><When at={status.lastEventAt} />, {EVENTS[status.lastEventType] || status.lastEventType}</> : 'None yet'}</Fact>
        <Fact label="Last test"><When at={status.lastTestEventAt} /></Fact>
        <Fact label="Last problem">{status.lastErrorAt ? <><When at={status.lastErrorAt} />: {codeText(status.lastErrorCode)}</> : 'None'}</Fact>
        <Fact label="Token saved"><When at={status.tokenUpdatedAt} /></Fact>
        <Fact label="Not handled yet">{counts.pending ?? '—'}</Fact>
        <Fact label="To review">{counts.needsReview ?? '—'}</Fact>
        <Fact label="Waiting for the fee">{counts.awaitingFee ?? '—'}</Fact>
        <Fact label="Waiting for the amount in kroner">{counts.awaitingDkkAmount ?? '—'}</Fact>
      </dl></Panel>
    </div>
  </Section>;
}

const clamp = 'line-clamp-3 md:max-w-56';

// Ko-fi is live only, so nothing here follows the choice between the live and the
// test account of PayPal. Every action goes through the page's `act`, which asks
// for the password where the server wants it and runs the request again afterwards.
export default function KofiPanel({ status, users, act: change, busy, refreshKey }) {
  const confirm = useConfirm();
  const [review, setReview] = useState(null);
  const [receipts, setReceipts] = useState(null);
  const [members, setMembers] = useState(null);
  const [failed, setFailed] = useState({});
  const [reviewFilter, setReviewFilter] = useState('needs_review');
  const [receiptFilter, setReceiptFilter] = useState('net_unresolved');
  const [open, setOpen] = useState(null); // { kind, item }
  const [error, setError] = useState('');
  const [link, setLink] = useState(null); // the form for an email, while its dialog is open
  // Each part settles on its own, and only the newest request for a part may apply its answer.
  const tickets = useRef({});
  const fetchPart = useCallback(async (key, request, apply) => {
    const ticket = tickets.current[key] = (tickets.current[key] || 0) + 1;
    try {
      const { data } = await request();
      if (tickets.current[key] !== ticket) return;
      apply(data); setFailed((old) => ({ ...old, [key]: false }));
    } catch { if (tickets.current[key] === ticket) setFailed((old) => ({ ...old, [key]: true })); }
  }, []);
  const loadReview = useCallback(() => fetchPart('review', () => api.get(`${BASE}/review`, { params: { status: reviewFilter } }), (data) => setReview(page(data))), [fetchPart, reviewFilter]);
  const loadReceipts = useCallback(() => fetchPart('receipts', () => api.get(`${BASE}/receipts`, { params: { status: receiptFilter } }), (data) => setReceipts(page(data))), [fetchPart, receiptFilter]);
  const loadMembers = useCallback(() => fetchPart('members', () => api.get(`${BASE}/members`), (data) => setMembers(page(data).items)), [fetchPart]);
  // `refreshKey` changes after every action, so the lists are read again then.
  useEffect(() => { loadMembers(); }, [loadMembers, refreshKey]);
  useEffect(() => { loadReview(); }, [loadReview, refreshKey]);
  useEffect(() => { loadReceipts(); }, [loadReceipts, refreshKey]);
  const more = (key, filter, list, setList) => fetchPart(key, () => api.get(`${BASE}/${key}`, { params: { status: filter, offset: list.nextOffset } }),
    (data) => setList({ items: [...list.items, ...page(data).items.filter((item) => !list.items.some((old) => old.id === item.id))], nextOffset: page(data).nextOffset }));

  const start = (kind, item) => { setError(''); setOpen({ kind, item }); };
  const close = () => setOpen(null);
  // From a dialog: it closes when the request has worked, and shows what went wrong otherwise.
  const send = (path, done) => (body) => { setError(''); change('kofi', () => api.post(`${BASE}/${path}`, body), { done, then: close, failed: setError }); };
  const event = (action) => `review/${encodeURIComponent(open.item.id)}/${action}`;
  const unlink = async (item) => {
    if (!await confirm({ title: `Unlink ${item.emailHint}?`, message: `Later Ko-fi payments from it are not matched to ${item.username} any more and wait for you.`, confirmLabel: 'Unlink', danger: true })) return;
    change('kofi-unlink', () => api.delete(`${BASE}/members/${item.id}`), { done: 'Email unlinked.' });
  };
  const addLink = () => { setError(''); change('kofi', () => api.post(`${BASE}/members`, { userId: Number(link.member), email: link.email.trim() }), { done: 'Email linked.', then: () => setLink(null), failed: setError }); };
  const member = (item) => item.username || (item.userId != null ? `#${item.userId}` : 'No member');
  const receiptText = (item) => <><span className="font-mono text-gray-100">{money(item.grossOre)}</span> from {member(item)}, {day(item.effectiveAt)}</>;
  const list = (key, data, setData, filter, table) => (!data ? (failed[key] ? <Empty title="Not available right now" /> : <Loading label="Loading…" />) : <>
    {table}
    {data.nextOffset != null && <Button size="small" onClick={() => more(key, filter, data, setData)}>Load more</Button>}
  </>);
  const dialog = { busy: busy === 'kofi', error, onClose: close };
  // First things first: the settings stand on top until Ko-fi is set up, and below the payments afterwards.
  const ready = status?.configured === true;
  const setup = status && <Setup status={status} act={change} busy={busy} />;

  return <>
    {(Object.values(failed).some(Boolean) || status === null) && <ErrorCallout error="Some of the Ko-fi details could not be loaded. Reload the page to try again." />}
    {status === undefined ? <Loading label="Loading the Ko-fi settings…" rows={4} /> : !ready && setup}
    <Section title="Payments to look at" about="The portal could not match these by itself, and the net stays open until they are handled."
      actions={<Segmented label="Events shown" value={reviewFilter} onChange={(value) => { setReview(null); setReviewFilter(value); }} options={options(REVIEW_FILTERS)} />}>
      {list('review', review, setReview, reviewFilter, <Table label="Ko-fi payments to look at" rows={review?.items || []} empty={<Empty title={reviewFilter === 'needs_review' ? 'Nothing to look at' : 'Nothing here'} />} columns={[
        { key: 'payment', title: 'Payment', render: (item) => <><span className="whitespace-nowrap font-mono">{item.amount != null ? `${item.amount} ${item.currency ?? ''}` : '—'}</span>
          <span className="block text-xs font-normal text-gray-400">{[EVENTS[item.eventType] || item.eventType, item.tierName, item.isSubscriptionPayment && (item.isFirstSubscriptionPayment ? 'first payment' : 'recurring')].filter(Boolean).join(', ')}</span></> },
        { key: 'payer', title: 'From', render: (item) => (item.payloadRetained === false ? 'Details removed' : <>
          <span className="block text-gray-100">{item.fromName || '—'}</span>
          <span className="block text-xs">{item.email || 'No email'}</span>
          {item.matchedUsername && (item.matchedVerified ? <span className="block text-xs text-green-400">Linked to {item.matchedUsername}</span> : <span className="block text-xs text-yellow-400">Claimed by {item.matchedUsername}, not checked</span>)}</>) },
        { key: 'message', title: 'Message', render: (item) => item.message && <span className={clamp} title={item.message}>{item.message}</span> },
        { key: 'reason', title: 'Why it waits', render: (item) => REASONS[item.reason] || codeText(item.reason || 'REVIEW') },
        { key: 'received', title: 'Received', className: 'whitespace-nowrap', render: (item) => <When at={item.receivedAt} /> },
        ...(reviewFilter === 'needs_review' ? [] : [{ key: 'result', title: 'Result', render: (item) => (item.status === 'needs_review' ? 'Waits for you' : <>{capital(String(item.resolution || item.status).replaceAll('_', ' '))}{item.resolvedAt && <>, <When at={item.resolvedAt} /></>}</>) }]),
      ]} actions={(item) => item.status === 'needs_review' && <>
        {item.settleable && <Button size="small" disabled={!!busy} onClick={() => start('settle', item)}>Record in kroner</Button>}
        {item.linkable && !item.settleable && <Button size="small" disabled={!!busy} onClick={() => start('link', item)}>Link</Button>}
        <Button size="small" busy={busy === `kofi-retry-${item.id}`} disabled={!!busy} onClick={() => change(`kofi-retry-${item.id}`, () => api.post(`${BASE}/review/${encodeURIComponent(item.id)}/retry`), { done: 'It is tried again.' })}>Try again</Button>
        <Button size="small" kind="danger" disabled={!!busy} onClick={() => start('dismiss', item)}>Dismiss</Button>
      </>} />)}
    </Section>

    <Section title="Payments" about="One counts once its actual fee is entered. A fee that is missing is never taken as zero."
      actions={<Select aria-label="Payments shown" className="w-auto" value={receiptFilter} onChange={(e) => { setReceipts(null); setReceiptFilter(e.target.value); }}>{RECEIPT_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>}>
      {list('receipts', receipts, setReceipts, receiptFilter, <Table label="Ko-fi payments" rows={receipts?.items || []} empty={<Empty title={receiptFilter === 'net_unresolved' ? 'No payment waits for its fee' : 'No payments here'} />} columns={[
        { key: 'member', title: 'Member', render: (item) => <>{member(item)}<span className="block text-xs font-normal text-gray-400">{item.kind === 'subscription' ? 'Subscription' : 'Donation'}</span></> },
        { key: 'date', title: 'Date', className: 'whitespace-nowrap', render: (item) => day(item.effectiveAt) },
        { key: 'gross', title: 'Before the fee', mono: true, align: 'right', render: (item) => <>{money(item.grossOre)}{item.originalAmount && <span className="block text-xs">{item.originalAmount} {item.originalCurrency}</span>}</> },
        { key: 'fee', title: 'Fee', mono: true, align: 'right', render: (item) => (item.feeOre == null ? '' : money(item.feeOre)) },
        { key: 'net', title: 'Counts as', mono: true, align: 'right', render: (item) => (item.netOre == null ? '' : money(item.netOre)) },
        { key: 'note', title: 'Note', render: (item) => item.note && <span className={clamp} title={item.note}>{item.note}</span> },
        { key: 'status', title: 'Status', className: 'whitespace-nowrap', render: (item) => { const [tone, word] = RECEIPT_STATUS[item.status] || ['off', item.status]; return <Status tone={tone}>{word}</Status>; } },
      ]} actions={(item) => <>
        {item.status === 'net_unresolved' && <><Button size="small" disabled={!!busy} onClick={() => start('fee', item)}>Enter fee</Button><Button size="small" kind="danger" disabled={!!busy} onClick={() => start('reverse', item)}>Void</Button></>}
        {item.status === 'posted' && <Button size="small" kind="danger" disabled={!!busy} onClick={() => start('reverse', item)}>Reverse</Button>}
      </>} />)}
    </Section>

    <Section title="Emails of members" about="A payment in kroner from one of these is recorded for the member by itself. Only the masked version is kept, never the address."
      actions={<Button disabled={!!busy} onClick={() => { setError(''); setLink({ member: '', email: '' }); }}>Link an email</Button>}>
      {list('members', members && { items: members, nextOffset: null }, () => {}, '', <Table label="Emails of members" rows={members || []} empty={<Empty title="No emails linked yet" />} columns={[
        { key: 'email', title: 'Email', render: (item) => <span className="font-mono">{item.emailHint}</span> },
        { key: 'username', title: 'Member' },
        { key: 'source', title: 'Where it comes from', render: (item) => SOURCES[item.source] || item.source },
        { key: 'verified', title: 'Checked', render: (item) => <When at={item.verifiedAt} never="Not yet" /> },
      ]} actions={(item) => <Button size="small" kind="danger" busy={busy === 'kofi-unlink'} disabled={!!busy} onClick={() => unlink(item)}>Unlink</Button>} />)}
    </Section>

    {ready && setup}

    {(open?.kind === 'link' || open?.kind === 'settle') && <MatchDialog {...dialog} item={open.item} settle={open.kind === 'settle'} users={users} onSave={send(event(open.kind), open.kind === 'settle' ? 'Recorded. It counts now.' : 'Linked. Enter its fee next.')} />}
    {open?.kind === 'dismiss' && <ReasonDialog {...dialog} title="Dismiss the payment" submit="Dismiss payment" label="Why is it no income of the lab?" about={<>{payment(open.item)}. Nothing is counted for it, and it waits no longer.</>} onSave={(note) => send(event('dismiss'), 'Dismissed.')({ note })} />}
    {open?.kind === 'fee' && <FeeDialog {...dialog} item={open.item} about={receiptText(open.item)} onSave={send(`receipts/${open.item.id}/fee`, 'The payment counts now.')} />}
    {open?.kind === 'reverse' && <ReverseDialog {...dialog} item={open.item} about={receiptText(open.item)} onSave={send(`receipts/${open.item.id}/reverse`, open.item.status === 'posted' ? 'Payment reversed.' : 'Payment is void.')} />}
    {link && <FormDialog {...dialog} title="Link an email" submit="Link email" disabled={!link.member || !link.email.trim()} onClose={() => setLink(null)} onSubmit={addLink}>
      <Field label="Member"><MemberSelect users={users} value={link.member} onChange={(e) => setLink((old) => ({ ...old, member: e.target.value }))} /></Field>
      <Field label="Email the member uses on Ko-fi"><Input type="email" required maxLength={254} autoComplete="off" value={link.email} onChange={(e) => setLink((old) => ({ ...old, email: e.target.value }))} /></Field>
    </FormDialog>}
  </>;
}
