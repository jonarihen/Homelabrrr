// Data and geometry for the VM performance graphs (pure, unit-tested).
// Times are shown in the viewer's own time zone.
import { niceScale } from './timeChart.js';

export const METRIC_RANGES = [
  { key: 'hour', label: '1 hour', name: 'last hour', refreshMs: 60_000 },
  { key: 'day', label: '24 hours', name: 'last 24 hours', refreshMs: 300_000 },
  { key: 'week', label: '7 days', name: 'last 7 days', refreshMs: 900_000 },
  { key: 'month', label: '30 days', name: 'last 30 days', refreshMs: 1_800_000 },
  { key: 'year', label: '1 year', name: 'last year', refreshMs: 3_600_000 },
];

const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// Proxmox rrddata rows as chart points. A sample without a value stays null: the
// VM was off or not measured then, which is not the same as zero.
export function metricPoints(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => number(row?.time) !== null)
    .map((row) => {
      const mem = number(row.mem);
      const maxmem = number(row.maxmem);
      const cpu = number(row.cpu);
      return {
        at: row.time * 1000,
        cpu: cpu === null ? null : cpu * 100,
        mem: mem === null || !maxmem ? null : mem / maxmem * 100,
        memBytes: mem,
        memTotal: maxmem,
        netin: number(row.netin),
        netout: number(row.netout),
        diskread: number(row.diskread),
        diskwrite: number(row.diskwrite),
      };
    })
    .sort((a, b) => a.at - b.at);
}

// Typical distance between samples (median, so one hole does not skew it).
export function sampleStep(points) {
  const gaps = points.slice(1).map((point, index) => point.at - points[index].at).filter((gap) => gap > 0).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 60_000;
}

export function summarize(points, field) {
  const values = points.map((point) => point[field]).filter((value) => value !== null && value !== undefined);
  if (!values.length) return null;
  return { latest: values[values.length - 1], average: values.reduce((sum, value) => sum + value, 0) / values.length, peak: Math.max(...values) };
}

const RATE_UNITS = [[1024 ** 3, 'GB/s'], [1024 ** 2, 'MB/s'], [1024, 'KB/s'], [1, 'B/s']];

// Value axis from zero, with a unit on every label.
//   percent  fits the data, so 2% CPU is readable; never beyond 100 unless the data is
//   share    always 0-100%, for a part of a known total such as memory
//   rate     bytes per second in the unit the peak calls for
export function valueAxis(kind, peak) {
  const top = Math.max(0, peak || 0);
  if (kind === 'share' && top <= 100) return { max: 100, ticks: [0, 25, 50, 75, 100].map((value) => ({ value, label: `${value}%` })) };
  if (kind === 'rate') {
    const [size, unit] = RATE_UNITS.find(([bytes]) => top >= bytes) || RATE_UNITS[RATE_UNITS.length - 1];
    const scale = niceScale(Math.max(top, 1) / size);
    return { max: scale.max * size, ticks: scale.ticks.map((value) => ({ value: value * size, label: value === 0 ? '0' : `${value.toFixed(scale.decimals)} ${unit}` })) };
  }
  // An idle VM must not look busy: below 4% the axis stops zooming in.
  const scale = niceScale(Math.max(top, 4));
  const max = top <= 100 ? Math.min(100, scale.max) : scale.max;
  return { max, ticks: scale.ticks.filter((value) => value <= max).map((value) => ({ value, label: `${value.toFixed(scale.decimals)}%` })) };
}

const HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const FULL = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const MONTH_YEAR = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' });
const MINUTE = 60_000;
const DAY_MS = 86_400_000;

// Ticks on round local clock times, as many as fit in `maxTicks`.
export function timeAxis(from, to, maxTicks) {
  const span = to - from;
  const room = Math.max(1, maxTicks);
  const start = new Date(from);
  const [y, m, d] = [start.getFullYear(), start.getMonth(), start.getDate()];
  const collect = (next, label) => {
    const ticks = [];
    for (let k = 0; ; k++) {
      const at = next(k).getTime();
      if (at > to) return ticks;
      // Around a clock change two local times can name the same moment.
      if (at >= from && at !== ticks[ticks.length - 1]?.at) ticks.push({ at, label: label(new Date(at)) });
    }
  };
  const minutes = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720].find((step) => span / (step * MINUTE) <= room);
  if (minutes) {
    return collect((k) => new Date(y, m, d, 0, k * minutes), (date) => (date.getHours() + date.getMinutes() === 0 ? WEEKDAY.format(date) : HM.format(date)));
  }
  const days = [1, 2, 5, 7, 14].find((step) => span / (step * DAY_MS) <= room);
  if (days) return collect((k) => new Date(y, m, d + k * days), (date) => (span <= 8 * DAY_MS ? WEEKDAY.format(date) : DAY.format(date)));
  const months = [1, 2, 3, 6, 12].find((step) => span / (step * 30 * DAY_MS) <= room) || 12;
  return collect((k) => new Date(y, k * months, 1), (date) => (date.getMonth() === 0 ? MONTH_YEAR : MONTH).format(date));
}

export const sampleTime = (at) => FULL.format(at);

export function rangeText(from, to) {
  const sameDay = new Date(from).toDateString() === new Date(to).toDateString();
  return sameDay ? `${FULL.format(from)}–${HM.format(to)}` : `${FULL.format(from)} – ${FULL.format(to)}`;
}

export function stepText(step) {
  const minutes = Math.round(step / MINUTE);
  if (minutes < 60) return minutes <= 1 ? 'minute' : `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? 'hour' : `${hours} hours`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'day' : `${days} days`;
}

// One series as SVG path data. Samples further apart than 1.5 steps, or with a
// missing one between them, are not joined, so downtime stays a visible gap.
export function seriesPaths(points, field, step, x, y, baseline) {
  const runs = [];
  let run = null;
  let previous = null;
  for (const point of points) {
    if (point[field] === null || point[field] === undefined) { run = null; continue; }
    if (!run || point.at - previous > step * 1.5) { run = []; runs.push(run); }
    run.push([x(point.at), y(point[field])]);
    previous = point.at;
  }
  const line = (coords) => coords.map(([px, py], index) => `${index ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const long = runs.filter((coords) => coords.length > 1);
  return {
    lines: long.map(line),
    areas: long.map((coords) => `${line(coords)} L${coords[coords.length - 1][0].toFixed(1)},${baseline} L${coords[0][0].toFixed(1)},${baseline} Z`),
    dots: runs.filter((coords) => coords.length === 1).map(([coord]) => coord),
  };
}

// Index of the sample closest to a moment (points are in time order).
export function nearestSample(points, at) {
  let low = 0;
  let high = points.length - 1;
  if (high < 0) return -1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle].at < at) low = middle + 1;
    else high = middle;
  }
  return low > 0 && at - points[low - 1].at <= points[low].at - at ? low - 1 : low;
}
