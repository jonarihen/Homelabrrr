import { Link } from 'react-router-dom';

// The building blocks of the VM page, the account page and other settings, so they
// look alike: a titled section, a bordered panel, and rows with a control on the right.

export function Section({ id, title, about, actions, children }) {
  return (
    <section id={id} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="aaris-display text-sm text-gray-100">{title}</h2>
          {about && <p className="mt-1.5 max-w-2xl text-xs text-gray-400">{about}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function Panel({ title, children, className = '' }) {
  return (
    <div className={`border border-gray-800 bg-gray-900 p-4 ${className}`}>
      {title && <h3 className="mb-2 text-sm font-medium text-gray-100">{title}</h3>}
      {children}
    </div>
  );
}

export function Rows({ children }) {
  return <div className="divide-y divide-gray-800 border border-gray-800 bg-gray-900">{children}</div>;
}

export function Row({ title, about, children }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3">
      <div className="min-w-0 max-w-2xl flex-1 basis-44">
        {title && <p className="text-sm text-gray-100">{title}</p>}
        {about && <div className={`text-xs text-gray-400 ${title ? 'mt-0.5' : ''}`}>{about}</div>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Fact({ label, children }) {
  if (children === null || children === undefined || children === '' || children === false) return null;
  return (
    <div className="flex justify-between gap-4 border-t border-gray-800 py-1.5 text-xs first:border-t-0">
      <dt className="shrink-0 text-gray-400">{label}</dt>
      <dd className="min-w-0 break-words text-right text-gray-100">{children}</dd>
    </div>
  );
}

/** A name that leads to the thing itself: an owner, a VM, a network. */
export function TextLink({ className = '', ...props }) {
  return <Link {...props} className={`text-orange-400 underline-offset-2 hover:underline ${className}`} />;
}

const BUTTONS = {
  plain: 'border border-gray-700 text-gray-200 hover:border-orange-600 hover:text-white disabled:hover:border-gray-700',
  primary: 'btn-primary font-medium',
  danger: 'border border-red-700/60 text-red-400 hover:bg-red-900/30 disabled:hover:bg-transparent',
};

export function Button({ kind = 'plain', className = '', ...props }) {
  return <button type="button" {...props} className={`px-3 py-1.5 text-xs pointer-coarse:min-h-10 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${BUTTONS[kind]} ${className}`} />;
}
