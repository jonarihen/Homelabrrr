import { useEffect, useMemo, useRef, useState } from 'react';
import { nearestSample, sampleTime, seriesPaths, summarize, timeAxis, valueAxis } from '../../utils/metricChart.js';

const HEIGHT = 190;
const MARGIN = { top: 10, right: 12, bottom: 24, left: 68 };
const AXIS_TEXT = { fill: 'var(--muted)', fontSize: 11, fontFamily: 'var(--font-mono)' };

const LineKey = ({ color }) => <span aria-hidden="true" className="inline-block h-0.5 w-3 shrink-0" style={{ background: color }} />;

// One performance graph: a value axis with units, a time axis with clock times,
// and a crosshair that follows the pointer, a finger or the arrow keys. The
// moment read (`cursor`) belongs to the parent, so all graphs read the same one.
export default function MetricChart({ title, note, series, points, step, axis, format, detail, cursor, onCursor }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(480);
  const [keyboard, setKeyboard] = useState(false);

  useEffect(() => {
    const node = wrap.current;
    const measure = () => setWidth(Math.max(260, Math.round(node.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const chart = useMemo(() => {
    const rows = series.map((item) => ({ ...item, summary: summarize(points, item.field) }));
    if (points.length < 2 || !rows.some((row) => row.summary)) return { rows, plot: null };
    const from = points[0].at;
    const to = points[points.length - 1].at;
    const plot = { left: MARGIN.left, right: width - MARGIN.right, top: MARGIN.top, bottom: HEIGHT - MARGIN.bottom };
    const scale = valueAxis(axis, Math.max(...rows.map((row) => row.summary?.peak ?? 0)));
    const x = (at) => plot.left + (at - from) / (to - from) * (plot.right - plot.left);
    const y = (value) => plot.bottom - Math.min(value, scale.max) / scale.max * (plot.bottom - plot.top);
    return {
      rows, plot, x, y, from, to,
      yTicks: scale.ticks.map((tick) => ({ ...tick, y: y(tick.value) })),
      xTicks: timeAxis(from, to, Math.floor((plot.right - plot.left) / 64)).map((tick) => ({ ...tick, x: x(tick.at) })),
      paths: rows.map((row) => seriesPaths(points, row.field, step, x, y, plot.bottom)),
    };
  }, [points, series, step, axis, width]);

  const { rows, plot } = chart;
  const index = plot && cursor !== null ? nearestSample(points, cursor) : -1;
  const sample = index >= 0 ? points[index] : null;
  const read = (row) => (sample[row.field] === null ? 'no data' : [format(sample[row.field]), detail?.(sample)].filter(Boolean).join(' · '));

  const point = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - box.left) / box.width * width;
    const share = Math.max(0, Math.min(1, (position - plot.left) / (plot.right - plot.left)));
    onCursor(chart.from + share * (chart.to - chart.from));
  };
  const keys = (event) => {
    if (!plot) return;
    const last = points.length - 1;
    const next = { ArrowLeft: index < 0 ? last : Math.max(0, index - 1), ArrowRight: index < 0 ? 0 : Math.min(last, index + 1), Home: 0, End: last }[event.key];
    if (next !== undefined) { event.preventDefault(); setKeyboard(true); onCursor(points[next].at); }
    else if (event.key === 'Escape') onCursor(null);
  };

  const cursorX = sample ? chart.x(sample.at) : 0;
  const flip = plot && cursorX > (plot.left + plot.right) / 2;

  return (
    <section aria-label={title} className="bg-gray-900 border border-gray-800 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium text-gray-100">{title}</h3>
        {note && <span className="font-mono text-[11px] text-gray-400">{note}</span>}
      </div>
      <table className="mt-2 w-full font-mono text-[11px] sm:text-xs tabular-nums">
        <thead>
          <tr className="text-[10px] uppercase tracking-[0.1em] text-gray-400">
            <td />
            {['Latest', 'Average', 'Peak'].map((name) => <th key={name} scope="col" className="pb-0.5 pl-2 text-right font-normal sm:w-[24%]">{name}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.field} className="text-gray-200">
              <th scope="row" className="text-left font-normal text-gray-300"><span className="inline-flex items-center gap-2 align-middle"><LineKey color={row.color} />{row.label}</span></th>
              {['latest', 'average', 'peak'].map((key) => <td key={key} className="whitespace-nowrap pl-2 text-right">{row.summary ? format(row.summary[key]) : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>

      <div
        ref={wrap}
        className="relative mt-3 focus-visible:outline-2 focus-visible:outline-orange-500"
        tabIndex={plot ? 0 : undefined}
        role="group"
        aria-label={`${title} graph. Use the left and right arrow keys to read values.`}
        onKeyDown={keys}
        onBlur={() => { setKeyboard(false); onCursor(null); }}
      >
        {!plot ? (
          <p className="flex items-center justify-center text-xs text-gray-400" style={{ height: HEIGHT }}>No samples in this range yet.</p>
        ) : (
          <>
            <svg
              width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true"
              className="block max-w-full touch-pan-y select-none"
              onPointerMove={point} onPointerDown={point}
              onPointerLeave={(event) => { if (event.pointerType === 'mouse') onCursor(null); }}
            >
              {chart.yTicks.map((tick, i) => (
                <g key={tick.value}>
                  <line x1={plot.left} x2={plot.right} y1={tick.y} y2={tick.y} stroke={i === 0 ? 'var(--dim)' : 'var(--line)'} />
                  <text x={plot.left - 8} y={tick.y} textAnchor="end" dominantBaseline="middle" {...AXIS_TEXT}>{tick.label}</text>
                </g>
              ))}
              {chart.xTicks.map((tick) => (
                <g key={tick.at}>
                  <line x1={tick.x} x2={tick.x} y1={plot.bottom} y2={plot.bottom + 4} stroke="var(--dim)" />
                  <text x={tick.x} y={plot.bottom + 17} textAnchor={plot.right - tick.x < 20 ? 'end' : 'middle'} {...AXIS_TEXT}>{tick.label}</text>
                </g>
              ))}
              {rows.map((row, i) => (
                <g key={row.field}>
                  {rows.length === 1 && chart.paths[i].areas.map((d) => <path key={d} d={d} fill={row.color} fillOpacity="0.1" />)}
                  {chart.paths[i].lines.map((d) => <path key={d} d={d} fill="none" stroke={row.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
                  {chart.paths[i].dots.map(([cx, cy]) => <circle key={cx} cx={cx} cy={cy} r="2.5" fill={row.color} />)}
                </g>
              ))}
              {sample && (
                <>
                  <line x1={cursorX} x2={cursorX} y1={plot.top} y2={plot.bottom} stroke="var(--ink)" strokeOpacity="0.5" />
                  {rows.filter((row) => sample[row.field] !== null).map((row) => (
                    <circle key={row.field} cx={cursorX} cy={chart.y(sample[row.field])} r="5" fill={row.color} stroke="var(--bg-raise)" strokeWidth="2" />
                  ))}
                </>
              )}
            </svg>
            {sample && (
              <div
                data-testid="reading"
                className="pointer-events-none absolute top-0 z-10 whitespace-nowrap border border-gray-700 bg-gray-950/95 px-2.5 py-1.5 font-mono text-xs"
                style={flip ? { right: width - cursorX + 12 } : { left: cursorX + 12 }}
              >
                <p className="text-[11px] text-gray-400">{sampleTime(sample.at)}</p>
                {rows.map((row) => (
                  <p key={row.field} className="flex items-center gap-2 text-gray-400">
                    <LineKey color={row.color} />
                    <span className="font-semibold tabular-nums text-gray-100">{read(row)}</span>
                    {rows.length > 1 && row.label}
                  </p>
                ))}
              </div>
            )}
          </>
        )}
        <p className="sr-only" aria-live="polite">
          {keyboard && sample ? `${sampleTime(sample.at)}: ${rows.map((row) => `${row.label} ${read(row)}`).join(', ')}` : ''}
        </p>
      </div>
    </section>
  );
}
