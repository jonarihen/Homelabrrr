/** Something most people skip: a line to press, and what unfolds under it. For the numbers behind a chart and for rare settings. `onOpen` runs each time it unfolds. */
export default function Fold({ title, count, className = '', onOpen, children }) {
  return (
    <details className={`group ${className}`} onToggle={(event) => { if (event.target === event.currentTarget && event.currentTarget.open) onOpen?.(); }}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-2 py-1 text-[13px] text-gray-400 hover:text-gray-100 [&::-webkit-details-marker]:hidden">
        <svg aria-hidden="true" className="h-3 w-3 shrink-0 group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" /></svg>
        {title}{count !== undefined && <span className="font-mono text-xs">{count}</span>}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}
