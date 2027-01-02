const compare = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) : a < b ? -1 : a > b ? 1 : 0);
const missing = (value) => value === null || value === undefined || value === '' || Number.isNaN(value);

/** The rows in the order of one column. Names count (web-2 before web-10), and what has no value comes last either way. */
export function sortRows(rows, columns, order) {
  const sort = order && columns.find((column) => column.key === order.key)?.sort;
  if (!sort) return rows;
  const keyed = rows.map((row) => { const value = sort(row); return { row, value: value instanceof Date ? value.getTime() : value }; });
  return keyed.sort((a, b) => {
    if (missing(a.value) || missing(b.value)) return Number(missing(a.value)) - Number(missing(b.value));
    return order.desc ? compare(b.value, a.value) : compare(a.value, b.value);
  }).map(({ row }) => row);
}
