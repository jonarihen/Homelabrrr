import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import useIdentityCheck from '../../hooks/useIdentityCheck.jsx';
import { contractNow, oreHint } from '../../utils/electricity.js';
import { failureText } from '../../utils/energyErrors.js';
import { dkk, fromZoneInput, period, toZoneInput } from '../../utils/energyView.js';

const URL = '/admin/electricity-pricing/bills';
const STATUS = { due: ['warning', 'Due'], partially_paid: ['warning', 'Partly paid'], paid: ['ok', 'Paid'], void: ['off', 'Void'] };
const KINDS = { settlement: 'Settlement', advance: 'Advance' };

const TITLES = { add: 'Add a bill', paid: 'Record a payment', revise: 'Correct the bill', void: 'Void the bill' };
const SUBMIT = { add: 'Save bill', paid: 'Save payment', revise: 'Save correction', void: 'Void bill' };
const DONE = { add: 'Bill saved.', paid: 'Payment recorded.', revise: 'Bill corrected.', void: 'Bill voided.' };

function startForm(mode, bill, contracts) {
  if (mode === 'paid') return { paidOre: String(bill.amount_ore), paidAt: toZoneInput(new Date()) };
  if (mode === 'void') return { reason: '' };
  if (mode === 'revise') return { periodStart: toZoneInput(bill.period_start), periodEnd: toZoneInput(bill.period_end), amountOre: String(bill.amount_ore), billedKwh: bill.billed_kwh ?? '', reference: bill.reference ?? '', note: bill.note ?? '', reason: '' };
  return { contractId: String(contractNow(contracts || [])?.id ?? ''), periodStart: '', periodEnd: '', amountOre: '', billedKwh: '', kind: 'settlement', reference: '', note: '' };
}

function request(mode, bill, form) {
  const { contractId, ...rest } = form;
  const terms = { periodStart: fromZoneInput(form.periodStart), periodEnd: fromZoneInput(form.periodEnd), amountOre: Number(form.amountOre), billedKwh: form.billedKwh || null };
  if (mode === 'add') return api.post(URL, { ...rest, contractId: Number(contractId), ...terms });
  if (mode === 'paid') return api.post(`${URL}/${bill.id}/paid`, { paidOre: Number(form.paidOre), paidAt: fromZoneInput(form.paidAt) });
  if (mode === 'void') return api.post(`${URL}/${bill.id}/void`, { reason: form.reason });
  return api.post(`${URL}/${bill.id}/revise`, { ...terms, reference: form.reference || null, note: form.note || null, reason: form.reason });
}

function BillDialog({ mode, bill, contracts, save, ...dialog }) {
  const [form, setForm] = useState(() => startForm(mode, bill, contracts));
  const text = (key) => ({ value: form[key] ?? '', onChange: (event) => setForm((old) => ({ ...old, [key]: event.target.value })) });
  const terms = mode === 'add' || mode === 'revise';
  return (
    <FormDialog {...dialog} title={TITLES[mode]} size={terms ? 'lg' : 'md'} submit={SUBMIT[mode]} kind={mode === 'void' ? 'destroy' : 'primary'} disabled={mode === 'add' && !form.contractId} onSubmit={() => save(() => request(mode, bill, form), DONE[mode])}>
      {bill && <p className="text-[13px] text-gray-400">{KINDS[bill.kind] || bill.kind} for {period(bill.period_start, bill.period_end)}, {dkk(bill.amount_ore)}
        {mode === 'void' ? ' It stays in the list as void and counts no more.' : mode === 'revise' ? ' The bill is voided and a corrected one takes its place. What was paid is carried over.' : ''}</p>}
      {mode === 'paid' && <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Paid in total, in øre" hint={oreHint(form.paidOre)}><Input required type="number" min="1" mono {...text('paidOre')} /></Field>
        <Field label="Paid at" hint="Danish time."><Input required type="datetime-local" {...text('paidAt')} /></Field>
      </div>}
      {terms && <div className="grid gap-4 sm:grid-cols-2">
        <Field label="From"><Input required type="datetime-local" {...text('periodStart')} /></Field>
        <Field label="Until" hint="Midnight after the last day. Danish time."><Input required type="datetime-local" {...text('periodEnd')} /></Field>
        <Field label="Amount, in øre" hint={oreHint(form.amountOre)}><Input required type="number" min="0" mono {...text('amountOre')} /></Field>
        <Field label="Energy in kWh" optional><Input mono {...text('billedKwh')} /></Field>
        {mode === 'add' && <>
          <Field label="Kind"><Select {...text('kind')}><option value="settlement">Settlement of what was used</option><option value="advance">Advance payment</option></Select></Field>
          <Field label="Contract">{contracts?.length ? <Select {...text('contractId')}>{contracts.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</Select> : <Select disabled><option>No contract yet</option></Select>}</Field>
        </>}
        <Field label="Reference" optional hint="Only administrators see it."><Input {...text('reference')} /></Field>
        <Field label="Note" optional hint="Only administrators see it."><Input {...text('note')} /></Field>
      </div>}
      {(mode === 'revise' || mode === 'void') && <Field label="Why" hint="Kept in the audit log."><Input required maxLength={1000} {...text('reason')} /></Field>}
    </FormDialog>
  );
}

// Recorded household bills: payments, voiding and corrections. Bills are never
// edited in place; the backend voids and appends a revision. Every change
// needs recent identity confirmation and is audited server-side.
export default function ElectricityBillsPanel({ contracts }) {
  const toast = useToast();
  const { run, busy, dialog } = useIdentityCheck();
  const [bills, setBills] = useState(null);
  const [failed, setFailed] = useState(false);
  const [showVoid, setShowVoid] = useState(false);
  const [open, setOpen] = useState(null); // { mode, bill }
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setBills((await api.get(URL)).data); setFailed(false); }
    catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const edit = (mode, bill = null) => { setError(''); setOpen({ mode, bill }); };
  const save = (work, done) => { setError(''); run('bill', work, { done: async () => { setOpen(null); toast.success(done); await load(); }, failed: (err) => setError(failureText(err, 'That did not work.')) }); };
  const visible = (bills || []).filter((bill) => showVoid || bill.status !== 'void').reverse();

  return <>
    {open && <BillDialog {...open} contracts={contracts} busy={!!busy} error={error} save={save} onClose={() => setOpen(null)} />}
    <Section title="Household bills" about="What the supplier really billed. They stay apart from the calculated lab cost."
      actions={<><Checkbox label="Show void bills" checked={showVoid} onChange={(event) => setShowVoid(event.target.checked)} /><Button kind="primary" disabled={!contracts} onClick={() => edit('add')}>Add bill</Button></>}>
      {failed && <ErrorCallout error="The bills could not be loaded. Try again later." />}
      {!bills ? !failed && <Loading label="Loading the bills…" /> : <Table label="Household bills" rows={visible} empty={<Empty title="No bills yet" />} columns={[
        { key: 'period', title: 'Period', render: (bill) => period(bill.period_start, bill.period_end) },
        { key: 'kind', title: 'Kind', render: (bill) => KINDS[bill.kind] || bill.kind },
        { key: 'amount', title: 'Billed', mono: true, align: 'right', render: (bill) => dkk(bill.amount_ore) },
        { key: 'paid', title: 'Paid', mono: true, align: 'right', render: (bill) => (bill.paid_ore == null ? '' : dkk(bill.paid_ore)) },
        { key: 'status', title: 'Status', render: (bill) => { const [tone, word] = STATUS[bill.status] || ['off', bill.status]; return <><Status tone={tone}>{word}</Status>{bill.void_reason && <span className="block text-xs">{bill.void_reason}</span>}</>; } },
        { key: 'revision', title: 'Revision', align: 'right' },
      ]} actions={(bill) => bill.status !== 'void' && <>
        {bill.status !== 'paid' && <Button size="small" disabled={!!busy} onClick={() => edit('paid', bill)}>Record payment</Button>}
        <Button size="small" disabled={!!busy} onClick={() => edit('revise', bill)}>Correct</Button>
        <Button size="small" kind="danger" disabled={!!busy} onClick={() => edit('void', bill)}>Void</Button>
      </>} />}
    </Section>
    {dialog}
  </>;
}
