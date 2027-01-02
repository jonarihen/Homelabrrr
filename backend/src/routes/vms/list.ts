import { Router } from 'express';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.ts';
import { vmSchedules, pveHosts, vmDetectedIps } from '../../db/schema/index.ts';
import { attachProblems } from '../../healthMonitor.ts';
import { getVMStatus, getAllVMs, getLXCStatus } from '../../proxmox.ts';
import { sendError } from '../../utils/httpError.ts';
import { assignedVmNodes, userSeesAllVms, vmAssignees } from '../../utils/vmAccess.ts';
import { allVmOwners, ownerTeller, rowsByVm } from '../../utils/vmDirectory.ts';
import { summarizeLease } from '../../utils/leases.ts';
import { decodeNodeRef, nodeLookupCandidates } from '../../utils/nodeRef.ts';
import { scheduleBadge } from '../../utils/schedule.ts';
import { allowOp, serializeNodeIdentity } from './shared.ts';

const router = Router();

// Overlay a lightweight power-schedule badge ({ stopTime, startTime, days, … })
// onto a VM listing so the dashboard can render "sleeps 23:00–08:00" without an
// extra round-trip per card. Matches on vmid + any node-ref candidate.
async function attachSchedules(list) {
  const rows = await db.select().from(vmSchedules).where(eq(vmSchedules.enabled, true));
  if (rows.length === 0) return list;
  const now = Date.now();
  return list.map((item) => {
    const ref = item.nodeRef || item.node;
    const sameVm = rows.filter((r) => r.vmid === Number(item.vmid));
    const row = sameVm.find((r) => r.node === ref) || sameVm.find((r) => r.node === decodeNodeRef(ref).nodeName);
    const badge = row ? scheduleBadge(row, now) : null;
    return badge ? { ...item, schedule: badge } : item;
  });
}

// Cached last-detected IP (written by GET .../detected-ips) so the dashboard
// card can show an address without upstream calls per VM.
async function attachDetectedIps(list) {
  const vmids = [...new Set(list.map((item) => Number(item.vmid)).filter(Number.isInteger))];
  if (vmids.length === 0) return list;
  const rows = await db.select().from(vmDetectedIps).where(inArray(vmDetectedIps.vmid, vmids));
  if (rows.length === 0) return list;
  return list.map((item) => {
    // Exact node-ref row first; a bare legacy alias only when no exact row exists.
    const ref = item.nodeRef || item.node;
    const candidates = new Set(nodeLookupCandidates(ref));
    const sameVm = rows.filter((r) => r.vmid === Number(item.vmid));
    const row = sameVm.find((r) => r.node === ref) || sameVm.find((r) => candidates.has(r.node));
    return row ? { ...item, detectedIp: row.ip } : item;
  });
}

// Display name of the PVE host a node ref belongs to — users get to SEE which
// host their VM runs on (moving it stays admin-only via /api/migrate).
async function hostNameForNode(nodeValue) {
  const { hostId } = decodeNodeRef(nodeValue);
  if (!hostId) return '';
  const [row] = await db.select({ name: pveHosts.name }).from(pveHosts).where(eq(pveHosts.id, hostId)).limit(1);
  return row?.name || '';
}

// ─── User's assigned VMs ──────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  const userId = req.session.userId;
  if (!userId) return res.status(401).json({ error: 'Authentication required' });
  if (await userSeesAllVms(userId, !!req.session.isAdmin)) {
    try {
      const vms = await getAllVMs();
      const [tell, owners] = await Promise.all([ownerTeller({ userId, isAdmin: !!req.session.isAdmin }), allVmOwners()]);
      const ownersOf = rowsByVm(vms, owners);
      const withLease = await Promise.all(vms.map(async (vm) => {
        const identity = serializeNodeIdentity(vm.nodeRef || vm.node);
        return {
          ...vm,
          ...identity,
          ...tell(ownersOf(vm)),
          lease: await summarizeLease(identity.nodeRef, vm.vmid),
        };
      }));
      return res.json(await attachProblems(await attachDetectedIps(await attachSchedules(withLease)), userId, !!req.session.isAdmin));
    } catch (err) {
      return sendError(res, err);
    }
  }

  const assignments = await assignedVmNodes(userId);

  const results = await Promise.all(assignments.map(async (a) => {
    const nodeIdentity = serializeNodeIdentity(a.node);
    const lease = await summarizeLease(a.node, a.vmid);
    const hostName = await hostNameForNode(a.node);
    try {
      const status = await getVMStatus(a.node, a.vmid);
      return { ...status, ...nodeIdentity, hostName, assignmentId: a.id, mine: true, lease, type: 'qemu' };
    } catch {
      try {
        const status = await getLXCStatus(a.node, a.vmid);
        return { ...status, ...nodeIdentity, hostName, assignmentId: a.id, mine: true, lease, type: 'lxc' };
      } catch {
        return { vmid: a.vmid, ...nodeIdentity, hostName, name: `VM ${a.vmid}`, status: 'error', assignmentId: a.id, mine: true, lease };
      }
    }
  }));

  res.json(await attachProblems(await attachDetectedIps(await attachSchedules(results)), userId, false));
});

// ─── VM Status ────────────────────────────────────────────────────────────────

router.get('/:node/:vmid/status', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.status'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  try {
    const nodeIdentity = serializeNodeIdentity(node);
    const lease = await summarizeLease(node, vmid);
    const hostName = await hostNameForNode(node);
    // Lets the UI hide Delete from users who can see but not own the VM.
    const canDelete = await allowOp(req, node, vmid, 'vm.delete');
    // Whether the SSH button can open it in the person's own workspace.
    const assigned = await allowOp(req, node, vmid, 'vm.ssh.workspace');
    const tell = await ownerTeller({ userId: req.session.userId, isAdmin: !!req.session.isAdmin });
    const extra = { lease, canDelete, assigned, ...tell(await vmAssignees(node, Number(vmid))) };
    try {
      const canGrowDisk = await allowOp(req, node, vmid, 'vm.disk.resize');
      res.json({ ...(await getVMStatus(node, vmid)), ...nodeIdentity, hostName, vmid: parseInt(vmid, 10), type: 'qemu', ...extra, canGrowDisk });
    } catch {
      res.json({ ...(await getLXCStatus(node, vmid)), ...nodeIdentity, hostName, vmid: parseInt(vmid, 10), type: 'lxc', ...extra });
    }
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
