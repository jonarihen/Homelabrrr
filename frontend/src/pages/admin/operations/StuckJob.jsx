import { useState } from 'react';
import Callout from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Textarea } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import When from '../../../components/When.jsx';
import { Button, Fact, Panel } from '../../../components/sections.jsx';
import { displayNode } from '../../../utils/nodeRef.js';
import { EVIDENCE, cannotBeFinished, migrationNodes, operationTitle, readyResolution, upstreamText } from '../../../utils/operationRecovery.js';

export const placeOf = (operation) => `${displayNode(operation.node)} / ${operation.vmid || 'no ID yet'}`;

const endedWell = (operation) => operation.upstream_status === 'stopped:OK';

// What to do about it, for the one who came here because something is stuck.
function advice(operation) {
  if (cannotBeFinished(operation)) {
    return 'The portal no longer has what was asked for, so it cannot complete this VM. Look at it in Proxmox: processor, memory, every disk, the sign-in of cloud-init, the network, and whether it runs. If it is good, assign it to its member and give it a lease yourself. If not, delete it there. Then mark the job as failed, which only closes it.';
  }
  const { from, to } = migrationNodes(operation);
  const look = operation.type === 'migration'
    ? `Look at both hosts in Proxmox: if the VM is complete on ${to} it is finished, and if it is still on ${from} it failed.`
    : `Look in Proxmox whether VM ${operation.vmid || ''} on ${displayNode(operation.node)} is there and complete.`;
  if (endedWell(operation)) return `The task in Proxmox ended well, but the portal did not see what came after it. ${look}`;
  return operation.upid
    ? `Ask Proxmox how the task ended. If it failed, the job is closed by that. If it ended well: ${look[0].toLowerCase()}${look.slice(1)}`
    : `The portal lost sight of the task and cannot ask about it. ${look}`;
}

/** One job that stopped halfway: what is known, what to look at, and the three things to do about it. */
export default function StuckJob({ operation, isAdmin, only, busy, onAsk, onFinished, onFailed }) {
  const key = `${operation.type}-${operation.id}`;
  // The server wants an administrator's word where there is no task to check against.
  const attest = operation.type === 'provision' && !operation.upid;
  const answer = upstreamText(operation.upstream_status);
  // After the dash the server says what to do, which is explained below.
  const happened = String(operation.detail || '').split(' — ')[0];
  return (
    <Panel title={operationTitle(operation)} about={happened}>
      <dl className="max-w-2xl">
        <Fact label="Node and ID" mono>{placeOf(operation)}</Fact>
        <Fact label="Started">{operation.created_at && <><When at={operation.created_at} />{operation.actor_username && ` by ${operation.actor_username}`}</>}</Fact>
        <Fact label="Proxmox says">{answer && <>{answer}{operation.upstream_checked_at && <>, asked <When at={operation.upstream_checked_at} /></>}</>}</Fact>
        <Fact label="Request" mono>{operation.request_id}</Fact>
      </dl>
      <p className="mt-3 max-w-3xl text-[13px] text-gray-400">{advice(operation)}</p>
      {attest && !cannotBeFinished(operation) && !isAdmin && <p className="mt-2 text-[13px] text-gray-400">Only an administrator can mark it as finished, because nothing else proves it.</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {operation.upid && <Button kind={only && !endedWell(operation) ? 'primary' : 'plain'} disabled={!!busy} busy={busy === `ask-${key}`} onClick={onAsk}>Ask Proxmox</Button>}
        {!cannotBeFinished(operation) && (isAdmin || !attest) && <Button kind={only && endedWell(operation) ? 'primary' : 'plain'} disabled={!!busy} busy={busy === `finished-${key}`} onClick={onFinished}>Mark as finished</Button>}
        <Button kind="danger" disabled={!!busy} busy={busy === `failed-${key}`} onClick={onFailed}>Mark as failed</Button>
      </div>
    </Panel>
  );
}

const consequence = (operation) => (operation.type === 'migration'
  ? `From now on the portal looks for VM ${operation.vmid} on ${migrationNodes(operation).to}. Its owner, lease, schedules and SSH settings go with it.`
  : 'The VM then belongs to the member it was made for, and its lease starts.');

/**
 * Asks before a job counts as finished. Without a task in Proxmox to check against, a
 * person has to say how they know: that text is kept with the VM and in the audit log.
 */
export function FinishedModal({ operation, busy, error, onClose, onConfirm }) {
  const [evidence, setEvidence] = useState('');
  const [short, setShort] = useState(false);
  const attest = operation.type === 'provision' && !operation.upid;
  const confirm = () => {
    const body = readyResolution(operation, evidence);
    setShort(!body);
    if (body) onConfirm(body);
  };
  return (
    <Modal title="Mark as finished?" onClose={onClose} busy={busy} onSubmit={confirm} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={busy}>Mark as finished</Button>
    </>}>
      <p className="text-sm text-gray-400"><span className="font-medium text-gray-100">{operationTitle(operation)}.</span> {consequence(operation)}</p>
      <Callout tone="warning" title="Look in Proxmox first">
        {operation.type === 'migration'
          ? `Is the VM complete on ${migrationNodes(operation).to}, and not running on ${migrationNodes(operation).from} any more?${operation.upid ? ' The portal only checks that the task ended well.' : ' The portal cannot check it.'}`
          : `Is VM ${operation.vmid} on ${displayNode(operation.node)} there and complete? The portal checks ${operation.upid ? 'that the task ended well and that the VM has the right name' : 'its name and the mark it left in its notes'}, but not what is in it.`}
      </Callout>
      {attest && (
        <Field label="How did you check it?" hint={`${EVIDENCE.min} to ${EVIDENCE.max.toLocaleString('en')} characters. It is kept with the VM and in the audit log.`} error={short && evidence.trim().length < EVIDENCE.min ? `Write at least ${EVIDENCE.min} characters.` : undefined}>
          <Textarea rows={4} maxLength={EVIDENCE.max} value={evidence} onChange={(event) => setEvidence(event.target.value)} placeholder="The creation task of VM 105 ended with OK, and the VM starts." />
        </Field>
      )}
      <ErrorCallout error={error} />
    </Modal>
  );
}

/** The question before a job counts as failed, for useConfirm(). */
export const failedQuestion = (operation) => ({
  title: 'Mark as failed?',
  message: `${operationTitle(operation)}.\n\n${operation.type === 'migration'
    ? `The portal keeps looking for the VM on ${migrationNodes(operation).from}, where it was.${operation.upid ? ' It refuses if the task in Proxmox ended well.' : ''}`
    : 'The job is closed, and what was set aside for its member is free again.'}\n\nNothing is deleted in Proxmox: if a part of the VM is there, delete it yourself. This cannot be taken back.`,
  confirmLabel: 'Mark as failed',
  danger: true,
});
