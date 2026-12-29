import { useEffect, useId, useRef, useState } from 'react';

// A button that opens a list of actions (ARIA menu button pattern). `items` is
// a list of { label, icon, onSelect, disabled, hint, danger } with null for a
// separator; `hint` is a second line, e.g. why an entry is unavailable.
export default function ActionMenu({ label, icon, items, className }) {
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
        <svg aria-hidden="true" className={`w-3 h-3 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-label={label} className="absolute right-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-3rem)] border border-gray-700 bg-gray-900 py-1">
          {items.map((item, index) => (item === null
            ? <div key={`separator-${index}`} role="separator" className="my-1 border-t border-gray-800" />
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
                className={`flex w-full items-start gap-2.5 px-3 py-2 text-left text-xs outline-none transition-colors ${
                  item.disabled ? 'cursor-not-allowed text-gray-500 focus:bg-gray-800'
                    : item.danger ? 'text-red-400 hover:bg-red-900/20 focus:bg-red-900/20'
                      : 'text-gray-200 hover:bg-gray-800 hover:text-white focus:bg-gray-800 focus:text-white'
                }`}
              >
                <svg aria-hidden="true" className="mt-px w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
                </svg>
                <span className="min-w-0">
                  <span className="block font-medium">{item.label}</span>
                  {item.hint && <span className="mt-0.5 block text-[11px] text-gray-500">{item.hint}</span>}
                </span>
              </button>
            )))}
        </div>
      )}
    </div>
  );
}
