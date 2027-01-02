import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';

// States that can change without anyone touching the portal, and how often to
// look: the agent answering after an install or a reboot, or going quiet.
const RECHECK_MS = { running: 60_000, starting: 15_000, not_responding: 30_000, restart_required: 30_000 };

// The VM's guest agent as GET .../guest-agent reports it: null while loading or
// when it could not be read (`error` then says why).
export default function useGuestAgent(node, vmid, vmStatus) {
  const [agent, setAgent] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((n) => n + 1), []);

  useEffect(() => { setAgent(null); setError(null); }, [node, vmid]);

  const recheck = RECHECK_MS[agent?.state];
  useEffect(() => {
    if (!vmStatus) return undefined;
    let cancelled = false;
    api.get(`/vms/${node}/${vmid}/guest-agent`)
      .then((r) => { if (!cancelled) { setAgent(r.data?.state ? r.data : null); setError(null); } })
      .catch((err) => { if (!cancelled) setError(err); });
    return () => { cancelled = true; };
  }, [node, vmid, vmStatus, version]);

  useEffect(() => {
    if (!recheck) return undefined;
    const timer = setInterval(() => { if (!document.hidden) reload(); }, recheck);
    return () => clearInterval(timer);
  }, [recheck, reload]);

  return { agent, error, reload };
}
