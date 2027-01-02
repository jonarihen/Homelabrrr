import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input, Radio } from '../../components/Field.jsx';
import { Button, Fact, Panel, Rows, Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import useIdentityCheck from '../../hooks/useIdentityCheck.jsx';
import { downloadFile } from '../../utils/download.js';
import { codeText, failureText } from '../../utils/energyErrors.js';
import { dkk, localTime } from '../../utils/energyView.js';

const SHARE_OPTIONS = [['off', 'Not shared'], ['invoiced', 'What the household is billed each month'], ['paid', 'What the household has paid each month']];
const METER = { enabled: 'On', disabled: 'Off', attention: 'Paused, needs you' };
const errored = (part) => !part || part.status === 'error';
const words = (value) => String(value).toLowerCase().replaceAll('_', ' ');

// One source. `wrong`: something in it waits for the administrator. `unused`: it was never set up, which is fine.
function Health({ title, to, open, failed, unused, wrong, children }) {
  const [tone, word] = failed ? ['warning', 'Not available'] : unused ? ['off', 'Not set up'] : wrong ? ['warning', 'Look at this'] : ['ok', 'In order'];
  return (
    <Panel title={title} actions={<>
      <Status tone={tone}>{word}</Status>
      <Button size="small" to={to}>{open}</Button>
    </>}>
      {!failed && <dl>{children}</dl>}
    </Panel>
  );
}

// Administrator-only part of the energy page: source and payment health from
// stored state, sharing the household total, and private exports. It never
// triggers hardware, meter or payment actions.
export default function EnergyBudgetAdminPanel({ month, onChanged }) {
  const toast = useToast();
  const { run, busy, dialog } = useIdentityCheck();
  const [overview, setOverview] = useState(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState({ from: month, to: month });
  const load = useCallback(async () => {
    try { setOverview((await api.get('/energy/admin/overview')).data); setFailed(false); }
    catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setRange({ from: month, to: month }); }, [month]);
  const act = (key, request, done) => run(key, request, {
    done: async () => { toast.success(done); await load(); onChanged?.(); },
    failed: (err) => toast.error(failureText(err, 'That did not work.')),
  });
  const share = overview?.householdShare;
  const { hardware, meter, bills } = overview || {};
  const { health, contributions, subscriptions } = overview?.paypal || {};
  const loading = !overview && !failed;
  const openBills = errored(bills) ? 0 : bills.due + bills.partiallyPaid;
  const shareKnown = typeof share === 'string';

  return <>
    {failed && <ErrorCallout error="The state of the sources could not be loaded. Try again later." />}
    <Section title="Sources" about="Only administrators see this. The figures come from what is stored; opening this page contacts no server, meter or payment service.">
      {loading ? <Loading label="Loading the sources…" rows={4} /> : overview && <div className="grid items-start gap-4 lg:grid-cols-3">
        <Health title="Servers" to="/admin/hosts" open="Hosts" failed={errored(hardware)} unused={!hardware?.active} wrong={hardware?.degraded + hardware.stale + hardware.pausedOrHeld > 0}>
          <Fact label="Connected iLOs">{hardware?.active}</Fact>
          <Fact label="Collecting readings">{hardware?.collecting}</Fact>
          <Fact label="Last reading failed">{hardware?.degraded}</Fact>
          <Fact label="No fresh reading">{hardware?.stale}</Fact>
          <Fact label="Live control on">{hardware?.controlEnabled}</Fact>
          <Fact label="Automation on">{hardware?.automationEnabled}</Fact>
          <Fact label="Automation paused or held">{hardware?.pausedOrHeld}</Fact>
          <Fact label="Retired, history kept">{hardware?.decommissioned}</Fact>
        </Health>
        <Health title="Meter and bills" to="/admin/energy-data" open="Energy data" failed={errored(meter) && errored(bills)} unused={meter?.status === 'unconfigured' && !openBills && !bills?.paid} wrong={errored(meter) || errored(bills) || openBills > 0 || (meter.status !== 'unconfigured' && (meter.status !== 'enabled' || meter.gapCount + meter.skippedRangeCount > 0))}>
          {errored(meter) ? <Fact label="Meter">Not available</Fact> : meter.status === 'unconfigured' ? <Fact label="Meter">Not set up. The lab cost does not need it.</Fact> : <>
            <Fact label="Import">{METER[meter.status] || words(meter.status)}</Fact>
            {meter.attentionCode && <Fact label="What is wrong">{codeText(meter.attentionCode)}</Fact>}
            <Fact label="Measures">{meter.scope === 'dedicated_lab' ? 'Only the lab' : 'The whole household'}</Fact>
            <Fact label="Last import">{meter.lastSuccessAt ? localTime(meter.lastSuccessAt) : 'Never'}</Fact>
            <Fact label="From">{meter.earliestIntervalStart ? localTime(meter.earliestIntervalStart) : 'No readings yet'}</Fact>
            <Fact label="Until">{meter.earliestIntervalStart && localTime(meter.latestIntervalEnd)}</Fact>
            <Fact label="Gaps">{meter.gapCount}</Fact>
            <Fact label="Skipped periods">{meter.skippedRangeCount}</Fact>
            <Fact label="Charges">{meter.chargesAvailable ? 'Available' : 'Not available'}</Fact>
          </>}
          {errored(bills) ? <Fact label="Bills">Not available</Fact> : <>
            <Fact label="Bills due">{bills.due}</Fact>
            <Fact label="Bills partly paid">{bills.partiallyPaid}</Fact>
            <Fact label="Bills paid">{bills.paid}</Fact>
          </>}
        </Health>
        <Health title="PayPal (live)" to="/admin/paypal/paypal" open="Payments" failed={errored(health)} unused={health?.status === 'never_run' && !errored(subscriptions) && !Object.keys(subscriptions).length}
          wrong={!errored(health) && (health.status !== 'ok' || health.unresolvedTransactions + health.reviewEvents + health.uncertainCaptures + health.failingSubscriptions > 0)}>
          <Fact label="Last check">{!errored(health) && (health.status === 'ok' ? 'Went well' : health.status === 'never_run' ? 'Never run' : words(health.status))}</Fact>
          <Fact label="Last complete check">{health?.lastSuccessAt ? localTime(health.lastSuccessAt) : 'Never'}</Fact>
          <Fact label="Payments without a known fee">{health?.unresolvedTransactions}</Fact>
          <Fact label="Events to review">{health?.reviewEvents}</Fact>
          <Fact label="Events waiting">{health?.pendingInboxEvents}</Fact>
          <Fact label="Captures with an unknown result">{health?.uncertainCaptures}</Fact>
          <Fact label="Subscriptions that fail to update">{health?.failingSubscriptions}</Fact>
          <Fact label="Cancellations not confirmed">{health?.cancellationsAwaitingConfirmation}</Fact>
          {!errored(contributions) && <>
            <Fact label="Received so far">{dkk(contributions.grossOre)}</Fact>
            <Fact label="Fees">{dkk(0 - contributions.feeDebitsOre)}</Fact>
            <Fact label="Refunds">{dkk(0 - contributions.refundDebitsOre)}</Fact>
            <Fact label="Known net">{dkk(contributions.knownNetOre)}</Fact>
          </>}
          {!errored(subscriptions) && <Fact label="Subscriptions">{Object.entries(subscriptions).map(([status, count]) => `${count} ${words(status)}`).join(', ') || 'None'}</Fact>}
        </Health>
      </div>}
    </Section>

    <Section title="Share what the household uses" about="Members then see one total a month, marked as the whole household. They never see readings, the meter, references or notes. Changing this asks for your password and is recorded in the audit log.">
      <Rows>
        <fieldset className="space-y-3 px-4 py-3" disabled={!!busy || !shareKnown}>
          <legend className="sr-only">Share what the household uses</legend>
          {SHARE_OPTIONS.map(([value, label]) => <Radio key={value} name="household-share" value={value} label={label} checked={share === value} disabled={!!busy || !shareKnown}
            onChange={() => act('share', () => api.put('/energy/admin/household-share', { mode: value }), value === 'off' ? 'The household total is no longer shared.' : 'Members now see the household total.')} />)}
        </fieldset>
      </Rows>
    </Section>

    <Section title="Export" about="The calculation of every month and how support was applied to it, as CSV. Live payments only. This asks for your password and is recorded in the audit log. The payments themselves are exported under Support payments.">
      <Panel>
        <form className="flex flex-wrap items-end gap-4" onSubmit={(event) => { event.preventDefault(); act('export', () => downloadFile('/energy/admin/export.csv', range, `energy-budget-records-${range.from}-${range.to}.csv`), 'Export downloaded.'); }}>
          <Field label="From" className="w-44"><Input type="month" required value={range.from} onChange={(event) => setRange((value) => ({ ...value, from: event.target.value }))} /></Field>
          <Field label="To" className="w-44"><Input type="month" required value={range.to} onChange={(event) => setRange((value) => ({ ...value, to: event.target.value }))} /></Field>
          <Button type="submit" busy={busy === 'export'} disabled={!!busy || !range.from || !range.to}>Export CSV</Button>
        </form>
      </Panel>
    </Section>
    {dialog}
  </>;
}
