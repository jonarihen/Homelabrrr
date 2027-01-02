import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { activateModal, isTopModal } from '../../utils/modalFocus.js';
import { findEntries, isSearchKey, markParts, startEntries } from '../../utils/portalSearch.js';
import { useUncovered } from '../../utils/touchDevice.js';
import { Button } from '../sections.jsx';

const ICON = 'M21 21l-5.2-5.2M17 10a7 7 0 11-14 0 7 7 0 0114 0z';

export function SearchIcon({ className = 'h-4 w-4' }) {
  return <svg aria-hidden="true" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={ICON} /></svg>;
}

function Marked({ text, query }) {
  return markParts(text, query).map((part, i) => (part.hit ? <mark key={i} className="bg-transparent font-semibold text-orange-400">{part.text}</mark> : part.text));
}

// Said a moment after the last key, so a screen reader reads the result and not every step to it.
function Announcement({ text }) {
  const [said, setSaid] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSaid(text), 400);
    return () => clearTimeout(timer);
  }, [text]);
  return <p role="status" className="sr-only">{said}</p>;
}

export default function SearchDialog({ entries, recent, startWith, pathname, loaded, failed, onRetry, onChoose, onClose }) {
  const [query, setQuery] = useState(startWith);
  const [selected, setSelected] = useState(0);
  // The list as it was on opening, so that choosing does not shuffle it on the way out.
  const [lately] = useState(recent);
  const dialog = useRef(null);
  const list = useRef(null);
  const input = useRef(null);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  // Not autoFocus: a dialog that closes as this one opens gives the focus back first,
  // and that is where Escape has to lead.
  useLayoutEffect(() => {
    const trigger = document.activeElement;
    input.current.focus();
    return activateModal({ dialog: dialog.current, content: dialog.current, trigger, onClose: () => close.current() });
  }, []);

  const typed = !!query.trim();
  const groups = useMemo(() => (typed ? findEntries(entries, query) : startEntries(entries, lately, { loaded, pathname })), [entries, lately, query, typed, loaded, pathname]);
  const flat = groups.flatMap((group) => group.entries);
  const current = Math.min(selected, Math.max(0, flat.length - 1));
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [current, query]);

  const onKeyDown = (event) => {
    if (isSearchKey(event.nativeEvent)) { event.preventDefault(); onClose(); return; }
    if (event.nativeEvent.isComposing || !flat.length) return;
    if (event.key === 'Enter') onChoose(flat[current]);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setSelected((current + (event.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length);
    else return;
    event.preventDefault();
  };

  const count = flat.length + groups.reduce((sum, group) => sum + group.more, 0);
  let at = -1;
  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/75 sm:px-4 sm:pt-[12vh]" style={useUncovered()}
      onClick={(event) => { if (event.target === event.currentTarget && isTopModal(dialog.current)) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label="Search the portal" tabIndex={-1}
        className="flex w-full max-w-xl flex-col self-start border-gray-700 bg-gray-900 max-sm:h-full sm:max-h-[70vh] sm:border">
        <div className="flex shrink-0 items-center gap-3 border-b border-gray-800 pl-4.5 has-[input:focus]:border-orange-600">
          <SearchIcon className="h-4 w-4 text-gray-400" />
          <input ref={input} type="text" role="combobox" aria-expanded="true" aria-controls="search-results" aria-label="Search the portal" aria-autocomplete="list"
            aria-activedescendant={flat.length ? `search-${current}` : undefined} autoComplete="off" autoCapitalize="off" spellCheck="false" enterKeyHint="go"
            className="h-12 min-w-0 flex-1 bg-transparent text-sm text-gray-100" style={{ outline: 'none' }} placeholder="Name, number, address or page"
            value={query} onChange={(event) => { setQuery(event.target.value); setSelected(0); }} onKeyDown={onKeyDown} />
          <button type="button" onClick={onClose} className="h-12 px-4 text-[13px] text-gray-400 transition-colors hover:bg-gray-700 hover:text-gray-100">Close</button>
        </div>
        <div ref={list} id="search-results" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2">
          {groups.map((group) => (
            <div key={group.name} role="group" aria-label={group.name} className="pb-2">
              <p role="presentation" className="px-4.5 pb-1 pt-2 text-xs text-gray-400">{group.name}</p>
              {group.entries.map((entry) => {
                at += 1;
                const mine = at;
                return (
                  <div key={entry.key} id={`search-${mine}`} role="option" aria-selected={mine === current}
                    onPointerMove={() => { if (mine !== current) setSelected(mine); }} onClick={() => onChoose(entry)}
                    className={`cursor-pointer border-l-2 px-4 py-2 pointer-coarse:min-h-12 ${mine === current ? 'border-orange-600 bg-gray-800' : 'border-transparent'}`}>
                    <p className="truncate text-sm text-gray-100"><Marked text={entry.title} query={query} /></p>
                    <p className="truncate text-xs text-gray-400">
                      {entry.detail.map((piece, i) => (
                        <span key={i}>{i > 0 && ', '}<span className={piece.data ? 'font-mono' : undefined}><Marked text={piece.text} query={query} /></span></span>
                      ))}
                    </p>
                  </div>
                );
              })}
              {group.more > 0 && <p role="presentation" className="px-4.5 py-1.5 text-xs text-gray-400">and {group.more} more. Type more to narrow it down.</p>}
            </div>
          ))}
        </div>
        {!flat.length && loaded && <p className="px-4 pb-6 pt-2 text-sm text-gray-400">Nothing found. Try a name, a VM number, an address or a user.</p>}
        {failed ? (
          <p role="alert" className="flex items-center justify-between gap-3 border-t border-gray-800 px-4 py-2 text-xs text-red-400">
            {loaded ? 'This list may be out of date.' : 'Could not load VMs and the rest. Only pages are found.'}
            <Button size="small" className="shrink-0" onClick={onRetry}>Try again</Button>
          </p>
        ) : !loaded ? <p className="border-t border-gray-800 px-4 py-2 text-xs text-gray-400">Loading VMs and the rest…</p>
          : <p className="border-t border-gray-800 px-4 py-2 text-xs text-gray-400 pointer-coarse:hidden">↑ ↓ to choose, Enter to open, Esc to close</p>}
        <Announcement text={!typed ? '' : count ? `${count} result${count === 1 ? '' : 's'}, ${flat[current].title}, ${flat[current].detail.map((piece) => piece.text).join(', ')}` : loaded ? 'Nothing found' : ''} />
      </div>
    </div>
  );
}
