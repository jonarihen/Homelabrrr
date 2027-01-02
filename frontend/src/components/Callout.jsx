const TONES = { info: 'border-l-gray-500', ok: 'border-l-green-500', warning: 'border-l-yellow-500', danger: 'border-l-red-500' };

/** Something to know before going on, with a line in the colour of how much it matters. */
export default function Callout({ tone = 'info', title, actions, className = '', children, ...props }) {
  return (
    <div {...props} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border border-l-2 border-gray-800 bg-gray-900 px-4 py-3 text-[13px] ${TONES[tone]} ${className}`}>
      <div className="min-w-0 flex-1 basis-60 break-words text-gray-400">
        {title && <p className="font-medium text-gray-100">{title}</p>}
        {children && <div className={title ? 'mt-0.5' : ''}>{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Nothing here yet: what will be, and how to get the first one. */
export function Empty({ title, action, className = '', children }) {
  return (
    <div className={`border border-gray-800 bg-gray-900 px-4 py-8 text-center ${className}`}>
      <p className="text-sm font-medium text-gray-100">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-[13px] text-gray-400">{children}</div>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** Grey shapes where the content is going to be. */
export function Loading({ label = 'Loading…', rows = 3, className = '' }) {
  return (
    <div role="status" className={`divide-y divide-gray-800 border border-gray-800 bg-gray-900 ${className}`}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="flex items-center justify-between gap-6 px-4 py-4 motion-safe:animate-pulse">
          <div className="h-3 w-40 max-w-[50%] bg-gray-700" /><div className="h-3 w-24 bg-gray-800" />
        </div>
      ))}
    </div>
  );
}
