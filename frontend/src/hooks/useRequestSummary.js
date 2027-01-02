import { useEffect, useState } from 'react';
import api from '../api.js';
import { useAuth } from '../contexts/AuthContext.jsx';

// Requests waiting for this person's answer, and news for them. Shared by the menu
// and the overview, and asked for at most once a minute: the menu is built anew on
// every page.
const MAX_AGE = 60_000;
const NOTHING = { waiting: [], news: [] };
let cache = null; // { userId, at, promise }
const listeners = new Set();

function load(userId) {
  if (cache?.userId !== userId || Date.now() - cache.at >= MAX_AGE) {
    cache = {
      userId, at: Date.now(),
      promise: api.get('/requests/summary').then(({ data }) => ({ waiting: data?.waiting || [], news: data?.news || [] }), () => NOTHING),
    };
  }
  return cache.promise;
}

/** Call after answering, asking or dismissing something. */
export function refreshRequests() {
  cache = null;
  listeners.forEach((refetch) => refetch());
}

export default function useRequestSummary() {
  const { user } = useAuth();
  // Before 2FA is set up everything but the account page is refused.
  const userId = user && !user.twoFactorSetupRequired && !(user.require2fa && !user.twoFactorEnabled) ? user.id ?? null : null;
  const [answer, setAnswer] = useState({ userId: null, ...NOTHING });

  useEffect(() => {
    if (userId === null) return undefined;
    let current = true;
    const refetch = () => load(userId).then((data) => { if (current) setAnswer({ userId, ...data }); });
    refetch();
    listeners.add(refetch);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refetch(); }, MAX_AGE);
    return () => { current = false; listeners.delete(refetch); clearInterval(timer); };
  }, [userId]);

  return answer.userId === userId ? answer : NOTHING;
}
