import { useId } from 'react';

/** A titled part of the form. */
export function Group({ title, about, children }) {
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="float-left w-full text-sm font-medium text-gray-100">{title}{about && <span className="mt-0.5 block text-xs font-normal text-gray-400">{about}</span>}</legend>
      <div className="clear-both space-y-3">{children}</div>
    </fieldset>
  );
}

/** A choice with its explanation; the whole row is the target. `plain` is a row of a bordered list. */
export function Check({ title, about, checked, onChange, disabled = false, plain = false }) {
  return (
    <label className={`flex items-start gap-3 px-3 py-2.5 ${plain ? '' : 'border border-gray-800'} ${disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-gray-800'}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-orange-600" />
      <span className="min-w-0">
        <span className={`block break-words text-sm ${disabled ? 'text-gray-400' : 'text-gray-100'}`}>{title}</span>
        {about && <span className="mt-0.5 block text-xs text-gray-400">{about}</span>}
      </span>
    </label>
  );
}

export function TextField({ label, hint, value, onChange, mono = false, action, ...props }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-xs text-gray-400">{label}</label>
      <div className="flex gap-2">
        <input id={id} type="text" {...props} aria-describedby={hint ? `${id}-hint` : undefined} value={value} onChange={(event) => onChange(event.target.value)} className={`input min-w-0 ${mono ? 'font-mono' : ''}`} />
        {action}
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-xs text-gray-400">{hint}</p>}
    </div>
  );
}
