import { useCallback, useEffect, useRef, useState } from 'react';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';

function ago(at) {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}
const describe = (session, openHere) => [
  `${session.windows} window${session.windows === 1 ? '' : 's'}`,
  session.command,
  `active ${ago(session.activeAt)}`,
  session.attached > (openHere ? 1 : 0) ? 'open elsewhere' : '',
].filter(Boolean).join(', ');

// Browse, open, create and end the tmux sessions on the VM. Sessions keep
// running when the console closes; opening one only attaches to it.
export function TmuxSessions({ connection, sessions, onSessions, openIds, onOpen, full }) {
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ask = useCallback(async (action, params) => {
    setBusy(true);
    setError('');
    try {
      const reply = await connection.tmux(action, params);
      onSessions(reply);
      return reply;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }, [connection, onSessions]);
  useEffect(() => {
    const timer = setTimeout(() => ask('list')); // the server answers one request at a time
    return () => clearTimeout(timer);
  }, [ask]);

  const create = async (event) => {
    event.preventDefault();
    const reply = await ask('create', { name: name.trim() });
    const made = reply?.sessions.find((session) => session.id === reply.created);
    if (made) onOpen(made);
  };
  const end = async (session) => {
    if (!await confirm({ title: `End "${session.name}"?`, message: `This stops the session and everything running in it (${session.command}).`, confirmLabel: 'End session', danger: true })) return;
    ask('kill', { session: session.id });
  };

  return (
    <>
      <p className="border-b border-gray-800 px-3 py-2 text-xs text-gray-400 pointer-coarse:px-5">Sessions keep running on the VM when you close the console.</p>
      <ul className="max-h-72 overflow-y-auto py-1">
        {sessions.length === 0 && <li className="px-3 py-3 text-xs text-gray-400 pointer-coarse:px-5">{busy ? 'Looking for sessions…' : 'No sessions yet. Create one below.'}</li>}
        {sessions.map((session) => (
          <li key={session.id} className="group flex items-center hover:bg-gray-800">
            <button type="button" disabled={full && !openIds.includes(session.id)} onClick={() => onOpen(session)} className="min-w-0 flex-1 px-3 py-2 text-left pointer-coarse:px-5 pointer-coarse:py-3">
              <span className="flex items-center gap-2 text-sm text-gray-100">
                <span className="truncate">{session.name}</span>
                {openIds.includes(session.id) && <span className="shrink-0 font-mono text-[10px] uppercase tracking-wide text-orange-400">open here</span>}
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-gray-400">{describe(session, openIds.includes(session.id))}</span>
            </button>
            <button type="button" onClick={() => end(session)} aria-label={`End session ${session.name}`} title="End session" className="mr-1.5 p-1.5 text-gray-500 hover:text-red-400 focus-visible:text-red-400 pointer-coarse:p-4">
              <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13" /></svg>
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="border-t border-gray-800 px-3 py-2 text-xs text-red-400">{error}</p>}
      <form onSubmit={create} className="flex gap-2 border-t border-gray-800 p-2 pointer-coarse:p-4">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="New session name" aria-label="New session name" maxLength={50} autoComplete="off" autoCapitalize="none" className="input min-w-0 flex-1 !py-1.5 !text-xs" />
        <button type="submit" disabled={busy || full || !name.trim()} className="btn-primary px-3 text-xs font-medium">Create</button>
      </form>
    </>
  );
}

// The same as a menu in the toolbar.
export default function TmuxMenu({ onOpen, ...list }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const { sessions } = list;

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!rootRef.current?.contains(event.target) && !event.target.closest?.('[role="dialog"]')) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div ref={rootRef} className="@xl:relative" onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); } }}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="tmux sessions on this VM"
        className={`flex h-7 items-center gap-1.5 px-2 text-xs transition-colors ${open ? 'bg-gray-800 text-white' : 'text-gray-400 hover:bg-gray-800 hover:text-white'}`}
      >
        <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4 5h16v14H4zM12 5v14M12 12h8" /></svg>
        tmux{sessions.length ? <span className="font-mono text-[11px] text-gray-400">{sessions.length}</span> : null}
      </button>
      {open && (
        <div role="group" aria-label="tmux sessions" className="absolute right-0 top-full z-20 mt-1 w-80 border @max-xl:inset-x-1 @max-xl:w-auto border-gray-700 bg-gray-900 text-left">
          <TmuxSessions {...list} onOpen={(session) => { setOpen(false); onOpen(session); }} />
        </div>
      )}
    </div>
  );
}
