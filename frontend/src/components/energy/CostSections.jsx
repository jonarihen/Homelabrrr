import { capital, componentStatusLabel, dkk, fundingStatusLabel, localTime, monthEstimateView, monthLabel, progressView, quantity } from '../../utils/energyView.js';
import { Empty, Loading } from '../Callout.jsx';
import Meter from '../Meter.jsx';
import { Button, Panel, Row, Rows, Section, TextLink } from '../sections.jsx';
import SupportCoverage from '../SupportCoverage.jsx';
import Table from '../Table.jsx';

const Value = ({ children }) => <span className="font-mono text-[13px] text-gray-100">{children}</span>;
const Money = ({ title, about, ore }) => <Row title={title} about={about}><Value>{dkk(ore)}</Value></Row>;
const COST_STATE = { partial: 'Partial: some readings, prices or fees are missing.', finalized_partial: 'Partial: some readings, prices or fees were missing.', error: 'Could not be calculated.', unavailable: 'Not calculated.' };
const gone = <Empty title="Not available right now" />;

function LabCost({ cost }) {
  const estimate = monthEstimateView(cost?.estimate);
  const source = cost?.source === 'finalized_statement' ? `Final, revision ${cost.statementRevision}.` : cost?.observedThrough ? `Calculated until ${localTime(cost.observedThrough)}.` : '';
  return (
    <Rows>
      {(cost?.components || []).map((part) => <Money key={part.key} title={part.label} about={capital(componentStatusLabel(part.status))} ore={part.ore} />)}
      <Row title={<span className="font-semibold">Lab cost</span>} about={[COST_STATE[cost ? cost.status : 'unavailable'], source].filter(Boolean).join(' ')}><span className="font-mono text-sm font-semibold text-gray-100">{dkk(cost?.actualOre)}</span></Row>
      {cost?.source !== 'finalized_statement' && <Row title="Expected for the whole month" about={estimate.note}><Value>{estimate.value}</Value></Row>}
    </Rows>
  );
}

function Household({ household }) {
  if (!household?.shared) return <Rows><Row about="The owner does not share what the whole household uses." /></Rows>;
  const bill = household.status === 'available' ? `${household.billKind === 'advance' ? 'Advance' : 'Settlement'} bill, ${String(household.billStatus || '').replaceAll('_', ' ')}` : 'No bill recorded for this month';
  return <Rows><Row title={household.basis === 'paid' ? 'Paid for the household' : 'Bill for the household'} about={`${bill}. This is the whole household, servers included. It is not part of the lab cost, and no support is asked for it.`}><Value>{household.status === 'available' ? dkk(household.totalOre) : 'None'}</Value></Row></Rows>;
}

function Received({ funding }) {
  const held = funding?.held;
  return (
    <Rows>
      <Money title="Received before fees" ore={funding?.grossOre} />
      <Money title="Payment fees" ore={funding?.feeDebitsOre} />
      <Money title="Fees returned" ore={funding?.feeCreditsOre} />
      <Money title="Refunds and reversals" ore={funding?.refundDebitsOre} />
      <Money title="Known net" about="What is left after the fees and refunds above." ore={funding?.knownNetOre} />
      <Row title="Net still unknown" about={funding?.unresolvedOre === 0 ? undefined : 'Some payments still wait for their actual fee.'}><Value>{funding?.unresolvedOre === 0 ? dkk(0) : 'Unknown'}</Value></Row>
      {held && <Row title="Pending or disputed, not counted" about={`Pending ${held.pendingOre == null ? 'amount unknown' : dkk(held.pendingOre)}, disputed ${held.disputedOre == null ? 'amount unknown' : dkk(held.disputedOre)}`}><Value>{held.pendingCount + held.disputeCount} open</Value></Row>}
    </Rows>
  );
}

function Applied({ funding }) {
  return (
    <Rows>
      <Money title="Left over from earlier months" ore={funding?.openingCreditOre} />
      <Money title="Available for this month" about="What was left over, and this month’s known net." ore={funding?.eligibleNetOre} />
      <Money title="Used for this month" ore={funding?.appliedOre} />
      <Money title="Paid by the owner" ore={funding?.ownerFundedOre} />
      <Money title="Added by the owner after refunds" ore={funding?.ownerAdjustmentOre} />
      <Money title="Carried over to the next month" ore={funding?.carryForwardOre} />
    </Rows>
  );
}

/** One month in detail: what the lab cost, what members gave, and how the two were set against each other. */
export function CostSections({ month, summary, pending, supportVisible, onDownload, downloading }) {
  const funding = summary?.funding;
  const progress = progressView(funding?.progress);
  const block = (content) => (pending ? <Loading label="Loading the month…" /> : summary ? content : gone);
  return <>
    <div className="grid items-start gap-x-4 gap-y-6 lg:grid-cols-2">
      <Section title={`Lab cost in ${monthLabel(month)}`}>{block(<LabCost cost={summary?.cost} />)}</Section>
      <Section title="Whole household">{block(<Household household={summary?.household} />)}</Section>
    </div>
    <Section title={`Support in ${monthLabel(month)}`}
      about="Support is optional. It never changes access, limits or priority. These are the payments recorded here, not a PayPal or bank balance."
      actions={<>{supportVisible && <Button to="/support">Support the lab</Button>}<Button busy={downloading} onClick={onDownload}>Download CSV</Button></>}>
      {summary && !pending && <Panel>
        {progress ? <>
          <Meter label="Cost covered by members" percent={progress.percent} warn={101} danger={101} text={`${quantity(progress.percent, 1)} %`} />
          <p className="mt-2 text-xs text-gray-400">{progress.estimate ? `Of the cost so far. This is an estimate, because the month is not over. Left for the owner so far: ${dkk(funding.progress.ownerRemainderOre)}` : 'Of the final lab cost.'}</p>
        </> : <p className="text-[13px] text-gray-400">How much is covered is shown once the cost is calculated and the payments are matched.</p>}
        <p className="mt-2 text-xs text-gray-400">{fundingStatusLabel(funding?.status)}. {funding?.reconciledAt ? `Last compared with PayPal ${localTime(funding.reconciledAt)}.` : 'Not compared with PayPal yet.'}</p>
      </Panel>}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-2"><h3 className="text-sm font-medium text-gray-100">Received</h3>{block(<Received funding={funding} />)}</div>
        <div className="space-y-2"><h3 className="text-sm font-medium text-gray-100">Used</h3>{block(<Applied funding={funding} />)}</div>
      </div>
    </Section>
  </>;
}

const COST_WORDS = { open: 'Month not over', finalized_partial: 'partial' };
const money = (key, title, hideOnPhone) => ({ key, title, mono: true, align: 'right', hideOnPhone, render: (row) => dkk(row[key]) });

/** The months side by side, and the last two years added up. */
export function MonthsSections({ months, pending }) {
  return <>
    <Section title="The last 24 months"><SupportCoverage /></Section>
    <Section title="Month by month" about="A month gets its cost once it is finalized, and its shares once the payments are matched to that cost.">
      {pending ? <Loading label="Loading the months…" rows={5} /> : !months ? gone : (
        <Table label="Energy, cost and support by month" rows={months} rowKey="month" empty={<Empty title="No month is recorded yet" />} columns={[
          { key: 'month', title: 'Month', render: (row) => <TextLink to={`/energy/cost?month=${row.month}`}>{monthLabel(row.month)}</TextLink> },
          { key: 'kwh', title: 'kWh', mono: true, align: 'right', render: (row) => (row.kwh == null ? 'Unknown' : quantity(row.kwh, 1)) },
          { key: 'cost', title: 'Lab cost', align: 'right', render: (row) => (row.costOre == null ? COST_WORDS[row.costStatus] || 'Not finalized' : <span className="font-mono">{dkk(row.costOre)}{row.costStatus === 'finalized_partial' && <span className="font-sans"> ({COST_WORDS.finalized_partial})</span>}</span>) },
          money('grossOre', 'Received'), money('knownNetOre', 'Net'), money('appliedOre', 'Used'), money('ownerFundedOre', 'Paid by the owner'), money('carryForwardOre', 'Carried over'),
        ]} />)}
    </Section>
  </>;
}
