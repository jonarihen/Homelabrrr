// A job of the portal that ran in Proxmox (a VM that was made, or a migration), in
// words, and what somebody can decide when it stopped halfway. The decisions
// themselves are made by the server: backend/src/routes/operations.ts.
import { displayNode } from './nodeRef.js';

export const EVIDENCE = { min: 10, max: 1000 }; // as the server checks it

export function operationNeedsReview(operation) {
  return operation.status === 'needs_review' || (operation.type === 'provision' && operation.status === 'timeout');
}

export function readyResolution(operation, evidence) {
  const body = { status: operation.type === 'migration' ? 'ok' : 'ready' };
  if (operation.type === 'provision' && !operation.upid) {
    if (typeof evidence !== 'string' || evidence.trim().length < EVIDENCE.min || evidence.length > EVIDENCE.max) return null;
    body.verified = true;
    body.evidence = evidence.trim();
  }
  return body;
}

/** From where to where: the server names a migration by both nodes, with an arrow between them. */
export function migrationNodes(operation) {
  const [from, to] = String(operation.label || '').split(' → ');
  return { from: displayNode(from || operation.node), to: to ? displayNode(to) : 'the other host' };
}

export function operationTitle(operation) {
  if (operation.type !== 'migration') return `New VM ${operation.label || operation.vmid}`;
  const { from, to } = migrationNodes(operation);
  return `Migration of VM ${operation.vmid} from ${from} to ${to}`;
}

const STATES = {
  ready: ['ok', 'Finished'], ok: ['ok', 'Finished'], warning: ['warning', 'Finished with a warning'],
  error: ['danger', 'Failed'], failed: ['danger', 'Failed'],
  timeout: ['warning', 'Took too long'], needs_review: ['warning', 'Needs attention'],
};
/** [tone, word] for <Status>. Whatever else there is, is a step on the way. */
export const operationState = ({ status }) => STATES[status] || ['busy', 'Running'];
/** It ended, so its record can go. */
export const operationEnded = ({ status }) => ['ready', 'ok', 'error', 'failed', 'timeout'].includes(status);

/** What Proxmox said about the task when it was asked last, or null if it never was. */
export function upstreamText(status) {
  if (!status) return null;
  const [state, result] = String(status).split(/:(.*)/s);
  if (state !== 'stopped') return 'still working on it';
  return result === 'OK' ? 'ended well' : `failed: ${result || 'no reason given'}`;
}

/** A VM made from a template or an image: what was asked for is gone, so the portal cannot complete it. */
export const cannotBeFinished = (operation) => operation.type === 'provision' && operation.source_type !== 'create';
