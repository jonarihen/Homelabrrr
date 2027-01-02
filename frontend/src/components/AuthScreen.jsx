import useDocumentTitle from '../hooks/useDocumentTitle.js';
import { Panel } from './sections.jsx';

/** The frame of what people see before they are signed in: signing in, and accepting an invite. */
export default function AuthScreen({ title, about, children }) {
  useDocumentTitle(title);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center border border-orange-600 text-orange-600">
            <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M2 3h20v14H2zM8 21h8M12 17v4" /></svg>
          </span>
          <span className="text-[15px] font-bold text-gray-100">Homelabrrr</span>
        </div>
        <h1 className="text-xl font-bold leading-7 text-gray-100">{title}</h1>
        {about && <p className="mt-1 text-sm text-gray-400">{about}</p>}
        <Panel className="mt-4">{children}</Panel>
      </div>
    </main>
  );
}
