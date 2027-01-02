import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty } from '../../components/Callout.jsx';
import Field, { Input } from '../../components/Field.jsx';
import { Button, Fact, Panel, Section } from '../../components/sections.jsx';
import { currentMonth, localTime } from '../../utils/energyView.js';
import { money } from '../../utils/payments.js';

const STATES = { known: 'Complete', cost_unknown: 'The cost of the month is not final yet', unresolved: 'Waits for payments without a known fee or events to review' };

// The money itself: what is verified on the live accounts, and how it was set against the cost of a month.
export default function SupportBudgetPanel({ summary, loading, act, busy, refreshKey }) {
  const [month, setMonth] = useState(currentMonth);
  const [allocation, setAllocation] = useState(undefined); // undefined while it is loading, null when there is none
  const load = useCallback(() => {
    setAllocation(undefined);
    api.get('/payments/admin/allocation', { params: { month } }).then(({ data }) => setAllocation(data.allocation ?? null), () => setAllocation(null));
  }, [month]);
  useEffect(() => { load(); }, [load, refreshKey]);
  const value = (read) => (loading ? '…' : summary ? read(summary) : 'Not available');
  return <>
    <Section title="What came in" about="Live payments from every source, as far as they are verified. Payments without a known fee and events to review are not part of the net.">
      <Panel><dl className="grid gap-x-8 md:grid-cols-2 md:[&>*:nth-child(2)]:border-t-0">
        <Fact label="Received before fees">{value((s) => money(s.grossOre))}</Fact>
        <Fact label="Fees">{value((s) => money(s.feeDebitsOre + s.feeCreditsOre))}</Fact>
        <Fact label="Refunds and reversals">{value((s) => money(s.refundDebitsOre))}</Fact>
        <Fact label="Known net">{value((s) => money(s.knownNetOre))}</Fact>
        <Fact label="Payments without a known fee">{value((s) => s.unresolvedTransactions ?? 0)}</Fact>
        <Fact label="Events to review">{value((s) => s.reviewEvents ?? 0)}</Fact>
        <Fact label="Pending, not counted">{value((s) => s.pendingCount ? `${money(s.pendingOre)} in ${s.pendingCount}` : 'None')}</Fact>
        <Fact label="Disputed, not taken off">{value((s) => s.disputeCount ? `${money(s.disputedOre)} in ${s.disputeCount}` : 'None')}</Fact>
      </dl></Panel>
    </Section>
    <Section title="Set against the cost" about="Sets the verified net against the final cost of each month, oldest first. What is missing is paid by you; no member owes anything.">
      <Panel>
        <form className="flex flex-wrap items-end gap-4" onSubmit={(event) => { event.preventDefault(); act('allocate', () => api.post('/payments/admin/allocate', { month }), { done: 'Calculated again.' }); }}>
          <Field label="Month" className="w-44"><Input type="month" required value={month} onChange={(event) => setMonth(event.target.value || currentMonth())} /></Field>
          <Button type="submit" busy={busy === 'allocate'} disabled={!!busy}>Calculate again until this month</Button>
        </form>
      </Panel>
      {allocation === null ? <Empty title="Not calculated yet for this month" /> : <Panel><dl className="grid gap-x-8 md:grid-cols-2 md:[&>*:nth-child(2)]:border-t-0">
        {[['Lab cost', 'cost_ore'], ['Net received', 'received_net_ore'], ['Used for this month', 'applied_ore'], ['Left for you to pay', 'owner_remainder_ore'], ['Added by you after refunds', 'owner_adjustment_ore'], ['Balance at the end', 'closing_balance_ore']]
          .map(([label, key]) => <Fact key={key} label={label}>{allocation ? money(allocation[key]) : '…'}</Fact>)}
        <Fact label="State">{allocation ? STATES[allocation.status] || String(allocation.status).replaceAll('_', ' ') : '…'}</Fact>
        <Fact label="Revision">{allocation ? `${allocation.revision}${allocation.created_at ? `, ${localTime(allocation.created_at)}` : ''}` : '…'}</Fact>
      </dl></Panel>}
    </Section>
  </>;
}
