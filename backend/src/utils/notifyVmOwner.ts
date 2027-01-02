// Apart from notify.ts, which also serves parts that must never reach a VM
// (services/powerControlNoSideEffects.test.ts).

import { notify, type NotifyPayload } from './notify.ts';
import { vmAssignees } from './vmAccess.ts';

/** An event about somebody's VM, to whoever it is assigned to now. Without an owner, administrators hear about it. */
export async function notifyVmOwner(eventType: string, node: string, vmid: number, payload: NotifyPayload) {
  const owners = (await vmAssignees(node, vmid)).filter((row, i, all) => all.findIndex((other) => other.userId === row.userId) === i);
  if (!owners.length) await notify(eventType, payload);
  for (const { userId, username } of owners) await notify(eventType, { ...payload, owner: username, ownerUserId: userId });
}
