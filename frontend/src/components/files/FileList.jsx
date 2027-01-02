import { useEffect, useRef, useState } from 'react';
import { MoreMenu } from '../ActionMenu.jsx';
import { Button } from '../sections.jsx';
import { formatSize } from '../../utils/fileList.js';
import { isFolder } from '../../utils/remotePath.js';
import { FileIcon, FolderIcon } from './icons.jsx';

const STEP = 500; // rows at a time: thousands of them make every click slow

function formatDate(time) {
  if (!time) return '—';
  return new Date(time).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** The open folder as a table. `entries` is what to show, sorted and filtered; `marked` the entry to point out, as { name }. */
export default function FileList({ entries, sort, onSort, selected, onToggle, onToggleAll, renaming, onRenaming, onRename, marked, opening, onOpen, onUp, actions }) {
  const [limit, setLimit] = useState(STEP);
  const markedRow = useRef(null);
  const all = useRef(null);
  const chosen = entries.filter(({ name }) => selected.has(name)).length;
  const shown = entries.slice(0, Math.max(limit, entries.findIndex(({ name }) => name === marked?.name) + 1));

  useEffect(() => { if (all.current) all.current.indeterminate = chosen > 0 && chosen < entries.length; });
  useEffect(() => {
    markedRow.current?.scrollIntoView({ block: 'center' });
    markedRow.current?.focus({ preventScroll: true });
  }, [marked]);

  const header = (key, label) => (
    <button type="button" onClick={() => onSort(key)} className="inline-flex items-center gap-1 py-2 hover:text-white pointer-coarse:min-h-11 pointer-coarse:px-1">
      {label}
      <svg aria-hidden="true" className={`h-3 w-3 ${sort.key === key ? '' : 'invisible'} ${sort.down ? '' : 'rotate-180'}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
    </button>
  );
  const sorted = (key) => (sort.key === key ? (sort.down ? 'descending' : 'ascending') : undefined);
  const check = 'flex h-full min-h-9 cursor-pointer items-center justify-center pointer-coarse:min-h-12';

  return (
    <>
      <table className="w-full table-fixed text-sm">
        <thead className="sticky top-0 z-10 bg-gray-900 text-xs text-gray-400">
          <tr>
            <th className="w-10 p-0 pointer-coarse:w-12">
              <label className={check}><input ref={all} type="checkbox" aria-label="Select all" checked={chosen > 0 && chosen === entries.length} disabled={!entries.length} onChange={onToggleAll} className="h-4 w-4 accent-orange-600 scheme-dark" /></label>
            </th>
            <th aria-sort={sorted('name')} className="p-0 text-left font-medium">
              <span className="flex items-center gap-3">
                {header('name', 'Name')}
                {/* No room for columns: they are in the second line of each row, and sorted from here. */}
                <span className="contents @2xl:hidden">{header('modified', 'Modified')}{header('size', 'Size')}</span>
              </span>
            </th>
            <th aria-sort={sorted('modified')} className="w-44 p-0 text-left font-medium @max-2xl:hidden">{header('modified', 'Modified')}</th>
            <th aria-sort={sorted('size')} className="w-24 p-0 pr-2 text-right font-medium @max-2xl:hidden">{header('size', 'Size')}</th>
            <th className="w-13 p-0"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {onUp && (
            <tr className="border-t border-gray-800 hover:bg-gray-900">
              {/* No colSpan: it would count the columns that are hidden on a phone. */}
              <td />
              <td className="p-0">
                <button type="button" onClick={onUp} aria-label="The folder above" className="flex min-h-9 w-full items-center gap-2.5 text-left text-gray-300 pointer-coarse:min-h-12"><FolderIcon />..</button>
              </td>
            </tr>
          )}
          {shown.map((entry) => {
            const { name } = entry;
            if (renaming?.name === name) {
              return (
                <tr key={name} className="border-t border-gray-800 bg-gray-900">
                  <td />
                  <td className="py-1.5">
                    <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); onRename(); }}>
                      <input
                        autoFocus aria-label={`New name for ${name}`} value={renaming.value} autoComplete="off" autoCapitalize="off" spellCheck="false"
                        onFocus={(event) => event.target.select()}
                        onChange={(event) => onRenaming({ name, value: event.target.value })}
                        onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onRenaming(null); } }}
                        className="input min-w-0 flex-1 !py-1"
                      />
                      <Button type="submit" kind="primary">Rename</Button>
                      <Button onClick={() => onRenaming(null)}>Cancel</Button>
                    </form>
                  </td>
                </tr>
              );
            }
            const folder = isFolder(entry);
            const mark = name === marked?.name;
            const size = folder ? '' : formatSize(entry.size);
            return (
              <tr key={name} aria-selected={selected.has(name)} className={`border-t border-gray-800 transition-colors aria-selected:bg-orange-500/10 ${mark ? 'bg-gray-800' : 'hover:bg-gray-900'}`}>
                <td className="p-0">
                  {/* Shift+click would select the text in between as well. */}
                  <label className={check} onMouseDown={(event) => { if (event.shiftKey) event.preventDefault(); }}>
                    <input type="checkbox" aria-label={`Select ${name}`} checked={selected.has(name)} onChange={(event) => onToggle(name, event.nativeEvent.shiftKey)} className="h-4 w-4 accent-orange-600 scheme-dark" />
                  </label>
                </td>
                <td className="p-0">
                  <button type="button" ref={mark ? markedRow : undefined} onClick={() => onOpen(entry)} title={name} className="flex min-h-9 w-full items-center gap-2.5 py-1 text-left pointer-coarse:min-h-12">
                    {folder ? <FolderIcon /> : <FileIcon />}
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${folder ? 'text-gray-100' : 'text-gray-200'}`}>{name}</span>
                      <span aria-hidden="true" className="block truncate text-xs text-gray-400 @2xl:hidden">{opening === name ? 'Opening…' : [size, formatDate(entry.modifyTime)].filter(Boolean).join(', ')}</span>
                    </span>
                  </button>
                </td>
                <td className="truncate p-0 text-xs text-gray-400 @max-2xl:hidden">{opening === name ? 'Opening…' : formatDate(entry.modifyTime)}</td>
                <td className="p-0 pr-5 text-right font-mono text-xs text-gray-400 @max-2xl:hidden">{size}</td>
                <td className="p-0 pr-1"><MoreMenu items={actions(entry)} name={`Actions for ${name}`} small /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {entries.length > shown.length && (
        <div className="flex items-center justify-center gap-3 border-t border-gray-800 p-4 text-xs text-gray-400">
          {shown.length} of {entries.length} shown.
          <Button onClick={() => setLimit(shown.length + STEP)}>Show more</Button>
        </div>
      )}
    </>
  );
}
