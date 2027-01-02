// The building blocks of every page: a titled section, a bordered panel, rows with
// a control on the right, and buttons. What goes where: aaris-design-language.md.
import { Link } from 'react-router-dom';

export function Section({ id, title, about, actions, children }) {
  return (
    <section id={id} className="space-y-3">
      {(title || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-gray-100">{title}</h2>
            {about && <p className="mt-0.5 max-w-2xl text-xs text-gray-400">{about}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Panel({ title, about, actions, children, className = '' }) {
  return (
    <div className={`border border-gray-800 bg-gray-900 p-4 ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            {title && <h3 className="text-sm font-medium text-gray-100">{title}</h3>}
            {about && <p className="mt-0.5 max-w-2xl text-xs text-gray-400">{about}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export function Rows({ children, className = '' }) {
  return <div className={`divide-y divide-gray-800 border border-gray-800 bg-gray-900 ${className}`}>{children}</div>;
}

export function Row({ title, about, children }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3">
      <div className="min-w-0 max-w-2xl flex-1 basis-44">
        {title && <p className="break-words text-sm text-gray-100">{title}</p>}
        {about && <div className={`break-words text-xs text-gray-400 ${title ? 'mt-0.5' : ''}`}>{about}</div>}
      </div>
      {children && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** A label and its value, in a <dl>. `mono` for addresses, IDs and sizes. Nothing to say, nothing shown. */
export function Fact({ label, mono = false, children }) {
  if (children === null || children === undefined || children === '' || children === false) return null;
  return (
    <div className="flex justify-between gap-4 border-t border-gray-800 py-1.5 text-[13px] first:border-t-0">
      <dt className="shrink-0 text-gray-400">{label}</dt>
      <dd className={`min-w-0 break-words text-right text-gray-100 ${mono ? 'font-mono' : ''}`}>{children}</dd>
    </div>
  );
}

/** A name that leads to the thing itself: an owner, a VM, a network. */
export function TextLink({ className = '', ...props }) {
  return <Link {...props} className={`text-orange-400 underline-offset-2 hover:underline ${className}`} />;
}

/** The same look for something that happens here, in a line of text: copy, show more. */
export function TextButton({ className = '', ...props }) {
  return <button type="button" {...props} className={`text-orange-400 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:no-underline ${className}`} />;
}

// On a filled button the orange ring would not be seen. The ! is for index.css, whose ring would win otherwise.
const KINDS = {
  plain: 'border border-gray-700 text-gray-100 hover:bg-gray-700',
  primary: 'border border-orange-600 bg-orange-600 font-medium text-gray-950 hover:border-orange-500 hover:bg-orange-500 focus-visible:outline-gray-100! focus-visible:outline-offset-2!',
  danger: 'border border-red-500/70 text-red-400 hover:bg-red-500/15',
  // Only in the dialog that asks whether to go on.
  destroy: 'border border-red-500 bg-red-500 font-medium text-gray-950 hover:bg-red-400 focus-visible:outline-gray-100! focus-visible:outline-offset-2!',
  quiet: 'border border-transparent text-gray-400 hover:bg-gray-700 hover:text-white',
};
const SIZES = {
  normal: 'min-h-9 px-3.5 py-1.5 text-sm',
  small: 'min-h-7 px-2.5 py-1 text-[13px]',
};
/** The look of a button, for what opens a menu. */
export const buttonLook = ({ kind = 'plain', size = 'normal', className = '' } = {}) => `inline-flex items-center justify-center gap-2 text-center leading-tight transition-colors pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${kind === 'primary' ? 'disabled:hover:bg-orange-600' : ''} ${SIZES[size]} ${KINDS[kind]} ${className}`;

/**
 * A button, or a link that looks like one with `to` (a page of the portal) or
 * `href`. One primary button per view, and it is the only thing filled with orange.
 * `busy` while its request is running: it cannot be pressed twice.
 */
export function Button({ kind = 'plain', size = 'normal', className = '', busy = false, disabled, to, href, children, ...props }) {
  const look = buttonLook({ kind, size, className });
  const content = <>{busy && <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />}{children}</>;
  if (to) return <Link to={to} {...props} className={look}>{content}</Link>;
  if (href) return <a href={href} {...props} className={look}>{content}</a>;
  return <button type="button" {...props} disabled={disabled || busy} aria-busy={busy || undefined} className={look}>{content}</button>;
}

/** A button with an icon only. `label` says what it does, also as a tooltip. */
export function IconButton({ label, icon, className = '', kind = 'quiet', ...props }) {
  return (
    <button type="button" aria-label={label} title={label} {...props} className={`inline-flex h-9 w-9 shrink-0 items-center justify-center transition-colors pointer-coarse:h-11 pointer-coarse:w-11 disabled:cursor-not-allowed disabled:opacity-50 ${KINDS[kind]} ${className}`}>
      <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={icon} /></svg>
    </button>
  );
}
