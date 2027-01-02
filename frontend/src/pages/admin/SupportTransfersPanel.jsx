import { useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input } from '../../components/Field.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { day } from '../../utils/dates.js';
import { money, transferStatus } from '../../utils/payments.js';

// What to do with a reported transfer: the words of the dialog, and the field the API wants.
const DECISIONS = {
  confirm: { title: 'Confirm the transfer', submit: 'Confirm transfer', kind: 'primary', label: 'Where you found it', hint: 'Such as the line on the bank statement.', field: 'evidence', done: 'Confirmed. It counts now.' },
  reject: { title: 'Reject the report', submit: 'Reject report', kind: 'destroy', label: 'Why', hint: 'Kept with the report.', field: 'reason', done: 'Rejected.' },
  reverse: { title: 'Reverse the transfer', submit: 'Reverse transfer', kind: 'destroy', label: 'Why', hint: 'The entry stays, and one that takes it back is added.', field: 'reason', done: 'Reversed.' },
};

function DecisionDialog({ decision, item, onDecide, ...dialog }) {
  const [text, setText] = useState('');
  const [separate, setSeparate] = useState(false);
  const { title, submit, kind, label, hint } = DECISIONS[decision];
  return <FormDialog {...dialog} title={title} submit={submit} kind={kind} disabled={text.trim().length < 3} onSubmit={() => onDecide(text, separate)}>
    <p className="text-[13px] text-gray-400">{money(item.amountOre)} with the reference <span className="font-mono text-gray-100">{item.reference}</span>, sent {day(item.receivedAt)}.</p>
    <Field label={label} hint={hint}><Input required minLength={3} value={text} onChange={(event) => setText(event.target.value)} /></Field>
    {decision === 'confirm' && <Checkbox label="I checked that this is not the same money as an imported PayPal payment" hint="Without it, a transfer that looks like a PayPal payment is refused." checked={separate} onChange={(event) => setSeparate(event.target.checked)} />}
  </FormDialog>;
}

// Bank transfers that members reported. They count only once the owner has found them on the statement.
export default function SupportTransfersPanel({ transfers, failed, memberName, act, busy }) {
  const [open, setOpen] = useState(null); // { decision, item }
  const [error, setError] = useState('');
  const start = (decision, item) => { setError(''); setOpen({ decision, item }); };
  const decide = (text, separate) => {
    const { decision, item } = open;
    setError('');
    act(`transfer-${decision}`, () => api.post(`/payments/admin/manual/${item.id}/${decision}`, { [DECISIONS[decision].field]: text, acknowledgeSimilar: decision === 'confirm' && separate }),
      { done: DECISIONS[decision].done, then: () => setOpen(null), failed: setError });
  };
  return <Section title="Bank transfers" about="A report counts once you have found it on the bank statement. A reference that belongs to an imported PayPal payment is refused.">
    {failed && <ErrorCallout error="The transfers could not be loaded. Try again later." />}
    {!transfers ? !failed && <Loading label="Loading the transfers…" /> : <Table label="Bank transfers" rows={transfers} empty={<Empty title="No transfers reported yet" />} columns={[
      { key: 'reference', title: 'Reference', mono: true },
      { key: 'amount', title: 'Amount', mono: true, align: 'right', render: (item) => money(item.amountOre) },
      { key: 'member', title: 'Member', render: (item) => memberName(item.userId) },
      { key: 'date', title: 'Sent', className: 'whitespace-nowrap', render: (item) => day(item.receivedAt) },
      { key: 'note', title: 'Note', render: (item) => item.memberNote },
      { key: 'status', title: 'Status', className: 'whitespace-nowrap', render: (item) => { const [tone, word] = item.status === 'reported' ? ['warning', 'Waits for you'] : transferStatus(item.status); return <Status tone={tone}>{word}</Status>; } },
    ]} actions={(item) => <>
      {item.status === 'reported' && <><Button size="small" disabled={!!busy} onClick={() => start('confirm', item)}>Confirm</Button><Button size="small" disabled={!!busy} onClick={() => start('reject', item)}>Reject</Button></>}
      {item.status === 'confirmed' && <Button size="small" kind="danger" disabled={!!busy} onClick={() => start('reverse', item)}>Reverse</Button>}
    </>} />}
    {open && <DecisionDialog {...open} busy={!!busy} error={error} onDecide={decide} onClose={() => setOpen(null)} />}
  </Section>;
}
