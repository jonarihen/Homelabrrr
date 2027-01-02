import { useId } from 'react';

const COLORS = { ok: 'bg-gray-300', warning: 'bg-yellow-500', danger: 'bg-red-500' };

/** How full something is: a thin bar with its value in words. Amber from 75 %, red from 90 %. */
export default function Meter({ label, percent, text, warn = 75, danger = 90, className = '' }) {
  const id = useId();
  const known = Number.isFinite(percent);
  const width = known ? Math.min(100, Math.max(0, percent)) : 0;
  const tone = !known || percent < warn ? 'ok' : percent < danger ? 'warning' : 'danger';
  return (
    <div className={className}>
      {(label || text) && (
        <div className="mb-1 flex items-baseline justify-between gap-3 text-xs">
          <span id={id} className="min-w-0 text-gray-400">{label}</span>
          <span className="shrink-0 font-mono text-gray-100">{text ?? (known ? `${Math.round(percent)}%` : '—')}</span>
        </div>
      )}
      <div role="meter" aria-labelledby={label ? id : undefined} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)} aria-valuetext={typeof text === 'string' ? text : undefined} className="h-1 bg-gray-700">
        <div className={`h-full ${COLORS[tone]}`} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}
