import { useEffect, useId, useRef, useState } from 'react';
import { buttonLook } from './sections.jsx';

// A button that opens a list of actions (ARIA menu button pattern). `items` is
// a list of { label, icon, onSelect, disabled, hint, danger } with null for a
// separator; `hint` is a second line, e.g. why an entry is unavailable. `name`
// names the menu when `label` is not plain text.
export default function ActionMenu({ label, icon, items, size, className = buttonLook({ size }), name = label, caret = true }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  const entries = () => Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') || []);
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    // In a list that scrolls, a menu near the end opens below what can be seen.
    menuRef.current.scrollIntoView({ block: 'nearest' });
    entries()[0]?.focus();
    const outside = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const onKeyDown = (e) => {
    if (!open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') { close(false); return; }
    const list = entries();
    const at = list.indexOf(document.activeElement);
    const next = { ArrowDown: (at + 1) % list.length, ArrowUp: (at - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    list[next]?.focus();
  };

  return (
    <div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={className}
      >
        {icon}{label}
        {caret && <svg aria-hidden="true" className={`w-3 h-3 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
        </svg>}
      </button>
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-label={name} className="absolute right-0 top-full z-30 mt-1 max-h-[calc(100dvh-5rem)] w-64 max-w-[calc(100vw-3rem)] overflow-y-auto border border-gray-700 bg-gray-800 py-1 pointer-coarse:w-72">
          {items.map((item, index) => (item === null
            ? <div key={`separator-${index}`} role="separator" className="my-1 border-t border-gray-700" />
            : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                // Stays focusable so the hint explaining it can be reached by keyboard.
                aria-disabled={item.disabled || undefined}
                onClick={() => {
                  if (item.disabled) return;
                  close();
                  item.onSelect();
                }}
                className={`flex w-full items-start gap-2.5 px-3 py-2 text-left text-[13px] outline-none transition-colors pointer-coarse:min-h-11 pointer-coarse:items-center pointer-coarse:text-sm ${
                  item.disabled ? 'cursor-not-allowed text-gray-500 focus:bg-gray-700'
                    : item.danger ? 'text-red-400 hover:bg-red-500/15 focus:bg-red-500/15'
                      : 'text-gray-100 hover:bg-gray-700 focus:bg-gray-700'
                }`}
              >
                <svg aria-hidden="true" className="mt-px w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
                </svg>
                <span className="min-w-0">
                  <span className="block font-medium">{item.label}</span>
                  {item.hint && <span className="mt-0.5 block text-xs text-gray-400">{item.hint}</span>}
                </span>
              </button>
            )))}
        </div>
      )}
    </div>
  );
}

/** The same behind three dots, for a phone's toolbar. `small` fits a row of a list, and grows for fingers. */
export function MoreMenu({ items, name = 'More actions', small = false }) {
  return (
    <ActionMenu
      label={<span className="sr-only">{name}</span>} name={name} caret={false} items={items}
      icon={<svg aria-hidden="true" className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" /></svg>}
      className={`flex shrink-0 items-center justify-center active:bg-gray-800 ${small ? 'h-9 w-10 text-gray-400 hover:text-white pointer-coarse:h-12 pointer-coarse:w-12' : 'h-11 w-11 text-gray-300'}`}
    />
  );
}
