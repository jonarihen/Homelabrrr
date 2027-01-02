import { clock, dateTime, day, relative, toDate } from './dates.js';

// Electricity prices change with the Danish clock, so every time here does too.
const zone = { timeZone: 'Europe/Copenhagen' };

export const dkk = (ore) => {
  // PostgreSQL financial aggregates are serialized as decimal strings. Only
  // whole, safely representable øre may be converted to a JS number here.
  const amount = typeof ore === 'string' && /^-?\d+$/.test(ore) ? Number(ore) : ore;
  return Number.isSafeInteger(amount) ? new Intl.NumberFormat('da-DK', { style: 'currency', currency: 'DKK' }).format(amount / 100) : 'Unknown';
};
export const quantity = (value, digits = 1) => Number.isFinite(value) ? new Intl.NumberFormat('da-DK', { maximumFractionDigits: digits }).format(value) : 'Unknown';
export const localTime = (value) => dateTime(value, zone) || 'Unknown';
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { ...zone, weekday: 'short' });
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { ...zone, day: 'numeric', month: 'short' });
/** Thu 8 Oct, 14:15. For a list of hours within the same days. */
export const hourTime = (value) => { const date = toDate(value); return date ? `${WEEKDAY.format(date)} ${DAY_MONTH.format(date)}, ${clock(date, zone)}` : 'Unknown'; };

// What a date field holds, read and written in Danish time wherever the browser is.
const WALL = new Intl.DateTimeFormat('en-CA', { ...zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** '2026-10-08T14:00' for a datetime-local field, from an instant. */
export function toZoneInput(value) {
  const date = toDate(value);
  if (!date) return '';
  const part = Object.fromEntries(WALL.formatToParts(date).map(({ type, value: text }) => [type, text]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}
/** The instant (ISO text) such a field means, or '' while it is empty. */
export function fromZoneInput(text) {
  const wall = Date.parse(`${text}Z`);
  if (Number.isNaN(wall)) return '';
  // The offset depends on the instant, so correct the first guess once.
  const ahead = (at) => Date.parse(`${toZoneInput(at)}Z`) - Math.floor(at / 60_000) * 60_000;
  return new Date(wall - ahead(wall - ahead(wall))).toISOString();
}
/** The start or end of a contract, a tariff or a bill: the day, and the time unless it is midnight. */
export const boundary = (value) => (midnight(value) ? day(value, zone) : localTime(value));
const midnight = (value) => toZoneInput(value).endsWith('T00:00');
/** From the first to the last day. An end at midnight belongs to the day before it. */
export const period = (from, to) => `${boundary(from)} to ${midnight(to) ? day(toDate(to) - 3_600_000, zone) : localTime(to)}`;

export const monthLabel = (month) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Copenhagen', month: 'long', year: 'numeric' }).format(new Date(`${month}-01T12:00:00Z`));
export const shiftMonth = (month, delta) => {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};
export const currentMonth = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit' }).format(now);
export function fundingProgress(costOre, appliedOre) {
  if (!Number.isFinite(costOre) || costOre <= 0 || !Number.isFinite(appliedOre)) return null;
  return Math.max(0, Math.min(100, appliedOre / costOre * 100));
}
export function wattPath(points) {
  const values = (points || []).filter((point) => Number.isFinite(point.watts));
  if (values.length < 2) return '';
  const max = Math.max(1, ...values.map((point) => point.watts));
  return values.map((point, index) => `${index ? 'L' : 'M'}${(index / (values.length - 1) * 600).toFixed(1)},${(110 - point.watts / max * 100).toFixed(1)}`).join(' ');
}
export function historyPath(points, field, from, through, binSeconds) {
  const start = Date.parse(from);
  const end = Date.parse(through);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(binSeconds) || binSeconds <= 0) return '';
  const valid = (points || []).filter((point) => Number.isFinite(point[field]) && Number.isFinite(Date.parse(point.at)));
  if (valid.length < 2) return '';
  const max = Math.max(0.000001, ...valid.map((point) => point[field]));
  let previous = null;
  return valid.map((point) => {
    const at = Date.parse(point.at);
    const command = previous === null || at - previous > binSeconds * 1500 ? 'M' : 'L';
    previous = at;
    return `${command}${(Math.max(0, Math.min(1, (at - start) / (end - start))) * 600).toFixed(1)},${(110 - point[field] / max * 100).toFixed(1)}`;
  }).join(' ');
}

/** 'weekly schedule' → 'Weekly schedule', for a text that stands alone. */
export const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const MODE_LABELS = { low: 'Low', dynamic: 'Dynamic', high: 'High', os_control: 'OS Control', unknown: 'Unknown' };
export const modeLabel = (mode) => (mode ? MODE_LABELS[mode] || String(mode).replaceAll('_', ' ') : 'Unknown');

const REASON_TEXT = {
  schedule: 'weekly schedule',
  default: 'outside the weekly schedule',
  manual: 'set by hand',
  price_high: 'the price is above the upper limit',
  price_low: 'the price is below the lower limit',
  price_unavailable_fallback: 'no price is known, so the weekly schedule counts',
  paused: 'automation is paused',
  drift_hold: 'held after a change on the server itself',
  disabled: 'live control is off',
  no_automation: 'automation is off',
  unsafe_actual_mode: 'the mode of the server cannot be controlled safely',
  unsupported_mode: 'this server does not support the mode',
  policy_invalid: 'the saved policy is not valid',
  policy_unavailable: 'the policy could not be read',
};
export const reasonText = (reason) => (reason ? REASON_TEXT[reason] || String(reason).replaceAll('_', ' ') : 'reason unavailable');

/** e.g. "Dynamic: the price is above the upper limit until 14:15". */
export function decisionText({ mode, reason, validUntil } = {}) {
  const until = (reason === 'price_high' || reason === 'price_low' || reason === 'manual') && validUntil && Number.isFinite(Date.parse(validUntil))
    ? ` until ${clock(validUntil, zone)}` : '';
  const text = `${reasonText(reason)}${until}`;
  return mode ? `${modeLabel(mode)}: ${text}` : `No mode selected: ${text}`;
}

const BASIS_LABELS = {
  variable_retail_including_vat: 'Retail incl. tariffs, taxes and VAT (fixed fees excluded)',
  spot_only_excluding_retail_additions: 'Spot price only (tariffs, taxes and VAT excluded)',
};
export const basisLabel = (basis) => (basis ? BASIS_LABELS[basis] || String(basis).replaceAll('_', ' ') : 'Price basis not configured');

const COST_STATUS = {
  finalized: 'Finalized', finalized_partial: 'Finalized, partial coverage', calculated: 'Calculated so far',
  partial: 'Partial', unavailable: 'Unavailable', error: 'Source error',
};
export const costStatusLabel = (status) => COST_STATUS[status] || (status ? String(status).replaceAll('_', ' ') : 'Unavailable');

/** How fresh the watts are, and how many servers they cover. */
export function powerHint({ status, observedAt, monitoredHosts, configuredHosts } = {}, now = Date.now()) {
  if (status === 'unconfigured') return 'No server is measured yet.';
  if (status === 'error') return 'Could not be read.';
  if (!observedAt) return 'No fresh reading.';
  const read = `read ${relative(observedAt, now)}`;
  return status === 'partial' ? `${monitoredHosts} of ${configuredHosts} servers, ${read}` : `All servers, ${read}`;
}
/** How much of the time in the month was measured. */
export function coverageHint({ coveragePercent, retiredHostsInPeriod } = {}) {
  if (!Number.isFinite(coveragePercent)) return 'Nothing measured.';
  return `${quantity(coveragePercent, 0)}% of the time measured${retiredHostsInPeriod ? `, with ${retiredHostsInPeriod} retired server${retiredHostsInPeriod === 1 ? '' : 's'}` : ''}`;
}

const COMPONENT_STATUS = { calculated: 'calculated', partial: 'partial', estimated: 'estimate', incomplete: 'incomplete', pending_month_end: 'added at month end' };
export const componentStatusLabel = (status) => COMPONENT_STATUS[status] || String(status || 'unknown').replaceAll('_', ' ');

const FUNDING_STATUS = {
  reconciled: 'The payments are matched to the cost', partial: 'The payments are not matched to the cost yet', unavailable: 'No payments are matched yet',
  recalculation_pending: 'The cost changed, so the payments are matched again', error: 'The payments could not be read',
};
export const fundingStatusLabel = (status) => FUNDING_STATUS[status] || (status ? String(status).replaceAll('_', ' ') : 'Unavailable');

const PROGRESS_BASIS = { finalized_lab_cost: 'finalized lab cost', current_estimate: 'current estimate (cost calculated so far)' };
export const progressBasisLabel = (basis) => PROGRESS_BASIS[basis] || 'unknown basis';

/** Server-computed progress only; never derives a percentage client-side. */
export function progressView(progress) {
  if (!progress || !Number.isFinite(progress.percent) || progress.percent < 0 || progress.percent > 100) return null;
  return { percent: progress.percent, basis: progressBasisLabel(progress.basis), estimate: progress.basis === 'current_estimate' };
}

/** Percentage positions of time markers inside [from, through] for a chart. */
export function markerPositions(markers, from, through) {
  const start = Date.parse(from);
  const end = Date.parse(through);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  return (markers || []).filter((marker) => Number.isFinite(Date.parse(marker.at)))
    .map((marker) => ({ ...marker, x: (Date.parse(marker.at) - start) / (end - start) * 600 }))
    .filter((marker) => marker.x >= 0 && marker.x <= 600);
}

// The API only exposes the saved meter masked ("••••1234"). Returns the linked
// meter that mask identifies, or '' when none or more than one matches.
export function savedMeterId(meters, maskedSelected) {
  if (!maskedSelected) return '';
  const tail = maskedSelected.slice(-4);
  const matches = (meters || []).filter((meter) => meter.hasRelation && meter.id.slice(-4) === tail);
  return matches.length === 1 ? matches[0].id : '';
}

// Member view of `cost.estimate`: the best-guess month total, its likely
// range and what it is built from. `total` is null when no guess exists.
export function monthEstimateView(estimate) {
  if (!estimate) return { total: null, value: 'Not applicable', note: 'Shown while the month is still open.' };
  if (estimate.status === 'insufficient_data') return { total: null, value: 'Not yet', note: 'Needs 24 hours of readings from every monitored server.' };
  if (estimate.status !== 'estimated' || estimate.totalOre == null) return { total: null, value: 'Unavailable', note: estimate.status === 'price_unavailable' ? 'A price is missing for part of the month.' : 'The estimate could not be calculated.' };
  const parts = [`measured ${dkk(estimate.measuredOre)}`, `unmeasured time ${dkk(estimate.unmeasuredOre)}`, `rest of month ${dkk(estimate.remainingOre)}`];
  if (estimate.fixedFeeOre != null && estimate.fixedFeeOre !== '0') parts.push(`fixed fees ${dkk(estimate.fixedFeeOre)}`);
  const guessed = Math.round((estimate.estimatedPriceShare || 0) * 100);
  // Currency strings already end in "kr.", so a sentence never adds a second full stop.
  const sentence = (text) => (text.endsWith('.') ? text : `${text}.`);
  return { total: dkk(estimate.totalOre), value: `≈ ${dkk(estimate.totalOre)}`,
    note: [sentence(`Likely ${dkk(estimate.lowOre)} to ${dkk(estimate.highOre)}`), sentence(`Made up of ${parts.join(', ')}`),
      sentence(`Based on ${quantity(estimate.basisDays, 1)} days of readings${guessed ? `; ${guessed}% of the estimated energy uses an estimated spot price` : ''}`), 'A guess, not a bill.'].join(' ') };
}
