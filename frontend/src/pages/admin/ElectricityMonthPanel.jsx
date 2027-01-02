import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import { Button, Fact, Panel, Section } from '../../components/sections.jsx';
import Stat from '../../components/Stat.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import useIdentityCheck from '../../hooks/useIdentityCheck.jsx';
import { contractOfMonth } from '../../utils/electricity.js';
import { failureText } from '../../utils/energyErrors.js';
import { currentMonth, dkk, monthLabel, quantity, shiftMonth } from '../../utils/energyView.js';

const URL = '/admin/electricity-pricing/months';
const HOUSEHOLD = { comparable: 'Comparable', partial: 'The readings do not cover the whole month', dedicated_meter: 'The meter measures only the lab', scope_mismatch: 'The servers used more than the meter shows', household_unavailable: 'No household readings' };
const PRICES = { published: 'Published prices', scenario: 'The price you set', published_and_scenario: 'Published prices, then the price you set' };
const FORECAST = { insufficient_data: 'Needs two weeks of readings', missing_price_scenario: 'Needs a price for the hours that are not published', fixed_fee_incomplete: 'The share of the fixed fee is missing' };
const ESTIMATE = { insufficient_data: 'Needs a day of readings', price_unavailable: 'A price is missing' };
const kwh = (value) => `${quantity(Number(value), 3)} kWh`;
const hours = (seconds) => `${quantity(seconds / 3600, 0)} hours`;

function Result({ data }) {
  const { household, estimate, forecast } = data;
  const measured = data.expectedSeconds ? data.labCoveredSeconds / data.expectedSeconds * 100 : null;
  return (
    <div className={`grid items-start gap-4 ${data.closed ? 'lg:grid-cols-2' : 'lg:grid-cols-3'}`}>
      <Panel title="Energy"><dl>
        <Fact label="Servers, measured">{kwh(data.serverKwh)}</Fact>
        <Fact label="Extra loads, estimated">{kwh(data.estimatedExtraKwh)}</Fact>
        <Fact label="Lab in total">{kwh(data.labKwh)}</Fact>
        <Fact label="Time measured">{measured === null ? 'Unknown' : `${quantity(measured, 1)}%`}</Fact>
        <Fact label="Share of the household">{household?.labShare ? `${quantity(Number(household.labShare) * 100, 1)}%` : HOUSEHOLD[household?.status] || 'Not available'}</Fact>
      </dl></Panel>
      <Panel title="Cost"><dl>
        <Fact label="Energy and charges">{dkk(data.variableCostOre)}</Fact>
        <Fact label="Prices">{data.variableCostComplete ? 'Known for every hour' : 'Missing for some hours'}</Fact>
        <Fact label="Part of the fixed fee">{data.fixedFeeStatus === 'known' ? dkk(data.allocatedFixedFeeOre) : 'Not known, the share is missing'}</Fact>
        <Fact label="Household bills">{data.actualBills?.length ? `${data.actualBills.length} recorded` : 'None recorded'}</Fact>
        {data.contractRefs?.length > 1 && <Fact label="Contracts">{data.contractRefs.length}, one after the other</Fact>}
      </dl></Panel>
      {!data.closed && <Panel title="The whole month"><dl>
        <Fact label="Expected">{estimate?.totalOre == null ? ESTIMATE[estimate?.status] || 'Not available' : `${dkk(estimate.totalOre)}, likely ${dkk(estimate.lowOre)} to ${dkk(estimate.highOre)}`}</Fact>
        <Fact label="With the price you set">{forecast?.forecastTotalOre == null ? FORECAST[forecast?.status] || 'Not available' : dkk(forecast.forecastTotalOre)}</Fact>
        <Fact label="Calculated from">{PRICES[forecast?.priceBasis] || 'Nothing yet'}</Fact>
        <Fact label="Prices known ahead">{hours(forecast?.knownPriceSeconds || 0)}</Fact>
        <Fact label="Extra loads still to come">{forecast?.estimatedExtraFutureOre == null ? 'Not available' : dkk(forecast.estimatedExtraFutureOre)}</Fact>
      </dl></Panel>}
    </div>
  );
}

// What one month costs, and the step that fixes it: members see a month's cost once it is finalized.
export default function ElectricityMonthPanel({ contracts, contractsFailed }) {
  const toast = useToast();
  const { run, busy, dialog } = useIdentityCheck();
  const [search, setSearch] = useSearchParams();
  const now = currentMonth();
  const asked = search.get('month');
  // The month to finalize next is the one that just ended.
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked || '') ? asked : shiftMonth(now, -1);
  const [chosen, setChosen] = useState('');
  const [scenario, setScenario] = useState('');
  const [result, setResult] = useState(null);
  const [reason, setReason] = useState('');
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState('');
  const contract = contracts && (contracts.find((item) => String(item.id) === chosen) ?? contractOfMonth(contracts, month));
  const contractRef = contract ? String(contract.id) : '';
  const open = month >= now;
  useEffect(() => { setResult(null); setError(''); setPartial(false); }, [contractRef, month, scenario]);

  if (!contracts) return contractsFailed ? <ErrorCallout error="The contracts could not be loaded. Try again later." /> : <Loading label="Loading the contracts…" />;
  if (!contract) return <Empty title="No contract yet" action={<Button kind="primary" to="/admin/energy-data/prices">Add a contract</Button>}>The cost of a month is calculated with the prices of a contract.</Empty>;

  const calculate = (event) => {
    event.preventDefault();
    setError('');
    run('calculate', () => api.get(`${URL}/${month}/preview`, { params: { contractRef, scenarioDkkPerKwh: (open && scenario) || undefined } }), {
      done: ({ data }) => setResult(data), failed: (err) => { setResult(null); setError(failureText(err, 'The month could not be calculated.')); },
    });
  };
  const complete = result && result.variableCostComplete && result.labCoveredSeconds === result.expectedSeconds && result.fixedFeeStatus === 'known';
  const finalize = (event) => {
    event.preventDefault();
    setError('');
    run('finalize', () => api.post(`${URL}/${month}/finalize`, { contractRef, reason, acknowledgePartial: !complete && partial }), {
      done: () => { setReason(''); toast.success(`${monthLabel(month)} is finalized. Members see its cost now.`); }, failed: (err) => setError(failureText(err, 'The month could not be finalized.')),
    });
  };

  return <>
    <Section title="Calculate a month" about="Measured energy, the prices of the contract and a share of the fixed fee. Nothing is saved until you finalize it.">
      <Panel>
        <form className="flex flex-wrap items-end gap-4" onSubmit={calculate}>
          <Field label="Month" className="w-44"><Input type="month" required value={month} onChange={(event) => event.target.value && setSearch({ month: event.target.value }, { replace: true })} /></Field>
          {contracts.length > 1 && <Field label="Contract" className="min-w-48"><Select value={contractRef} onChange={(event) => setChosen(event.target.value)}>{contracts.map((item) => <option key={item.id} value={item.id}>{item.label}{item.active ? '' : ' (not active)'}</option>)}</Select></Field>}
          {open && <Field label="Price for hours not published yet, kr./kWh" optional className="min-w-48"><Input mono value={scenario} onChange={(event) => setScenario(event.target.value)} /></Field>}
          <Button type="submit" kind={result?.closed ? 'plain' : 'primary'} busy={busy === 'calculate'} disabled={!!busy}>Calculate</Button>
        </form>
      </Panel>
      <ErrorCallout error={error} />
    </Section>

    {result && <Section title={monthLabel(month)}>
      {result.calculatedLabCostOre != null && <Stat label={result.closed ? 'Lab cost' : 'Lab cost so far'} value={dkk(result.calculatedLabCostOre)} hint={complete ? 'Everything is known.' : 'Partial: some readings, prices or fees are missing.'} />}
      <Result data={result} />
    </Section>}

    {result?.closed && <Section title="Finalize" about="Fixes the cost of the month, so that members see it and support can be set against it. Doing it again adds a new revision; the old one is kept.">
      <Panel>
        <form className="space-y-4" onSubmit={finalize}>
          <Field label="Why" hint="Such as “month is over”, or what was corrected."><Input required value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
          {!complete && <Checkbox label="Finalize it although something is missing" hint="Some readings, prices or fees are missing. The month is marked as partial." checked={partial} onChange={(event) => setPartial(event.target.checked)} />}
          <Button type="submit" kind="primary" busy={busy === 'finalize'} disabled={!!busy || !reason.trim() || (!complete && !partial)}>Finalize {monthLabel(month)}</Button>
        </form>
      </Panel>
    </Section>}
    {result && !result.closed && <p className="text-xs text-gray-400">This month is not over yet, so it cannot be finalized.</p>}
    {dialog}
  </>;
}
