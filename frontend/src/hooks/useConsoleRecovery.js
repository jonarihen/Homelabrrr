import { useEffect, useEffectEvent, useRef } from 'react';
import { CONNECTION_LOST, isConnected } from '../utils/consoleStatus.js';

const DELAYS_MS = [0, 1000, 2000, 5000, 10_000, 20_000, 30_000];

/**
 * Pick a console up again after its connection broke off, for as long as the
 * portal keeps the shells. A phone that is put away stops everything, so nothing
 * is tried while the page is hidden or offline; coming back tries at once, and
 * also asks whether a connection that still looks open really is.
 */
export default function useConsoleRecovery({ connection, status, reconnecting, reconnect }) {
  const tries = useRef(0);
  const again = useEffectEvent(reconnect);

  useEffect(() => {
    if (!connection || !isConnected(status)) return undefined;
    tries.current = 0;
    return onReturn(() => connection.check());
  }, [connection, status]);

  useEffect(() => {
    if (status !== CONNECTION_LOST || reconnecting) return undefined;
    const attempt = () => {
      if (document.hidden || !navigator.onLine) return;
      tries.current += 1;
      again();
    };
    const timer = setTimeout(attempt, DELAYS_MS[Math.min(tries.current, DELAYS_MS.length - 1)]);
    const undo = onReturn(() => { tries.current = 0; attempt(); });
    return () => { clearTimeout(timer); undo(); };
  }, [connection, status, reconnecting]);
}

function onReturn(action) {
  const shown = () => { if (!document.hidden) action(); };
  document.addEventListener('visibilitychange', shown);
  window.addEventListener('online', shown);
  return () => { document.removeEventListener('visibilitychange', shown); window.removeEventListener('online', shown); };
}
