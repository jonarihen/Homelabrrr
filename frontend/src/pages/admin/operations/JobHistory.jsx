import { useState } from 'react';
import Callout, { Empty } from '../../../components/Callout.jsx';
import Status, { Tag } from '../../../components/Status.jsx';
import Table from '../../../components/Table.jsx';
import When from '../../../components/When.jsx';
import { Button, Fact, Section } from '../../../components/sections.jsx';
import { operationEnded, operationState, operationTitle, upstreamText } from '../../../utils/operationRecovery.js';
import { placeOf } from './StuckJob.jsx';

const keyOf = (operation) => `${operation.type}-${operation.id}`;
// A job that failed can leave an owner or a lease behind for an ID that a later VM uses.
const leftovers = ({ ownershipReview: review }) => (review && (review.assignments?.length || review.leases?.length) ? review : null);
const count = (list, one, many) => `${list?.length || 0} ${list?.length === 1 ? one : many}`;

/** The last jobs, and what is known about each. */
export default function JobHistory({ operations, busy, onRemove }) {
  const [open, setOpen] = useState('');
  return (
    <Section title="Last jobs" about="VMs that were made and migrations. Removing one from the list changes nothing in Proxmox.">
      <Table
        label="Last jobs" rows={operations.slice(0, 30)} rowKey={keyOf}
        empty={<Empty title="No jobs yet" />}
        columns={[
          { key: 'job', title: 'Job', render: (operation) => <>{operationTitle(operation)}{leftovers(operation) && <Tag tone="warning" className="ml-2 font-normal">records left</Tag>}</> },
          { key: 'status', title: 'State', render: (operation) => { const [tone, label] = operationState(operation); return <Status tone={tone}>{label}</Status>; } },
          { key: 'place', title: 'Node and ID', mono: true, className: 'whitespace-nowrap', render: placeOf },
          { key: 'actor', title: 'By', render: (operation) => operation.actor_username || (operation.actor_user_id ? `user ${operation.actor_user_id}` : 'the portal') },
          { key: 'created_at', title: 'Started', render: (operation) => operation.created_at && <When at={operation.created_at} /> },
        ]}
        actions={(operation) => <>
          <Button size="small" kind="quiet" aria-expanded={open === keyOf(operation)} onClick={() => setOpen(open === keyOf(operation) ? '' : keyOf(operation))}>Details</Button>
          {operationEnded(operation) && <Button size="small" disabled={!!busy} busy={busy === `remove-${keyOf(operation)}`} onClick={() => onRemove(operation)}>Remove</Button>}
        </>}
        detail={(operation) => open === keyOf(operation) && <JobDetails operation={operation} />}
      />
    </Section>
  );
}

function JobDetails({ operation }) {
  const review = leftovers(operation);
  const answer = upstreamText(operation.upstream_status);
  return (
    <div className="space-y-4">
      <dl className="max-w-2xl">
        <Fact label="What happened">{operation.detail}</Fact>
        <Fact label="Last step" mono>{operation.phase}</Fact>
        <Fact label="Proxmox says">{answer ? <>{answer}{operation.upstream_checked_at && <>, asked <When at={operation.upstream_checked_at} /></>}</> : 'not asked'}</Fact>
        <Fact label="Job" mono>{`${operation.type} ${operation.id}`}</Fact>
        <Fact label="Request" mono>{operation.request_id}</Fact>
      </dl>
      {review && (
        <Callout tone="warning" title={`VM ${operation.vmid} still has ${count(review.assignments, 'owner', 'owners')} and ${count(review.leases, 'lease', 'leases')} in the portal`}>
          <p>They may belong to a later VM with the same ID, so the portal does not remove them. Look on every host who uses this ID before you do: that a job failed does not prove that there is no VM.</p>
          <details className="mt-2">
            <summary className="cursor-pointer text-gray-100">Show the records</summary>
            <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-xs">{JSON.stringify({ assignments: review.assignments, leases: review.leases, history: review.history }, null, 2)}</pre>
          </details>
        </Callout>
      )}
    </div>
  );
}
