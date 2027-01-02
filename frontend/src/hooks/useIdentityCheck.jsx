import { useState } from 'react';
import api from '../api.js';
import RecentReauthDialog from '../components/account/RecentReauthDialog.jsx';

const NEEDED = 'REAUTHENTICATION_REQUIRED';

/**
 * Runs requests that may need a recent password and code. When the server asks
 * for them, the work waits for the dialog and then runs again from the start.
 *
 *   const { run, busy, dialog } = useIdentityCheck();
 *   run('save', () => api.post(…), { done: () => …, failed: (err) => … });
 *
 * Render `dialog` last, so that it lies over a form that is open. `busy` is the
 * key of what is running. `done` runs after the work, also when it had to wait,
 * so what follows belongs there and not behind the call.
 */
export default function useIdentityCheck() {
  const [busy, setBusy] = useState('');
  const [waiting, setWaiting] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  const run = async (key, work, { done, failed } = {}) => {
    setBusy(key);
    try { await done?.(await work()); return true; }
    catch (err) {
      if (err.response?.data?.code === NEEDED) { setWaiting({ key, work, done, failed }); setError(''); }
      else failed?.(err);
      return false;
    } finally { setBusy(''); }
  };

  const confirm = async (credentials) => {
    setChecking(true);
    try { await api.post('/auth/reauthenticate', credentials); }
    catch (err) { setError(err.response?.data?.error || 'That did not match. Try again.'); return false; }
    finally { setChecking(false); }
    const { key, work, ...then } = waiting;
    setWaiting(null);
    await run(key, work, then);
    return true;
  };

  return { run, busy, dialog: <RecentReauthDialog open={!!waiting} busy={checking} error={error} onCancel={() => setWaiting(null)} onConfirm={confirm} /> };
}
