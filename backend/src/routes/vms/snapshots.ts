import { Router } from 'express';
import {
  getGuestType, getSnapshots, getTaskStatus, createSnapshot, deleteSnapshot, rollbackSnapshot,
} from '../../proxmox.ts';
import { errorPayload, sendError } from '../../utils/httpError.ts';
import { parseUpid } from '../../utils/backupTask.ts';
import { decodeNodeRef } from '../../utils/nodeRef.ts';
import { logAudit } from '../../utils/audit.ts';
import { allowOp } from './shared.ts';
import { assertRollbackAllowed } from '../../utils/restoreGuard.ts';
import { leaseBlocksStart } from '../../utils/leases.ts';

const router = Router();

const MAX_SNAPSHOTS_PER_VM = 25;

// Trying one kind after the other would answer with the error of the wrong one.
const guestType = async (node, vmid) => (await getGuestType(node, vmid)) || 'qemu';

// ─── VM Snapshots ───────────────────────────────────────────────────────────

router.get('/:node/:vmid/snapshots', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.snapshots.list'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  try {
    let snaps;
    try { snaps = await getSnapshots(node, vmid, 'qemu'); }
    catch { snaps = await getSnapshots(node, vmid, 'lxc'); }
    // Filter out 'current' pseudo-snapshot and sort by snaptime
    const filtered = (snaps || []).filter(s => s.name !== 'current');
    filtered.sort((a, b) => (b.snaptime || 0) - (a.snaptime || 0));
    res.json(filtered);
  } catch (err) {
    sendError(res, err);
  }
});

// The three routes below answer as soon as Proxmox has accepted the work, which then
// takes seconds or minutes and can still fail. The page asks here how it went, with the
// task id it was given. That comes back from the browser, so only snapshot tasks of this
// very VM are looked up.
router.get('/:node/:vmid/snapshot-tasks/:upid', async (req, res) => {
  const { node, vmid, upid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.snapshots.list'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  const task = parseUpid(upid);
  if (!task || task.id !== vmid || task.node !== decodeNodeRef(node).nodeName || !/^(qm|vz)(del)?(snapshot|rollback)$/.test(task.type)) {
    return res.status(404).json({ error: 'This VM has no such snapshot task' });
  }
  try {
    const { status, exitstatus = '' } = await getTaskStatus(node, upid);
    if (status !== 'stopped') return res.json({ status: 'running' });
    if (exitstatus === 'OK' || exitstatus.startsWith('WARNINGS')) return res.json({ status: 'ok' });
    res.json({ status: 'failed', detail: exitstatus && errorPayload(new Error(exitstatus)).error });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/:node/:vmid/snapshots', async (req, res) => {
  const { node, vmid } = req.params;
  const { name, description, vmstate } = req.body;
  if (!(await allowOp(req, node, vmid, 'vm.snapshots.create'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  if (!name) return res.status(400).json({ error: 'Snapshot name is required' });
  try {
    // Snapshots grow on shared storage and are not part of any quota.
    if (!req.session.isAdmin) {
      const existing = await getSnapshots(node, vmid, 'qemu').catch(() => getSnapshots(node, vmid, 'lxc')).catch(() => []);
      if ((existing || []).filter((s) => s.name !== 'current').length >= MAX_SNAPSHOTS_PER_VM) {
        return res.status(409).json({ error: `A VM can have at most ${MAX_SNAPSHOTS_PER_VM} snapshots — delete one first` });
      }
    }
    const upid = await createSnapshot(node, vmid, await guestType(node, vmid), name, description, vmstate);
    await logAudit(req, 'snapshot_create', `${node}/${vmid}`, name);
    res.json({ ok: true, upid });
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/:node/:vmid/snapshots/:snapname', async (req, res) => {
  const { node, vmid, snapname } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.snapshots.delete'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  try {
    const upid = await deleteSnapshot(node, vmid, await guestType(node, vmid), snapname);
    await logAudit(req, 'snapshot_delete', `${node}/${vmid}`, snapname);
    res.json({ ok: true, upid });
  } catch (err) {
    sendError(res, err);
  }
});

// Owner-only (issue #73): a rollback throws away the VM's current disks, which
// is exactly as destructive as a restore — neither see_all_vms nor
// can_operate_all_vms reaches it.
router.post('/:node/:vmid/snapshots/:snapname/rollback', async (req, res) => {
  const { node, vmid, snapname } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.snapshots.rollback'))) {
    return res.status(403).json({ error: 'You can only roll back snapshots on VMs assigned to you' });
  }
  try {
    if (!req.session.isAdmin) {
      // A snapshot taken with RAM state comes back running.
      if (await leaseBlocksStart(node, vmid)) {
        return res.status(409).json({ error: 'This VM\'s lease has expired — renew it before rolling back' });
      }
      await assertRollbackAllowed(req.session.userId, node, vmid, snapname);
    }
    const upid = await rollbackSnapshot(node, vmid, await guestType(node, vmid), snapname);
    await logAudit(req, 'snapshot_rollback', `${node}/${vmid}`, snapname);
    res.json({ ok: true, upid });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
