// The instant a calendar day (YYYY-MM-DD from a date field) starts where the
// reader is, for an API that stores UTC. `add: 1` is the end of that day.
export function localDayStart(day, add = 0) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date + add).toISOString();
}
