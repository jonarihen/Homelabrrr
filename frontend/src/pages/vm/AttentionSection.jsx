import { useEffect, useState } from 'react';
import api from '../../api.js';
import { ProblemRow } from '../../components/NeedsAttention.jsx';
import { Button, Rows } from '../../components/sections.jsx';
import { checkedAgo, describeProblem } from '../../utils/attention.js';
import { routeNode } from '../../utils/nodeRef.js';

// What needs attention on this VM, above everything else on its overview. `agent` is the
// last answer of the guest: it brings the portal up to date about the disks.
export default function AttentionSection({ vm, agent, base, busy, onRenewLease }) {
  const [state, setState] = useState({ problems: [], checkedAt: null, canChange: false });
  const url = `/vms/${routeNode(vm)}/${vm.vmid}/attention`;
  const expires = vm.lease?.expiresAt; // renewing solves one of them
  useEffect(() => {
    let current = true;
    const load = () => api.get(url).then((r) => { if (current) setState({ problems: r.data?.problems || [], checkedAt: r.data?.checkedAt, canChange: !!r.data?.canChange }); }).catch(() => {});
    load();
    const timer = setInterval(load, 60_000);
    return () => { current = false; clearInterval(timer); };
  }, [url, expires, agent]);

  const shown = state.problems.filter((problem) => describeProblem(problem) && !(problem.kind === 'stopped' && vm.status === 'running'));
  if (!shown.length) return null;
  return (
    <section aria-label="Needs attention" className="space-y-1.5">
      <Rows>
        {shown.map((problem) => (
          <ProblemRow key={problem.kind} problem={problem} base={base}>
            {problem.kind === 'lease' && state.canChange && <Button kind={vm.status === 'running' ? 'primary' : 'plain'} onClick={onRenewLease} disabled={busy}>Renew lease</Button>}
          </ProblemRow>
        ))}
      </Rows>
      {state.checkedAt && <p className="text-xs text-gray-400">{checkedAgo(state.checkedAt)}</p>}
    </section>
  );
}
