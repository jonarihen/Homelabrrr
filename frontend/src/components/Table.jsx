import { Fragment, useMemo, useState } from 'react';
import { Select } from './Field.jsx';
import { sortRows } from '../utils/sortRows.js';

const nothing = (value) => value === null || value === undefined || value === false || value === '';

/**
 * A list of things, one per row. On a phone each row is a card: the first column,
 * the name, on top, the others below it with their titles, the actions always there.
 *
 * Words and numbers are never cut in two to make room; what is too wide scrolls.
 *
 *   columns  [{ key, title, render(row), sort(row), align: 'right', mono, hideOnPhone }]
 *            `render` defaults to row[key]. A column with `sort` can be sorted by;
 *            it returns a number, a text or a Date. Empty cells are left out on a phone.
 *   rowKey   (row) => id, or the name of the field
 *   actions  (row) => buttons, shown at the end of the row
 *   detail   (row) => what unfolds under the row, or null
 *   sortBy   { key, desc } to start with
 *   rowProps (row) => attributes of the row, such as the mark of useLinkedRow
 *   empty    what stands there instead when there are no rows
 *   scrolls  a long list of values scrolls in itself, with the titles in view
 */
export default function Table({ label, columns, rows, rowKey = 'id', actions, detail, sortBy = null, rowClass, rowProps, empty = null, scrolls = false, children }) {
  const [order, setOrder] = useState(sortBy);
  const sorted = useMemo(() => sortRows(rows, columns, order), [rows, columns, order]);
  if (!rows.length) return empty;
  const idOf = typeof rowKey === 'function' ? rowKey : (row) => row[rowKey];
  const sortable = columns.filter((column) => column.sort);
  const turn = (key) => setOrder((old) => ({ key, desc: old?.key === key ? !old.desc : false }));
  const width = columns.length + (actions ? 1 : 0);

  return (
    <div className="border border-gray-800 bg-gray-900">
      {sortable.length > 0 && (
        <div className="flex items-center gap-2 border-b border-gray-800 px-4 py-2 text-xs text-gray-400 md:hidden">
          <label htmlFor={`sort-${label}`} className="shrink-0">Sort by</label>
          <Select id={`sort-${label}`} value={order ? `${order.key} ${order.desc ? 1 : 0}` : ''} onChange={(event) => { const [key, desc] = event.target.value.split(' '); setOrder(key ? { key, desc: desc === '1' } : null); }}>
            {!order && <option value="">Not sorted</option>}
            {sortable.flatMap(({ key, title }) => [<option key={`${key}0`} value={`${key} 0`}>{title}</option>, <option key={`${key}1`} value={`${key} 1`}>{title}, reversed</option>])}
          </Select>
        </div>
      )}
      <div className={scrolls ? 'max-h-96 overflow-auto' : 'overflow-x-auto'}>
        {/* The roles are written out because a table laid out as cards loses them. */}
        <table role="table" aria-label={label} className="w-full text-[13px] max-md:block">
          <thead role="rowgroup" className={`max-md:sr-only ${scrolls ? 'md:sticky md:top-0 md:bg-gray-900' : ''}`}>
            <tr role="row" className="border-b border-gray-800 text-left text-xs text-gray-400">
              {columns.map((column) => (
                <th key={column.key} role="columnheader" scope="col" aria-sort={order?.key === column.key ? (order.desc ? 'descending' : 'ascending') : undefined} className={`px-4 py-2 font-normal ${column.align === 'right' ? 'text-right' : ''}`}>
                  {column.sort ? (
                    <button type="button" onClick={() => turn(column.key)} className={`inline-flex items-center gap-1 text-left hover:text-gray-100 ${order?.key === column.key ? 'text-gray-100' : ''}`}>
                      {column.title}
                      <svg aria-hidden="true" className={`h-3 w-3 ${order?.key === column.key ? '' : 'invisible'} ${order?.desc ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 15l6-6 6 6" /></svg>
                    </button>
                  ) : column.title}
                </th>
              ))}
              {actions && <th role="columnheader" scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody role="rowgroup" className="divide-y divide-gray-800 max-md:block">
            {sorted.map((row) => {
              const more = detail?.(row);
              return (
                <Fragment key={idOf(row)}>
                  <tr role="row" {...rowProps?.(row)} className={`hover:bg-gray-800 max-md:block max-md:px-4 max-md:py-3 max-md:hover:bg-transparent ${rowClass?.(row) || ''}`}>
                    {columns.map((column, at) => {
                      const content = column.render ? column.render(row) : row[column.key];
                      const look = `${column.mono ? 'font-mono' : ''} ${column.className || ''}`;
                      if (at === 0) return <td key={column.key} role="cell" className={`px-4 py-2.5 text-sm font-medium text-gray-100 max-md:block max-md:px-0 max-md:pb-1.5 max-md:pt-0 wrap-anywhere md:min-w-40 ${look}`}>{content}</td>;
                      return (
                        <td key={column.key} role="cell" className={`px-4 py-2.5 text-gray-400 max-md:flex max-md:justify-between max-md:gap-4 max-md:px-0 max-md:py-1 ${nothing(content) || column.hideOnPhone ? 'max-md:hidden' : ''} ${column.align === 'right' ? 'md:text-right' : ''}`}>
                          <span aria-hidden="true" className="shrink-0 text-xs leading-5 text-gray-400 md:hidden">{column.title}</span>
                          <span className={`min-w-0 max-md:text-right max-md:text-gray-100 max-md:wrap-anywhere md:wrap-break-word ${column.align === 'right' ? 'md:whitespace-nowrap' : ''} ${look}`}>{content}</span>
                        </td>
                      );
                    })}
                    {actions && <td role="cell" className="px-4 py-2 max-md:block max-md:px-0 max-md:pb-0 max-md:pt-2"><div className="flex items-center gap-2 max-md:flex-wrap md:justify-end">{actions(row)}</div></td>}
                  </tr>
                  {more && <tr role="row" className="max-md:block"><td role="cell" colSpan={width} className="bg-gray-950 px-4 py-4 max-md:block">{more}</td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {children && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-800 px-4 py-2.5 text-xs text-gray-400">{children}</div>}
    </div>
  );
}
