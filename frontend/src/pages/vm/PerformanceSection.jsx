import { useEffect, useMemo, useState } from 'react';
import api from '../../api.js';
import { METRIC_RANGES, metricPoints, rangeText, sampleStep, sampleTime, stepText } from '../../utils/metricChart.js';
import MetricChart from './MetricChart.jsx';
import { fmt, fmtRate } from './format.js';

// Validated as a colour-blind-safe pair on the panel background; green and
// amber are left to status.
const FIRST = 'var(--accent)';
const SECOND = '#3987e5';

const percent = (value) => `${value.toFixed(1)}%`;
const GRAPHS = {
  cpu: [{ field: 'cpu', label: 'Usage', color: FIRST }],
  memory: [{ field: 'mem', label: 'Usage', color: FIRST }],
  network: [{ field: 'netin', label: 'In', color: FIRST }, { field: 'netout', label: 'Out', color: SECOND }],
  disk: [{ field: 'diskread', label: 'Read', color: FIRST }, { field: 'diskwrite', label: 'Write', color: SECOND }],
};
const COLUMNS = [
  ['CPU', 'cpu', percent], ['Memory', 'mem', percent],
  ['Net in', 'netin', fmtRate], ['Net out', 'netout', fmtRate],
  ['Disk read', 'diskread', fmtRate], ['Disk write', 'diskwrite', fmtRate],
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
  const step = useMemo(() => sampleStep(points), [points]);
  const loading = data?.key !== timeframe;
  const shared = { points, step, cursor, onCursor: setCursor };

  return (
    <div id="vm-performance" tabIndex={-1} className="space-y-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="aaris-display text-sm text-gray-100">Performance</h2>
          <p className="mt-1.5 text-xs text-gray-400">
            {points.length > 1
              ? `${rangeText(points[0].at, points[points.length - 1].at)}, one sample per ${stepText(step)}. Point at a graph to read exact values.`
              : `Usage over the ${range.name}.`}
          </p>
        </div>
        <div role="group" aria-label="Time range" className="flex gap-1 bg-gray-800/50 p-0.5">
          {METRIC_RANGES.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={timeframe === item.key}
              aria-label={`Show the ${item.name}`}
              onClick={() => { setTimeframe(item.key); setCursor(null); }}
              className={`text-xs px-3 py-1.5 transition-colors ${timeframe === item.key ? 'bg-blue-600 text-gray-950' : 'text-gray-400 hover:text-white'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {data === null ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => <div key={i} className="bg-gray-800/50 h-72 animate-pulse" />)}
        </div>
      ) : data.failed && !loading ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 border border-gray-800 bg-gray-900 p-4 text-sm text-gray-300">
          Could not load the performance data.
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="border border-gray-700 px-3 py-1 text-xs text-gray-200 hover:border-orange-600">Retry</button>
        </div>
      ) : (
        <>
          <div aria-busy={loading} className={`grid grid-cols-1 lg:grid-cols-2 gap-4 transition-opacity ${loading ? 'opacity-50' : ''}`}>
            <MetricChart title="CPU" note={vm.maxcpu || vm.cpus ? `of ${vm.maxcpu || vm.cpus} vCPU` : ''} series={GRAPHS.cpu} axis="percent" format={percent} {...shared} />
            <MetricChart title="Memory" note={vm.maxmem ? `of ${fmt(vm.maxmem)}` : ''} series={GRAPHS.memory} axis="share" format={percent} detail={memoryDetail} {...shared} />
            <MetricChart title="Network" note={`${fmt(vm.netin)} in, ${fmt(vm.netout)} out since start`} series={GRAPHS.network} axis="rate" format={fmtRate} {...shared} />
            <MetricChart title="Disk" note={`${fmt(vm.diskread)} read, ${fmt(vm.diskwrite)} written since start`} series={GRAPHS.disk} axis="rate" format={fmtRate} {...shared} />
          </div>

          {points.length > 0 && (
            <details open={tableOpen} onToggle={(e) => setTableOpen(e.currentTarget.open)} className="border border-gray-800 bg-gray-900">
              <summary className="cursor-pointer px-4 py-2.5 text-xs text-gray-300 hover:text-white">Show the values as a table</summary>
              {tableOpen && (
                <div className="max-h-80 overflow-auto border-t border-gray-800">
                  <table className="w-full min-w-[40rem] font-mono text-xs tabular-nums">
                    <thead className="sticky top-0 bg-gray-900 text-gray-400">
                      <tr>
                        <th scope="col" className="px-4 py-2 text-left font-normal">Time</th>
                        {COLUMNS.map(([label]) => <th key={label} scope="col" className="px-4 py-2 text-right font-normal">{label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {[...points].reverse().map((point) => (
                        <tr key={point.at} className="border-t border-gray-800 text-gray-200">
                          <th scope="row" className="whitespace-nowrap px-4 py-1.5 text-left font-normal text-gray-400">{sampleTime(point.at)}</th>
                          {COLUMNS.map(([label, field, format]) => <td key={label} className="px-4 py-1.5 text-right">{point[field] === null ? '—' : format(point[field])}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </details>
          )}
        </>
      )}
    </div>
  );
}
