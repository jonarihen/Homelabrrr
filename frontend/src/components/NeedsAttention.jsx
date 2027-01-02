import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api.js';
import { useToast } from '../contexts/FeedbackContext.jsx';
import { checkedAgo, describeProblem } from '../utils/attention.js';
import { Button, Row, Rows, Section } from './sections.jsx';

const SHOWN = 5;
const linkStyle = 'flex items-center border border-gray-700 px-3 py-1.5 text-xs text-gray-200 pointer-coarse:min-h-10 transition-colors hover:border-orange-600 hover:text-white';

/** One problem as a row: a light, what is wrong, what to do, and the way there. */
export function ProblemRow({ problem, name, base, children }) {
  const { text, next, tab, link } = describeProblem(problem);
  return (
    <Row
      title={<span className="flex items-baseline gap-2.5">
        <span aria-hidden="true" className={`h-2 w-2 shrink-0 ${problem.urgent ? 'bg-red-500' : 'bg-amber-400'}`} />
        <span className="min-w-0 wrap-anywhere">{name && <Link to={base} className="font-medium text-white hover:text-orange-400">{name}</Link>}{name && ': '}{text}</span>
      </span>}
      about={<span className="block pl-4.5">{next}</span>}
    >
      {children}
      {(name || tab) && <Link to={tab ? `${base}/${tab}` : base} aria-label={name ? `${link}: ${name}` : undefined} className={linkStyle}>{link}</Link>}
    </Row>
  );
}

// The overview's list of what somebody should look at. Takes no room when all is well.
export default function NeedsAttention() {
  const toast = useToast();
  const [state, setState] = useState({ items: [], checkedAt: null });
  const [all, setAll] = useState(false);
  const load = useCallback(() => api.get('/vms/attention').then((r) => setState({ items: r.data?.items || [], checkedAt: r.data?.checkedAt })).catch(() => {}), []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const items = state.items.filter((item) => describeProblem(item));
  if (!items.length) return null;

  const noBackupNeeded = async ({ nodeRef, vmid, name }) => {
    try {
      await api.put(`/vms/${nodeRef}/${vmid}/backup-reminder`, { enabled: false });
      toast.success(`No more reminders about backups of ${name}. You can switch them on again on its Backups tab.`);
      await load();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not change this'); }
  };

  return (
    <div className="mb-5">
      <Section title="Needs attention" about={state.checkedAt ? checkedAgo(state.checkedAt) : undefined}
        actions={items.length > SHOWN && <Button aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${items.length}`}</Button>}>
        <Rows>
          {(all ? items : items.slice(0, SHOWN)).map((item) => (
            <ProblemRow key={`${item.nodeRef}/${item.vmid}/${item.kind}`} problem={item} name={item.name} base={`/vm/${item.nodeRef}/${item.vmid}`}>
              {item.kind === 'backup' && <Button onClick={() => noBackupNeeded(item)} aria-label={`No backup needed: ${item.name}`}>No backup needed</Button>}
            </ProblemRow>
          ))}
        </Rows>
      </Section>
    </div>
  );
}
