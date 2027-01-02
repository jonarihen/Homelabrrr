import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';

const tab = (on) => `inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 py-2 text-sm transition-colors pointer-coarse:min-h-11 ${on ? 'border-orange-600 text-gray-100' : 'border-transparent text-gray-400 hover:text-gray-100'}`;
const Count = ({ n }) => (n === undefined || n === null ? null : <span className="font-mono text-xs text-gray-400">{n}</span>);

/**
 * The parts of a page, in a line under its title. `items` are { to, label, end,
 * count } for parts with an address of their own, which most should have, so that
 * a link and the back button lead there. Without an address they are { id, label,
 * count }, with `value` and `onChange`, and the parts are `<div role="tabpanel">`.
 */
export default function Tabs({ label, items, value, onChange }) {
  const ref = useRef(null);
  const { pathname } = useLocation();
  const counts = items.map((item) => item.count).join();
  // On a phone the row scrolls; the open tab must not be out of sight, also when a count arrives later.
  // Only the row moves: scrollIntoView would take the page along, away from a list further down.
  useEffect(() => {
    const open = ref.current?.querySelector('[aria-current=page], [aria-selected=true]');
    if (!open) return;
    const [row, box] = [ref.current.getBoundingClientRect(), open.getBoundingClientRect()];
    ref.current.scrollLeft += box.left + box.width / 2 - row.left - row.width / 2;
  }, [value, pathname, counts]);

  const onKeyDown = (event) => {
    const at = items.findIndex((item) => item.id === value);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const { id } = items[(next + items.length) % items.length];
    onChange(id);
    ref.current.querySelector(`[data-tab="${CSS.escape(id)}"]`)?.focus();
  };

  if (!onChange) {
    return (
      <nav ref={ref} aria-label={label} className="-mb-px flex gap-x-5 overflow-x-auto">
        {items.map((item) => <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => tab(isActive)}>{item.label}<Count n={item.count} /></NavLink>)}
      </nav>
    );
  }
  return (
    <div ref={ref} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="-mb-px flex gap-x-5 overflow-x-auto">
      {items.map((item) => (
        <button key={item.id} type="button" role="tab" data-tab={item.id} aria-selected={value === item.id} tabIndex={value === item.id ? 0 : -1} onClick={() => onChange(item.id)} className={tab(value === item.id)}>
          {item.label}<Count n={item.count} />
        </button>
      ))}
    </div>
  );
}

/**
 * Two to four views of the same thing, such as a filter: [{ value, label, count, hint }].
 * With a list as `value` several can be on, such as the days of a week; `onChange`
 * then says which one was pressed.
 */
export function Segmented({ label, options, value, onChange, className = '' }) {
  const on = (option) => (Array.isArray(value) ? value.includes(option.value) : value === option.value);
  return (
    <div role="group" aria-label={label} className={`inline-flex border border-gray-700 ${className}`}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={on(option)} title={option.hint} onClick={() => onChange(option.value)}
          className={`inline-flex min-h-8 items-center justify-center gap-1.5 border-l border-gray-700 px-3 text-[13px] transition-colors first:border-l-0 pointer-coarse:min-h-11 ${on(option) ? 'bg-gray-700 text-gray-100' : 'text-gray-400 hover:text-gray-100'}`}>
          {option.label}<Count n={option.count} />
        </button>
      ))}
    </div>
  );
}
