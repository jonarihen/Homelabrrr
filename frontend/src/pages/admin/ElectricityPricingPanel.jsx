import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import FormDialog from '../../components/FormDialog.jsx';
import { Button, Panel, Section } from '../../components/sections.jsx';
import Stat from '../../components/Stat.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useIdentityCheck from '../../hooks/useIdentityCheck.jsx';
import { toDate } from '../../utils/dates.js';
import { AGREEMENTS, CHARGES, contractNow, rate, validity } from '../../utils/electricity.js';
import { codeText, failureText } from '../../utils/energyErrors.js';
import { basisLabel, boundary, fromZoneInput, localTime, toZoneInput } from '../../utils/energyView.js';

const URL = '/admin/electricity-pricing';
const EMPTY_CONTRACT = { label: '', kind: 'spot', area: 'DK1', validFrom: '', validTo: '', fixedDkkPerKwh: '', spotMarginDkkPerKwh: '', vatRate: '', fixedMonthlyOre: '', fixedFeeAllocation: 'none', fixedFeeManualShare: '', provenance: '', requiredComponents: ['network', 'system', 'tax'], active: false };
const FEW = 12;

// The value and the change handler of one field of a form kept as an object.
function useForm(initial) {
  const [form, setForm] = useState(initial);
  const set = (patch) => setForm((old) => ({ ...old, ...patch }));
  return { form, set, text: (key) => ({ value: form[key], onChange: (event) => set({ [key]: event.target.value }) }), flag: (key) => ({ checked: form[key], onChange: (event) => set({ [key]: event.target.checked }) }) };
}

// `replaces` is the contract that ends at the moment this one starts.
function ContractDialog({ replaces, save, ...dialog }) {
  const { form, set, text, flag } = useForm({ ...EMPTY_CONTRACT, area: replaces?.area || 'DK1', reason: '' });
  const submit = () => {
    const { reason, ...contract } = form;
    const body = { ...contract, fixedMonthlyOre: form.fixedMonthlyOre === '' ? null : Number(form.fixedMonthlyOre), validFrom: fromZoneInput(form.validFrom), validTo: fromZoneInput(form.validTo) || null };
    save(() => (replaces ? api.post(`${URL}/contracts/${replaces.id}/supersede`, { effectiveAt: body.validFrom, reason, successor: body }) : api.post(`${URL}/contracts`, body)), 'Contract saved.');
  };
  const charge = (name) => (event) => set({ requiredComponents: event.target.checked ? [...form.requiredComponents, name] : form.requiredComponents.filter((item) => item !== name) });
  return (
    <FormDialog {...dialog} title={replaces ? `Replace ${replaces.label}` : 'Add a contract'} size="lg" submit="Save contract" onSubmit={submit}>
      <p className="text-[13px] text-gray-400">{replaces ? `${replaces.label} ends at the moment the new contract starts, so there is no gap and no overlap.` : 'Enter the terms from the contract itself. Times are Danish time.'}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><Input required {...text('label')} /></Field>
        <Field label="Agreement"><Select {...text('kind')}>{Object.entries(AGREEMENTS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select></Field>
        <Field label="Valid from"><Input required type="datetime-local" {...text('validFrom')} /></Field>
        <Field label="Valid until" optional><Input type="datetime-local" {...text('validTo')} /></Field>
        <Field label="Price area" hint="DK1 is west of the Great Belt, DK2 east of it."><Select {...text('area')}><option>DK1</option><option>DK2</option></Select></Field>
        {form.kind !== 'spot' && <Field label={form.kind === 'fixed_all_in' ? 'Price with everything included, kr./kWh' : 'Energy price without VAT, kr./kWh'}><Input required mono {...text('fixedDkkPerKwh')} /></Field>}
        {form.kind !== 'fixed_all_in' && <>
          <Field label="Margin of the supplier, kr./kWh" optional={form.kind === 'fixed_plus_tariffs'} hint="Without VAT. Write 0 only if there really is none."><Input required={form.kind === 'spot'} mono {...text('spotMarginDkkPerKwh')} /></Field>
          <Field label="VAT as a fraction" hint="0,25 is 25%."><Input required mono {...text('vatRate')} /></Field>
        </>}
      </div>
      {form.kind !== 'fixed_all_in' && <fieldset>
        <legend className="mb-2 text-xs text-gray-400">Charges that belong to the price. While the rate of one is missing, there is no price.</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">{Object.entries(CHARGES).map(([key, name]) => <Checkbox key={key} label={name} checked={form.requiredComponents.includes(key)} onChange={charge(key)} />)}</div>
      </fieldset>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Fixed monthly fee, in øre" optional><Input type="number" min="0" mono {...text('fixedMonthlyOre')} /></Field>
        <Field label="Part of the fee the lab pays"><Select {...text('fixedFeeAllocation')}><option value="none">None</option><option value="energy_proportion">By its share of the household’s energy</option><option value="manual_share">A share I set</option></Select></Field>
        {form.fixedFeeAllocation === 'manual_share' && <Field label="Share of the lab" hint="Between 0 and 1."><Input required mono {...text('fixedFeeManualShare')} /></Field>}
        <Field label="Where this comes from" hint="Such as the contract or a price list."><Input required {...text('provenance')} /></Field>
        {replaces && <Field label="Why it is replaced"><Input required {...text('reason')} /></Field>}
      </div>
      {!replaces && <Checkbox label="Use this contract" hint="Unticked, it is only kept as a draft." {...flag('active')} />}
    </FormDialog>
  );
}

function EndDialog({ contract, save, ...dialog }) {
  const { form, text } = useForm({ validTo: '', reason: '' });
  return (
    <FormDialog {...dialog} title={`End ${contract.label}`} submit="End contract" onSubmit={() => save(() => api.post(`${URL}/contracts/${contract.id}/end`, { validTo: fromZoneInput(form.validTo), reason: form.reason }), 'The contract ends at the time you set.')}>
      <p className="text-[13px] text-gray-400">{contract.valid_to ? `It ends ${boundary(contract.valid_to)} now. ` : ''}Everything before the end keeps its price. A month that is finalized cannot be cut.</p>
      <Field label="Ends at" hint="Danish time."><Input required type="datetime-local" {...text('validTo')} /></Field>
      <Field label="Why"><Input required {...text('reason')} /></Field>
    </FormDialog>
  );
}

function TariffDialog({ contract, save, ...dialog }) {
  const { form, text, flag } = useForm({ component: 'network', validFrom: '', validTo: '', dkkPerKwh: '', vatIncluded: false, provenance: '' });
  return (
    <FormDialog {...dialog} title={`Add a tariff to ${contract.label}`} size="lg" submit="Save tariff" onSubmit={() => save(() => api.post(`${URL}/contracts/${contract.id}/tariffs`, { ...form, validFrom: fromZoneInput(form.validFrom), validTo: fromZoneInput(form.validTo) }), 'Tariff saved.')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Charge"><Select {...text('component')}>{Object.entries(CHARGES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select></Field>
        <Field label="Rate, kr./kWh"><Input required mono {...text('dkkPerKwh')} /></Field>
        <Field label="Valid from" hint="Danish time."><Input required type="datetime-local" {...text('validFrom')} /></Field>
        <Field label="Valid until"><Input required type="datetime-local" {...text('validTo')} /></Field>
        <Field label="Where this comes from" className="sm:col-span-2"><Input required {...text('provenance')} /></Field>
      </div>
      <Checkbox label="The rate includes VAT" {...flag('vatIncluded')} />
    </FormDialog>
  );
}

function RateDialog({ tariff, save, ...dialog }) {
  const { form, text, flag } = useForm({ effectiveFrom: '', dkkPerKwh: '', vatIncluded: tariff.vat_included === true, reason: '' });
  return (
    <FormDialog {...dialog} title={`Change the rate: ${CHARGES[tariff.component]}`} submit="Save new rate" onSubmit={() => save(() => api.post(`${URL}/contracts/${tariff.contract}/tariffs/${tariff.id}/revise`, { ...form, effectiveFrom: fromZoneInput(form.effectiveFrom) }), 'The new rate is saved.')}>
      <p className="text-[13px] text-gray-400">The current rate of {rate(tariff.dkk_per_kwh)} ends at the moment the new one starts. A month that is finalized does not change.</p>
      <Field label="New rate, kr./kWh"><Input required mono {...text('dkkPerKwh')} /></Field>
      <Field label="From" hint={`Danish time, between ${boundary(tariff.valid_from)} and ${boundary(tariff.valid_to)}.`}><Input required type="datetime-local" min={toZoneInput(tariff.valid_from)} max={toZoneInput(tariff.valid_to)} {...text('effectiveFrom')} /></Field>
      <Field label="Why"><Input required {...text('reason')} /></Field>
      <Checkbox label="The new rate includes VAT" {...flag('vatIncluded')} />
    </FormDialog>
  );
}

// The contract that sets the price of a kWh, and the charges on top of it. Nothing here changes a server.
export default function ElectricityPricingPanel({ contracts, contractsFailed, onContractsChanged }) {
  const confirm = useConfirm();
  const toast = useToast();
  const { run, busy, dialog } = useIdentityCheck();
  const [open, setOpen] = useState(null); // { kind, contract or tariff }
  const [formError, setFormError] = useState('');
  const [current, setCurrent] = useState(null);
  const [chosen, setChosen] = useState('');
  const [tariffs, setTariffs] = useState(null);
  const [all, setAll] = useState(false);
  const active = contracts && contractNow(contracts);
  const activeId = active?.id;
  const contract = contracts?.find((item) => String(item.id) === chosen) ?? active;
  const contractId = contract?.id;

  const loadCurrent = useCallback(() => {
    if (!activeId) { setCurrent(null); return; }
    api.get(`${URL}/current`, { params: { contractRef: String(activeId) } }).then(({ data }) => setCurrent(data), () => setCurrent(null));
  }, [activeId]);
  const loadTariffs = useCallback(() => {
    if (!contractId) { setTariffs([]); return; }
    api.get(`${URL}/contracts/${contractId}/tariffs`).then(({ data }) => setTariffs(data), () => setTariffs(false));
  }, [contractId]);
  useEffect(() => { loadCurrent(); }, [loadCurrent, contracts]);
  useEffect(() => { setTariffs(null); setAll(false); loadTariffs(); }, [loadTariffs]);

  const show = (kind, rest) => { setFormError(''); setOpen({ kind, ...rest }); };
  // Writes need a recent password and code; the dialog stays open until one has worked.
  const act = (key, request, done, failed) => run(key, request, {
    done: async () => { setOpen(null); toast.success(done); await onContractsChanged(); loadCurrent(); loadTariffs(); },
    failed: (err) => failed(failureText(err, 'That did not work.')),
  });
  const form = { busy: !!busy, error: formError, onClose: () => setOpen(null), save: (request, done) => { setFormError(''); act('form', request, done, setFormError); } };
  const deactivate = async (item) => {
    if (await confirm({ title: `Withdraw ${item.label}?`, message: 'It no longer sets any price, also not for the time it covered. Power rules that depend on the price fall back to the weekly schedule until another contract is in force. To stop it at a certain moment and keep the prices before that, end it instead.', confirmLabel: 'Withdraw contract', danger: true })) act('deactivate', () => api.post(`${URL}/contracts/${item.id}/deactivate`), 'The contract is withdrawn.', toast.error);
  };

  if (!contracts) return contractsFailed ? <ErrorCallout error="The contracts could not be loaded. Try again later." /> : <Loading label="Loading the contracts…" rows={4} />;
  const now = new Date();
  const byDate = (a, b) => (toDate(a.valid_from) - toDate(b.valid_from)) || String(a.component).localeCompare(String(b.component));
  const coming = (tariffs || []).filter((item) => toDate(item.valid_to) > now).sort(byDate);
  const listed = all ? [...tariffs].sort(byDate) : coming.slice(0, FEW);
  const valid = current?.status === 'valid';
  return <>
    {open?.kind === 'contract' && <ContractDialog {...form} replaces={open.contract} />}
    {open?.kind === 'end' && <EndDialog {...form} contract={open.contract} />}
    {open?.kind === 'tariff' && <TariffDialog {...form} contract={contract} />}
    {open?.kind === 'rate' && <RateDialog {...form} tariff={{ ...open.tariff, contract: contractId }} />}

    {active && <Stat label={`Price now, ${active.label}`} value={valid ? rate(current.dkk_per_kwh) : 'No price'}
      hint={valid ? `${basisLabel(current.basis)}${current.end_utc ? `. Until ${localTime(current.end_utc)}` : ''}` : current?.reason ? codeText(current.reason) : ''} />}

    <Section title="Contracts" about="The terms of the supplier. The spot price alone is never what a household pays."
      actions={<><Button busy={busy === 'spot'} disabled={!!busy} onClick={() => act('spot', () => api.post(`${URL}/sync`), 'The published spot prices are up to date.', toast.error)}>Fetch spot prices</Button><Button kind="primary" disabled={!!busy} onClick={() => show('contract')}>Add contract</Button></>}>
      <Table label="Contracts" rows={[...contracts].reverse()} empty={<Empty title="No contract yet">Without a contract there is no price and no cost.</Empty>} columns={[
        { key: 'label', title: 'Name' },
        { key: 'id', title: 'Number', mono: true }, // the price rules of a server ask for it
        { key: 'kind', title: 'Agreement', render: (item) => `${AGREEMENTS[item.kind] || item.kind}, ${item.area}` },
        { key: 'from', title: 'From', render: (item) => boundary(item.valid_from) },
        { key: 'until', title: 'Until', render: (item) => (item.valid_to ? <>{boundary(item.valid_to)}{item.end_reason && <span className="block text-xs">{item.end_reason}</span>}</> : 'Open') },
        { key: 'state', title: 'Status', className: 'whitespace-nowrap', render: (item) => { const [tone, word] = validity(item, now); return <Status tone={tone}>{word}</Status>; } },
      ]} actions={(item) => item.active && <>
        <Button size="small" disabled={!!busy} onClick={() => show('contract', { contract: item })} aria-label={`Replace ${item.label}`}>Replace</Button>
        <Button size="small" disabled={!!busy} onClick={() => show('end', { contract: item })} aria-label={`End ${item.label}`}>End</Button>
        <Button size="small" kind="danger" disabled={!!busy} onClick={() => deactivate(item)} aria-label={`Withdraw ${item.label}`}>Withdraw</Button>
      </>} />
    </Section>

    {contract && <Section title="Tariffs and taxes" about="What is paid per kWh on top of the energy itself."
      actions={<>
        {contracts.length > 1 && <Select aria-label="Contract of the tariffs" className="w-auto" value={String(contractId)} onChange={(event) => setChosen(event.target.value)}>{contracts.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</Select>}
        <Button disabled={!!busy} onClick={() => show('tariff')}>Add tariff</Button>
      </>}>
      {tariffs === null ? <Loading label="Loading the tariffs…" /> : tariffs === false ? <ErrorCallout error="The tariffs could not be loaded. Try again later." /> : !tariffs.length ? <Empty title="No tariffs yet" /> : <Table label="Tariffs and taxes" rows={listed} empty={<Panel><p className="text-[13px] text-gray-400">No tariff covers today or a later day. <Button size="small" className="ml-2" onClick={() => setAll(true)}>Show the earlier ones</Button></p></Panel>} columns={[
        { key: 'component', title: 'Charge', render: (item) => CHARGES[item.component] || item.component },
        { key: 'rate', title: 'Rate', mono: true, align: 'right', render: (item) => rate(item.dkk_per_kwh) },
        { key: 'vat', title: 'VAT', render: (item) => (item.vat_included ? 'Included' : 'Added') },
        { key: 'from', title: 'From', render: (item) => boundary(item.valid_from) },
        { key: 'until', title: 'Until', render: (item) => boundary(item.valid_to) },
        { key: 'state', title: 'Status', className: 'whitespace-nowrap', render: (item) => { const [tone, word] = validity(item, now); return <Status tone={tone}>{word}</Status>; } },
      ]} actions={(item) => <Button size="small" disabled={!!busy} onClick={() => show('rate', { tariff: item })} aria-label={`Change the rate of ${CHARGES[item.component] || item.component} from ${boundary(item.valid_from)}`}>Change rate</Button>}>
        {(all || listed.length < tariffs.length) && <>
          <span>{listed.length === tariffs.length ? `All ${tariffs.length}` : `${listed.length} of ${tariffs.length}, from today on`}</span>
          <Button size="small" onClick={() => setAll((value) => !value)}>{all ? 'Show fewer' : 'Show all'}</Button>
        </>}
      </Table>}
    </Section>}
    {dialog}
  </>;
}
