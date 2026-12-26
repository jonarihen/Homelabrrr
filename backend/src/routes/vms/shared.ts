import { userCanPerformVmOp } from '../../utils/vmAccess.ts';
import { VM_OP_TIERS } from '../../utils/vmOps.ts';
import { decodeNodeRef, isValidNodeName } from '../../utils/nodeRef.ts';
import { canonicalVmid } from '../../utils/validation.ts';

// Guard for every route shaped /:node/:vmid[/...]. Express hands handlers the
// percent-decoded parameter, so without this a value like "100/../105" reaches
// them as a "VM id". Handlers pass these two values to the authorization check
// and on into upstream API paths, so both must be exactly a node reference and
// a canonical VM id before anything else looks at them. (utils/vmAccess.ts and
// proxmox.ts enforce the same rule again; this is the layer that answers 400.)
export function validateVmRouteParams(req, res, next) {
  if (canonicalVmid(req.params.vmid) === null) {
    return res.status(400).json({ error: 'Invalid VM id', code: 'VALIDATION_ERROR', field: 'vmid' });
  }
  if (!isValidNodeName(decodeNodeRef(req.params.node).nodeName)) {
    return res.status(400).json({ error: 'Invalid node', code: 'VALIDATION_ERROR', field: 'node' });
  }
  next();
}

// Every VM route runs through here. `op` is a key of VM_OP_TIERS
// (utils/vmOps.js) — that table, not the call site, decides whether the caller
// needs an assignment, `see_all_vms`, or `can_operate_all_vms`.
export function allowOp(req, node, vmid, op, options: { hostVerifiedByCaller?: boolean } = {}) {
  // Token scopes are classified by HTTP method, so a read-only token would reach
  // the GET routes that hand out guest data (files inside backup archives). Any
  // operation above the read tier needs the operate scope.
  if (req.apiToken && VM_OP_TIERS[op] !== 'read' && !req.apiToken.scopes.has('vm:operate') && !req.apiToken.scopes.has('admin')) {
    return Promise.resolve(false);
  }
  return userCanPerformVmOp(req.session.userId, node, vmid, req.session.isAdmin, op, options);
}

export function serializeNodeIdentity(nodeValue) {
  const { nodeName, nodeRef } = decodeNodeRef(nodeValue);
  return {
    node: nodeName || String(nodeValue || ''),
    nodeRef: nodeRef || String(nodeValue || ''),
  };
}

