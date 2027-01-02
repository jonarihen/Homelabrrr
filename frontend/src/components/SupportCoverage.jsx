import { useEffect, useState } from 'react';
import api from '../api.js';
import { coverageOverview } from '../utils/supportCoverage.js';
import { currentMonth, dkk, monthLabel, quantity } from '../utils/energyView.js';
import Callout, { Empty, Loading } from './Callout.jsx';
import Meter from './Meter.jsx';
import { Button } from './sections.jsx';
import Stat from './Stat.jsx';
import Status from './Status.jsx';
import Table from './Table.jsx';

const MONTHS = 24;
const STATE = { finalized: ['ok', 'Finalized'], so_far: ['off', 'So far this month'], open_unknown: ['off', 'Not calculated yet'], not_finalized: ['warning', 'Not finalized'] };
const amount = (ore) => ore === null || ore === undefined ? '—' : dkk(ore);

// What the lab's electricity costs and how much of it member support has
// covered: totals only, read from the monthly aggregates every member may see.
// No member, payer or single payment appears. `audience` only changes wording
// and the owner-only hints; `table` adds the month-by-month breakdown.
export default function SupportCoverage({ audience = 'member', table = false, refreshKey = 0, uncounted = 0 }) {
  const owner = audience === 'owner';
  const [view, setView] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    // The open month's summary adds its cost so far and projection; the totals still load without it.
    Promise.all([api.get('/energy/months', { params: { count: MONTHS } }),
      api.get('/energy/summary', { params: { month: currentMonth() } }).catch(() => null)])
      .then(([months, summary]) => {
        if (stale) return;
        if (!Array.isArray(months.data?.months)) throw new Error('unexpected months');
        setView(coverageOverview(months.data.months, summary?.data ?? null)); setFailed(false);
      })
      .catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [refreshKey]);
  if (failed && !view) return <Empty title="What the lab costs is not available right now" />;
  const loading = !view;
  const percent = view?.percent ?? null;
  const projection = view?.projection ?? null;
  const range = projection && projection.lowOre !== null && projection.highOre !== null ? `Likely ${dkk(projection.lowOre)} to ${dkk(projection.highOre)}` : 'A guess, not a bill';
  const columns = [
    { key: 'month', title: 'Month', render: (row) => monthLabel(row.month) },
    { key: 'cost', title: 'Lab cost', mono: true, align: 'right', render: (row) => amount(row.costOre) },
    { key: 'support', title: 'Member support, net', mono: true, align: 'right', render: (row) => amount(row.supportOre) },
    { key: 'state', title: 'Status', render: (row) => <><Status tone={STATE[row.state][0]}>{STATE[row.state][1]}</Status>{projection?.month === row.month && <span className="ml-2">about {dkk(projection.totalOre)} by the end</span>}</> },
  ];
  return <div className="space-y-4" aria-busy={loading || undefined}>
    {loading && <span role="status" className="sr-only">Loading what the lab costs…</span>}
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Total lab cost" value={loading ? '…' : amount(view.costOre)} hint="Finalized months and this month so far." />
      <Stat label="Covered by members" value={loading ? '…' : amount(view.coveredOre)}
        hint={view?.creditOre > 0 ? `${dkk(view.creditOre)} more received than spent; carried forward.` : 'After fees and refunds.'} />
      <Stat label={owner ? 'Paid by you' : 'Paid by the owner'} value={loading ? '…' : amount(view.ownerOre)} hint="What support does not cover." />
      <Stat label="Expected this month" value={loading ? '…' : projection ? `≈ ${dkk(projection.totalOre)}` : 'Not yet'}
        hint={loading ? '' : projection ? `${range}, so far ${amount(projection.soFarOre)}` : 'Shown after a day of readings.'} />
    </div>
    {/* Covering more is good news, so this bar never turns amber or red. */}
    <Meter label="Share of cost covered by members" percent={percent ?? NaN} warn={101} danger={101} text={loading ? '…' : percent === null ? 'No cost recorded yet' : `${quantity(percent)} %`} />
    {view?.missingMonths.length > 0 && <Callout tone="warning" title={`Not in the total yet: ${view.missingMonths.map(monthLabel).join(', ')}`}
      actions={owner && <Button size="small" to={`/admin/energy-data/months?month=${view.missingMonths.at(-1)}`}>Finalize {view.missingMonths.length === 1 ? 'the month' : 'the months'}</Button>}>
      The cost of {view.missingMonths.length === 1 ? 'this month is' : 'these months is'} not finalized.
    </Callout>}
    {owner && uncounted > 0 && <p className="text-xs text-gray-400">{uncounted} payment{uncounted === 1 ? '' : 's'} still waiting for a fee or a review, and not counted until then.</p>}
    {table && (loading ? <Loading label="Loading the months…" /> : <Table label="Cost and support by month" rows={view.rows} rowKey="month" columns={columns}
      empty={<Empty title="No cost or support recorded yet" />} />)}
  </div>;
}
