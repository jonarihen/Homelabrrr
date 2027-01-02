import { useEffect, useMemo, useRef, useState } from 'react';
import { binLabel, buildTimeChart, nearestMark } from '../../utils/timeChart.js';

const HEIGHT = 220;
const MARGIN = { top: 16, right: 12, bottom: 26, left: 50 };
const AXIS_TEXT = { fill: 'var(--ink-2)', fontSize: 12, fontFamily: 'var(--font-mono)' };
// A line is drawn as on the graphs of a VM; bars only inform, as in a meter.
const COLORS = { line: 'var(--ink)', bar: 'var(--ink-2)' };

// One binned series over time as a line or as bars, with a crosshair and a
// readout that follow the pointer, a finger or the arrow keys. The readout
// takes the place of the `headline` ({ label, value, hint }) above the plot, so
// it never covers the data, and every value is also in the table the page
// renders below the chart.
export default function TimeSeriesChart({ headline, points, field, from, through, binSeconds, kind = 'line', label, empty, formatValue, detail, faded, markers = [], markerText, hourly = false, step = false, guide = null }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState(null);
  const color = COLORS[kind];
  useEffect(() => {
    const node = wrap.current;
    if (!node) return undefined;
    const measure = () => setWidth(Math.max(280, Math.round(node.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const chart = useMemo(() => buildTimeChart(points, field, from, through, binSeconds, { width, height: HEIGHT, margin: MARGIN, zero: kind === 'bar', hourly, step }), [points, field, from, through, binSeconds, width, kind, hourly, step]);
  // A refresh of the same range keeps the reading position; a new range starts over.
  useEffect(() => { setActive(null); }, [binSeconds]);
  // The measured wrapper is always mounted, so a chart that appears after
  // an empty state still gets its real width.
  if (!chart) return <div ref={wrap}><p className="py-6 text-[13px] text-gray-400">{empty}</p></div>;

  const { plot, marks } = chart;
  const lines = markers.map((marker) => ({ ...marker, time: Date.parse(marker.at) })).filter((marker) => Number.isFinite(marker.time)).map((marker) => ({ ...marker, x: chart.x(marker.time) }));
  const mark = active == null ? null : marks[Math.min(active, marks.length - 1)];
  const here = mark ? lines.filter((marker) => marker.time >= mark.at && marker.time < mark.to) : [];
  const point = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    setActive(nearestMark(marks, (event.clientX - box.left) / box.width * width));
  };
  const keys = (event) => {
    const last = marks.length - 1;
    const current = mark ? mark.index : null;
    const next = { ArrowLeft: Math.max(0, (current ?? marks.length) - 1), ArrowRight: Math.min(last, (current ?? -1) + 1), Home: 0, End: last }[event.key];
    if (next !== undefined) { event.preventDefault(); setActive(next); }
    else if (event.key === 'Escape') setActive(null);
  };
  const guideAt = Date.parse(guide?.at);
  const guideX = Number.isFinite(guideAt) ? chart.x(guideAt) : null;
  const guideHit = mark && guideX !== null && guideAt >= mark.at && guideAt < mark.to ? guide.label : null;
  const extra = mark ? [detail?.(mark.point), guideHit, ...here.map((marker) => `Mode change: ${markerText(marker)}`)].filter(Boolean) : [];
  const readout = mark ? [`${binLabel(mark.at, mark.to)}: ${formatValue(mark.value)}`, ...extra].join(', ') : '';
  // Centred on the crosshair but kept inside the chart; full width when narrow.
  const narrow = width < 480;
  const place = narrow ? { left: 0, right: 0 } : { left: `clamp(11rem, ${mark?.x ?? 0}px, calc(100% - 11rem))`, transform: 'translateX(-50%)', maxWidth: '22rem', width: 'max-content' };
  // Room above the plot for a three-line readout (more lines wrap when narrow).
  const band = narrow ? 92 : 72;

  return <div ref={wrap} className="relative" style={{ paddingTop: band }} tabIndex={0} role="group"
    aria-label={`${label}. Use the left and right arrow keys to read values.`} onKeyDown={keys} onFocus={() => setActive((current) => current ?? marks.length - 1)} onBlur={() => setActive(null)}>
    {mark ? <div className="pointer-events-none absolute z-10 border border-gray-700 bg-gray-800 px-3 py-1.5 text-xs" style={{ bottom: HEIGHT + 2, ...place }}>
      <p className="flex flex-wrap items-center gap-x-2 text-gray-400"><span aria-hidden="true" className="inline-block h-0.5 w-3 shrink-0" style={{ background: color }} />
        <span className="font-mono text-sm font-semibold tabular-nums text-gray-100">{formatValue(mark.value)}</span><span>{binLabel(mark.at, mark.to)}</span></p>
      {extra.map((text) => <p key={text} className="text-gray-400">{text}</p>)}
    </div> : headline && <div className="absolute left-0 top-0 text-xs text-gray-400">
      <p>{headline.label}</p>
      <p className="font-mono text-xl font-semibold text-gray-100">{headline.value}</p>
      <p>{headline.hint}</p>
    </div>}
    <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={label} className="block max-w-full touch-pan-y select-none"
      onPointerMove={point} onPointerDown={point} onPointerLeave={(event) => { if (event.pointerType === 'mouse') setActive(null); }}>
      {chart.yTicks.map((tick, index) => <g key={tick.value}>
        <line x1={plot.left} x2={plot.right} y1={tick.y} y2={tick.y} stroke={index === 0 ? 'var(--line-strong)' : 'var(--line)'} />
        <text x={plot.left - 8} y={tick.y} textAnchor="end" dominantBaseline="middle" {...AXIS_TEXT}>{tick.label}</text>
      </g>)}
      {chart.xTicks.map((tick) => <g key={tick.at}>
        <line x1={tick.x} x2={tick.x} y1={plot.bottom} y2={plot.bottom + 4} stroke="var(--line-strong)" />
        <text x={tick.x} y={plot.bottom + 18} textAnchor={tick.x - plot.left < 24 ? 'start' : plot.right - tick.x < 24 ? 'end' : 'middle'} {...AXIS_TEXT}>{tick.label}</text>
      </g>)}
      {lines.map((marker, index) => <line key={`${marker.at}-${index}`} x1={marker.x} x2={marker.x} y1={plot.top} y2={plot.bottom} stroke="var(--ink-3)" strokeDasharray="6 4" />)}
      {guideX !== null && <>
        <line x1={guideX} x2={guideX} y1={plot.top} y2={plot.bottom} stroke="var(--ink-2)" strokeWidth="1.5" strokeDasharray="6 4" />
        <text x={guideX} y={plot.top - 5} textAnchor={guideX - plot.left < 24 ? 'start' : plot.right - guideX < 24 ? 'end' : 'middle'} {...AXIS_TEXT} fontFamily="var(--font-sans)">{guide.label}</text>
      </>}
      {kind === 'bar'
        ? marks.map((item) => <rect key={item.at} x={item.left + 1} width={Math.max(1, item.right - item.left - 2)} y={item.y} height={Math.max(0, plot.bottom - item.y)} fill={mark === item ? 'var(--ink)' : color} fillOpacity={faded?.(item.point) ? 0.45 : 1} />)
        : <>
          {chart.bands.map((d) => <path key={d} d={d} fill={color} fillOpacity="0.15" />)}
          {chart.segments.map((d) => <path key={d} d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
          {chart.singles.map((item) => <circle key={item.at} cx={item.x} cy={item.y} r="4" fill={color} />)}
        </>}
      {mark && kind !== 'bar' && <>
        <line x1={mark.x} x2={mark.x} y1={plot.top} y2={plot.bottom} stroke="var(--ink-2)" strokeOpacity="0.6" />
        <circle cx={mark.x} cy={mark.y} r="5" fill={color} stroke="var(--surface)" strokeWidth="2" />
      </>}
    </svg>
    <p className="sr-only" aria-live="polite">{readout}</p>
  </div>;
}
