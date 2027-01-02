import Meter from './Meter.jsx';

/** One figure in a tile: what it is, the value, and what it is measured against. `percent` adds a bar. */
export default function Stat({ label, value, hint, percent, children }) {
  return (
    <div className="border border-gray-800 bg-gray-900 p-4">
      <p className="text-xs text-gray-400">{label}</p>
      <p className="mt-1 break-words font-mono text-xl font-semibold text-gray-100">{value}</p>
      {hint !== undefined && <p className="mt-0.5 min-h-4 text-xs text-gray-400">{hint}</p>}
      {percent !== undefined && <Meter percent={percent} className="mt-3" />}
      {children}
    </div>
  );
}
