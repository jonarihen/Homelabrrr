import { dateTime, dateTimeSeconds, relative, toDate } from '../utils/dates.js';

/** A date: near ones as "3 days ago" with the exact time as a title. `exact` turns that around, `seconds` counts them too. */
export default function When({ at, exact = false, seconds = false, never = 'Never', className }) {
  const date = toDate(at);
  if (!date) return never;
  const written = (seconds ? dateTimeSeconds : dateTime)(date);
  return <time dateTime={date.toISOString()} title={exact ? relative(date) : written} className={className}>{exact ? written : relative(date)}</time>;
}
