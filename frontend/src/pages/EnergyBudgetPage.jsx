import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import api from '../api.js';
import Callout from '../components/Callout.jsx';
import { CostSections, MonthsSections } from '../components/energy/CostSections.jsx';
import HistorySection from '../components/energy/HistorySection.jsx';
import PriceSection from '../components/energy/PriceSection.jsx';
import ServersSection from '../components/energy/ServersSection.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Layout from '../components/Layout.jsx';
import Meter from '../components/Meter.jsx';
import Page from '../components/Page.jsx';
import { IconButton } from '../components/sections.jsx';
import Stat from '../components/Stat.jsx';
import Tabs from '../components/Tabs.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useToast } from '../contexts/FeedbackContext.jsx';
import useSupportStatus from '../hooks/useSupportStatus.js';
import { downloadFile } from '../utils/download.js';
import { costStatusLabel, coverageHint, currentMonth, dkk, monthEstimateView, monthLabel, powerHint, progressView, quantity, shiftMonth } from '../utils/energyView.js';
import EnergyBudgetAdminPanel from './admin/EnergyBudgetAdminPanel.jsx';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'cost', label: 'Cost and support' },
  { key: 'months', label: 'Months' },
  { key: 'servers', label: 'Servers' },
  { key: 'admin', label: 'Administration', adminOnly: true },
];
const LEFT = 'M15 19l-7-7 7-7';
const RIGHT = 'M9 5l7 7-7 7';

// The four answers people come for. `show` stands in for a value that is on its way or could not be read.
function Answers({ month, summary, show }) {
  const { telemetry, cost, funding } = summary || {};
  const now = month === currentMonth();
  const estimate = monthEstimateView(cost?.estimate);
  const progress = progressView(funding?.progress);
  const costHint = !cost || cost.status === 'unavailable' ? 'Not calculated.' : cost.statementRevision ? costStatusLabel(cost.status) : estimate.total == null ? `${costStatusLabel(cost?.status)}. No estimate for the month yet.` : `${costStatusLabel(cost?.status)}. About ${estimate.total} for the whole month`;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Power now" value={show(telemetry?.watts == null ? 'Unknown' : `${quantity(telemetry.watts, 0)} W`)} hint={show(powerHint(telemetry), '')} />
      <Stat label={now ? 'Energy this month' : `Energy in ${monthLabel(month)}`} value={show(telemetry?.kwh == null ? 'Unknown' : `${quantity(telemetry.kwh, 2)} kWh`)} hint={show(coverageHint(telemetry), '')} />
      <Stat label={now ? 'Cost this month' : `Cost in ${monthLabel(month)}`} value={show(dkk(cost?.actualOre))} hint={show(costHint, '')} />
      <Stat label="Covered by members" value={show(progress ? `${quantity(progress.percent, 1)} %` : 'Not known yet')}
        hint={show(progress ? `Of the cost${progress.estimate ? ' so far, an estimate' : ''}` : 'Needs a calculated cost and matched payments.', '')}>
        {progress && <Meter percent={progress.percent} warn={101} danger={101} className="mt-3" />}
      </Stat>
    </div>
  );
}

export default function EnergyBudgetPage() {
  const { user } = useAuth();
  const toast = useToast();
  const { tab: requested = 'overview' } = useParams();
  const { visible: supportVisible } = useSupportStatus();
  const [search, setSearch] = useSearchParams();
  const asked = search.get('month');
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked || '') && asked <= currentMonth() ? asked : currentMonth();
  const [range, setRange] = useState('24h');
  const [summary, setSummary] = useState(null);
  const [hosts, setHosts] = useState(null);
  const [history, setHistory] = useState(null);
  const [preview, setPreview] = useState(null);
  const [prices, setPrices] = useState(null);
  const [months, setMonths] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [errors, setErrors] = useState({});
  // What each part has on screen, such as '2026-10'. Anything else is still on its way, so old figures never stand under a new month or period.
  const [shown, setShown] = useState({});
  const latest = useRef({});
  const inflight = useRef({});

  // A poll keeps the figures on screen and yields to a request still in flight,
  // so a slow response is never superseded by every timer tick.
  const load = useCallback(async (key, what, request, setter, message, poll) => {
    if (poll && inflight.current[key]) return;
    const id = (latest.current[key] || 0) + 1;
    latest.current[key] = id;
    inflight.current[key] = true;
    let data = null;
    let error = '';
    try { ({ data } = await request()); } catch { error = message; }
    if (latest.current[key] !== id) return;
    inflight.current[key] = false;
    setter(data);
    setErrors((old) => ({ ...old, [key]: error }));
    setShown((old) => ({ ...old, [key]: what }));
  }, []);
  const loadSummary = useCallback((poll) => load('summary', month, () => api.get('/energy/summary', { params: { month } }), setSummary, 'The cost and energy of the month are not available right now.', poll), [load, month]);
  const loadHosts = useCallback((poll) => load('hosts', 'all', () => api.get('/energy/hosts'), setHosts, 'The servers are not available right now.', poll), [load]);
  const loadHistory = useCallback((poll) => load('history', range, () => api.get('/energy/history', { params: { range } }), setHistory, 'The power history is not available right now.', poll), [load, range]);
  const loadPreview = useCallback((poll) => load('preview', 'all', () => api.get('/energy/preview'), setPreview, 'What the servers do next is not known right now.', poll), [load]);
  const loadPrices = useCallback((poll) => load('prices', 'all', () => api.get('/energy/prices'), setPrices, 'The electricity prices are not available right now.', poll), [load]);
  const loadMonths = useCallback(() => load('months', 'all', () => api.get('/energy/months', { params: { count: 12 } }), setMonths, 'The earlier months are not available right now.'), [load]);
  useEffect(() => { void loadSummary(); }, [loadSummary]);
  useEffect(() => { void loadHosts(); }, [loadHosts]);
  useEffect(() => { void loadHistory(); }, [loadHistory]);
  useEffect(() => { void loadMonths(); }, [loadMonths]);
  useEffect(() => { void loadPreview(); const timer = setInterval(() => { void loadPreview(true); }, 15 * 60_000); return () => clearInterval(timer); }, [loadPreview]);
  useEffect(() => { void loadPrices(); const timer = setInterval(() => { void loadPrices(true); }, 15 * 60_000); return () => clearInterval(timer); }, [loadPrices]);
  useEffect(() => { const timer = setInterval(() => { void loadSummary(true); void loadHosts(true); void loadHistory(true); }, 60_000); return () => clearInterval(timer); }, [loadSummary, loadHosts, loadHistory]);

  const pending = { summary: shown.summary !== month, hosts: !shown.hosts, history: shown.history !== range, preview: !shown.preview, prices: !shown.prices, months: !shown.months };
  const show = (value, waiting = '…') => (pending.summary ? waiting : summary ? value : '—');
  const selectMonth = (next) => setSearch(next === currentMonth() ? {} : { month: next }, { replace: true });
  const download = () => {
    setDownloading(true);
    downloadFile('/energy/summary.csv', { month }, `energy-budget-${month}.csv`).catch(() => toast.error('The file could not be downloaded. Try again.')).finally(() => setDownloading(false));
  };

  const tabs = TABS.filter((item) => !item.adminOnly || user?.isAdmin);
  const tab = tabs.find((item) => item.key === requested)?.key;
  if (!tab) return <Navigate to="/energy" replace />;
  const query = month === currentMonth() ? '' : `?month=${month}`;
  const ofMonth = tab === 'overview' || tab === 'cost';
  const torn = ofMonth && !pending.summary && summary?.snapshot && !summary.snapshot.consistent;

  return <Layout>
    <Page
      title="Energy and budget"
      about="What the servers use, what it costs, and how much of it members cover."
      actions={ofMonth && <div className="flex items-center gap-1">
        <IconButton label="Previous month" icon={LEFT} onClick={() => selectMonth(shiftMonth(month, -1))} />
        <span className="min-w-32 text-center text-sm text-gray-100" aria-live="polite">{monthLabel(month)}</span>
        <IconButton label="Next month" icon={RIGHT} onClick={() => selectMonth(shiftMonth(month, 1))} disabled={month >= currentMonth()} />
      </div>}
      tabs={<Tabs label="Energy and budget" items={tabs.map(({ key, label }) => ({ to: `/energy${key === 'overview' ? '' : `/${key}`}${query}`, label, end: key === 'overview' }))} />}
    >
      <p role="status" className="sr-only">{Object.values(pending).some(Boolean) ? 'Loading energy data…' : ''}</p>
      {Object.values(errors).filter(Boolean).map((error) => <ErrorCallout key={error} error={error} />)}
      {torn && <Callout role="status">The figures changed while this page loaded, so they may not fit together exactly. They refresh by themselves.</Callout>}

      {tab === 'overview' && <>
        <Answers month={month} summary={summary} show={show} />
        {/* The price is that of this hour, whichever month is open. */}
        <PriceSection price={summary?.price} series={prices} pending={pending.prices || (pending.summary && !summary)} />
        <HistorySection history={history} pending={pending.history} range={range} onRange={setRange} />
      </>}
      {tab === 'cost' && <CostSections month={month} summary={summary} pending={pending.summary} supportVisible={supportVisible} onDownload={download} downloading={downloading} />}
      {tab === 'months' && <MonthsSections months={months?.months} pending={pending.months} />}
      {tab === 'servers' && <ServersSection hosts={hosts?.hosts} pending={pending.hosts} preview={preview} previewPending={pending.preview} />}
      {tab === 'admin' && <EnergyBudgetAdminPanel month={month} onChanged={() => loadSummary()} />}
    </Page>
  </Layout>;
}
