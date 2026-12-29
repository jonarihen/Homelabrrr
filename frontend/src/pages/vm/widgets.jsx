// ── Sub-components ───────────────────────────────────────────────────────────

export function StatCard({ label, value, hint, icon, accent = 'blue' }) {
  const accents = {
    blue: 'text-blue-400', cyan: 'text-cyan-400', green: 'text-green-400',
    red: 'text-red-400', purple: 'text-purple-400', yellow: 'text-yellow-400',
  };
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
      <div className={`${accents[accent]} mb-2 opacity-60`}>{icon}</div>
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-lg text-white font-bold mt-0.5 font-mono">{value}</p>
      {hint && <p className="mt-0.5 font-mono text-[11px] text-gray-400">{hint}</p>}
    </div>
  );
}

export function SectionLabel({ icon, text }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-gray-500 uppercase tracking-wider font-medium mr-1">
      {icon}{text}
    </span>
  );
}

export function Divider() {
  return <div className="w-px h-7 bg-gray-700/50 mx-1 max-sm:hidden" />;
}

export function ActionBtn({ children, color, onClick, disabled, icon, title }) {
  const styles = {
    green:  'bg-green-600/15 text-green-400 hover:bg-green-600/25 ring-green-500/20',
    red:    'bg-red-600/15 text-red-400 hover:bg-red-600/25 ring-red-500/20',
    yellow: 'bg-yellow-600/15 text-yellow-400 hover:bg-yellow-600/25 ring-yellow-500/20',
    orange: 'bg-orange-600/15 text-orange-400 hover:bg-orange-600/25 ring-orange-500/20',
    blue:   'bg-blue-600/15 text-blue-400 hover:bg-blue-600/25 ring-blue-500/20',
    gray:   'bg-gray-600/15 text-gray-300 hover:bg-gray-600/25 ring-gray-500/20',
  };
  const btn = (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium ring-1 transition-all disabled:opacity-40 ${styles[color] || styles.gray}`}
    >
      {icon}{children}
    </button>
  );
  // Disabled buttons don't fire hover, so the tooltip lives on a wrapper.
  return title ? <span title={title} className="inline-flex">{btn}<span className="sr-only">{title}</span></span> : btn;
}

// The small "new tab" half beside a console button.
export function NewTabBtn({ label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex items-center px-2 text-blue-400 bg-blue-600/15 ring-1 ring-blue-500/20 hover:bg-blue-600/25 transition-all"
    >
      <svg aria-hidden="true" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" /></svg>
    </button>
  );
}

export function InputField({ label, value, onChange, placeholder, type = 'text' }) {
  return (
    <div>
      <label className="block text-xs text-gray-500 mb-1.5 font-medium">{label}</label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-gray-800 border border-gray-700/50 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 transition-all"
      />
    </div>
  );
}
