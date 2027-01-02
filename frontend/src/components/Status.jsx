const LIGHTS = { ok: 'bg-green-500', busy: 'bg-orange-600 motion-safe:animate-pulse', warning: 'bg-yellow-500', danger: 'bg-red-500', off: 'bg-gray-500' };
const WORDS = { ok: 'text-green-400', busy: 'text-orange-400', warning: 'text-yellow-400', danger: 'text-red-400', off: 'text-gray-400' };

/** A square light and a word, never the light alone. Green runs, amber wants a look, red is broken, grey is off. */
export default function Status({ tone = 'off', className = '', children }) {
  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap text-[13px] font-medium ${WORDS[tone]} ${className}`}>
      <span aria-hidden="true" className={`h-2 w-2 shrink-0 ${LIGHTS[tone]}`} />{children}
    </span>
  );
}

/** A short fact in an outlined box: LXC, 2FA, template. */
export function Tag({ tone, className = '', children, ...props }) {
  return <span {...props} className={`inline-flex items-center whitespace-nowrap border px-1.5 text-xs leading-5 ${tone ? `border-current ${WORDS[tone]}` : 'border-gray-700 text-gray-400'} ${className}`}>{children}</span>;
}
