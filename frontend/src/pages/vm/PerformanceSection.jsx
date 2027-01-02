import { useEffect, useMemo, useState } from 'react';
import api from '../../api.js';
import { METRIC_RANGES, metricPoints, rangeText, sampleStep, sampleTime, stepText } from '../../utils/metricChart.js';
import Callout from '../../components/Callout.jsx';
import { Button, Section } from '../../components/sections.jsx';
import Table from '../../components/Table.jsx';
import { Segmented } from '../../components/Tabs.jsx';
import MetricChart from './MetricChart.jsx';
import { fmt, fmtRate } from './format.js';

// Told apart by how light they are, which works for everybody. Orange is for
// what can be pressed; green, amber and red are states.
const FIRST = 'var(--ink)';
const SECOND = 'var(--ink-3)';

const percent = (value) => `${value.toFixed(1)}%`;
const GRAPHS = {
  cpu: [{ field: 'cpu', label: 'Usage', color: FIRST }],
  memory: [{ field: 'mem', label: 'Usage', color: FIRST }],
  network: [{ field: 'netin', label: 'In', color: FIRST }, { field: 'netout', label: 'Out', color: SECOND }],
  disk: [{ field: 'diskread', label: 'Read', color: FIRST }, { field: 'diskwrite', label: 'Write', color: SECOND }],
};
const COLUMNS = [
  { key: 'at', title: 'Time', render: (point) => sampleTime(point.at) },
  ...[['cpu', 'CPU', percent], ['mem', 'Memory', percent], ['netin', 'Network in', fmtRate], ['netout', 'Network out', fmtRate], ['diskread', 'Disk read', fmtRate], ['diskwrite', 'Disk write', fmtRate]]
    .map(([key, title, format]) => ({ key, title, align: 'right', mono: true, render: (point) => (point[key] === null ? '—' : format(point[key])) })),
];

const memoryDetail = (sample) => (sample.memBytes !== null && sample.memTotal ? `${fmt(sample.memBytes)} of ${fmt(sample.memTotal)}` : '');

export default function PerformanceSection({ node, vmid, vm }) {
  const [timeframe, setTimeframe] = useState('hour');
  // { key, rows, failed }: `key` says which range the rows on screen belong to.
  const [data, setData] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [cursor, setCursor] = useState(null);
  const [tableOpen, setTableOpen] = useState(false);
  const range = METRIC_RANGES.find((item) => item.key === timeframe);

  useEffect(() => {
    let cancelled = false;
    const load = () => api.get(`/vms/${node}/${vmid}/rrddata?timeframe=${timeframe}`)
      .then((r) => { if (!cancelled) setData({ key: timeframe, rows: r.data, failed: false }); })
      // A failed refresh keeps the graphs that are already there.
      .catch(() => { if (!cancelled) setData((current) => (current?.key === timeframe && !current.failed ? current : { key: timeframe, rows: [], failed: true })); });
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, range.refreshMs);
    return () => { cancelled = true; clearInterval(timer); };
  }, [node, vmid, timeframe, range.refreshMs, attempt]);

  const points = useMemo(() => metricPoints(data?.rows), [data]);
  const latestFirst = useMemo(() => [...points].reverse(), [points]);
  const step = useMemo(() => sampleStep(points), [points]);
  const loading = data?.key !== timeframe;
  const shared = { points, step, cursor, onCursor: setCursor };

  return (
    <Section
      title="Performance"
      about={points.length > 1
        ? `${rangeText(points[0].at, points[points.length - 1].at)}, one sample per ${stepText(step)}. Point at a graph to read exact values.`
        : `Usage over the ${range.name}.`}
      actions={<Segmented label="Time range" options={METRIC_RANGES.map((item) => ({ value: item.key, label: item.label }))} value={timeframe} onChange={(key) => { setTimeframe(key); setCursor(null); }} />}
    >
      {data === null ? (
        <div role="status" aria-label="Loading the graphs" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[1, 2, 3, 4].map((i) => <div key={i} className="h-76 border border-gray-800 bg-gray-900 motion-safe:animate-pulse" />)}
        </div>
      ) : data.failed && !loading ? (
        <Callout tone="danger" role="alert" title="Could not load the graphs" actions={<Button size="small" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} />
      ) : (
        <div aria-busy={loading} className={`space-y-4 transition-opacity ${loading ? 'opacity-50' : ''}`}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <MetricChart title="CPU" note={vm.maxcpu || vm.cpus ? `of ${vm.maxcpu || vm.cpus} vCPU` : ''} series={GRAPHS.cpu} axis="percent" format={percent} {...shared} />
            <MetricChart title="Memory" note={vm.maxmem ? `of ${fmt(vm.maxmem)}` : ''} series={GRAPHS.memory} axis="share" format={percent} detail={memoryDetail} {...shared} />
            <MetricChart title="Network" note={`${fmt(vm.netin)} in, ${fmt(vm.netout)} out since start`} series={GRAPHS.network} axis="rate" format={fmtRate} {...shared} />
            <MetricChart title="Disk" note={`${fmt(vm.diskread)} read, ${fmt(vm.diskwrite)} written since start`} series={GRAPHS.disk} axis="rate" format={fmtRate} {...shared} />
          </div>
          {points.length > 0 && <>
            <Button size="small" aria-expanded={tableOpen} onClick={() => setTableOpen((open) => !open)}>{tableOpen ? 'Hide the table' : 'Show the values as a table'}</Button>
            {tableOpen && <Table label="Values" columns={COLUMNS} rows={latestFirst} rowKey="at" scrolls />}
          </>}
        </div>
      )}
    </Section>
  );
}
