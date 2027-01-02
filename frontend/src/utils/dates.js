// Every date the portal shows. English words, a 24-hour clock, and the time zone
// of the person looking, unless one is given. Values are what the API sends (ISO
// text), a Date or milliseconds; Proxmox counts in seconds, so multiply first.

const ZONES = new Map();
function format(date, options, timeZone) {
  const key = JSON.stringify([options, timeZone]);
  if (!ZONES.has(key)) ZONES.set(key, new Intl.DateTimeFormat('en-GB', { ...options, timeZone }));
  return ZONES.get(key).format(date);
}
const DAY = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };

/** A Date, or null for nothing and for what is not a date. */
export function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const written = (options) => (value, { timeZone } = {}) => { const date = toDate(value); return date ? format(date, options, timeZone) : ''; };
/** 2 Jan 2027 */
export const day = written(DAY);
/** 13:15 */
export const clock = written(TIME);
/** 2 Jan 2027, 13:15 */
export const dateTime = written({ ...DAY, ...TIME });
/** 2 Jan 2027, 13:15:07 */
export const dateTimeSeconds = written({ ...DAY, ...TIME, second: '2-digit' });

const UNITS = [['minute', 60], ['hour', 3600], ['day', 86_400]];

/** "5 minutes ago", "in 3 days". Further away than two weeks, the day itself. */
export function relative(value, now = Date.now()) {
  const date = toDate(value);
  if (!date) return '';
  const seconds = Math.round((date.getTime() - now) / 1000);
  const away = Math.abs(seconds);
  if (away < 45) return 'just now';
  if (away > 14 * 86_400) return day(date);
  const [unit, size] = UNITS.findLast(([, length]) => away >= length * 0.95) ?? UNITS[0];
  const count = Math.max(1, Math.round(away / size));
  const words = `${count} ${unit}${count === 1 ? '' : 's'}`;
  return seconds < 0 ? `${words} ago` : `in ${words}`;
}
