import { Link } from 'react-router-dom';
import useDocumentTitle from '../hooks/useDocumentTitle.js';

// form: one form or a settings page. page: everything else. wide: maps and terminals.
const WIDTHS = { form: 'max-w-[48rem]', page: 'max-w-[76rem]', wide: '' };

/**
 * The frame of a page: title, one line about it, what you can do here, and the
 * tabs under it. Every page starts at the same edge. The shell (Layout.jsx)
 * gives the title the focus when the page opens.
 *
 * `status` stands next to the title, `facts` under it in place of `about`;
 * `back` is { to, label }. `name` is for the browser tab, if `title` is no text.
 */
export default function Page({ title, name = title, status, about, facts, actions, tabs, back, width = 'page', sticky = false, children }) {
  useDocumentTitle(typeof name === 'string' ? name : '');
  return (
    <div className={`px-4 pb-10 sm:px-6 lg:px-8 ${WIDTHS[width]}`}>
      <header className={`-mx-4 px-4 pt-5 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 lg:pt-6 ${tabs ? 'border-b border-gray-800' : ''} ${sticky ? 'z-20 bg-gray-950 lg:sticky lg:top-0' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 max-w-3xl items-start gap-2">
            {back && (
              <Link to={back.to} aria-label={`Back to ${back.label}`} title={`Back to ${back.label}`} className="-ml-2 flex h-7 w-7 shrink-0 items-center justify-center text-gray-400 hover:bg-gray-700 hover:text-white pointer-coarse:-my-2 pointer-coarse:h-11 pointer-coarse:w-11">
                <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
              </Link>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="min-w-0 break-words text-xl font-bold leading-7 text-gray-100">{title}</h1>
                {status}
              </div>
              {about && <p className="mt-1 text-sm text-gray-400">{about}</p>}
              {facts && <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-gray-400">{facts}</div>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 sm:ml-auto">{actions}</div>}
        </div>
        {tabs && <div className="mt-3">{tabs}</div>}
      </header>
      <div className="space-y-6 pt-5">{children}</div>
    </div>
  );
}
