import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router-dom';
import { useConfirm } from '../contexts/FeedbackContext.jsx';

/** The question about a file in the editor of the file browser. */
export const UNSAVED_FILE = { title: 'Close without saving?', message: 'The file you are editing has changes that are not saved yet.', confirmLabel: 'Discard changes', danger: true };
/** The question about a console with shells that would end with the page. */
export const CLOSE_CONSOLE = { title: 'Close this console?', message: 'Its shells will close. tmux sessions keep running on the server.', confirmLabel: 'Close console' };

// Guards a dirty draft against being silently discarded: in-app navigation
// (links, the browser Back button) asks for confirmation through the router,
// and closing/reloading the tab triggers the browser's own prompt. `message` can
// also be all the options of the question. `keepsDraft(next, action)` lets a
// navigation pass; `action` is 'POP' for Back and Forward.
export default function useUnsavedChangesGuard(dirty, message = 'Discard unsaved changes?', keepsDraft) {
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => (
    dirty && currentLocation.pathname !== nextLocation.pathname && !keepsDraft?.(nextLocation, historyAction)
  ));

  const confirm = useConfirm();
  const asking = useRef(false);
  useEffect(() => {
    // The blocker object is recreated on re-render; ask once per blocked navigation.
    if (blocker.state !== 'blocked' || asking.current) return;
    asking.current = true;
    confirm(typeof message === 'string' ? { message, confirmLabel: 'Discard', danger: true } : message).then((ok) => {
      asking.current = false;
      if (ok) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker, message, confirm]);

  useUnloadGuard(dirty);
}

export function useUnloadGuard(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
}
