import { Router } from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.ts';
import { vmBackupWaivers } from '../../db/schema/index.ts';
import { attentionFor, attentionOfVm } from '../../healthMonitor.ts';
import { logAudit } from '../../utils/audit.ts';
import { sendError } from '../../utils/httpError.ts';
import { nodeLookupCandidates } from '../../utils/nodeRef.ts';
import { portalBackupsOn } from '../../utils/portalBackups.ts';
import { withVmPolicyWrite } from '../../utils/vmMigrationLock.ts';
import { allowOp } from './shared.ts';

const router = Router();
const op = 'vm.backups.reminder';
const ofVm = (node: unknown, vmid: unknown) => and(eq(vmBackupWaivers.vmid, Number(vmid)), inArray(vmBackupWaivers.node, nodeLookupCandidates(node)));

// What needs attention on the VMs of this user, or on all of them for an administrator.
router.get('/attention', async (req: any, res) => {
  try { res.json(await attentionFor(req.session.userId, !!req.session.isAdmin)); }
  catch (err) { sendError(res, err); }
});

router.get('/:node/:vmid/attention', async (req: any, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.status'))) return res.status(403).json({ error: 'Access denied' });
  try {
    const waived = await db.select({ id: vmBackupWaivers.id }).from(vmBackupWaivers).where(ofVm(node, vmid)).limit(1);
    res.json({ ...await attentionOfVm(node, Number(vmid), !!req.session.isAdmin), portalBackups: await portalBackupsOn(), backupReminder: !waived.length, canChange: await allowOp(req, node, vmid, op) });
  } catch (err) { sendError(res, err); }
});

router.put('/:node/:vmid/backup-reminder', async (req: any, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, op))) return res.status(403).json({ error: 'You can only change this for VMs assigned to you' });
  const { enabled } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
  try {
    await withVmPolicyWrite(node, Number(vmid), async (tx, currentNode) => {
      await tx.delete(vmBackupWaivers).where(ofVm(currentNode, vmid));
      if (!enabled) await tx.insert(vmBackupWaivers).values({ node: currentNode, vmid: Number(vmid) });
    }, { userId: req.session.userId, op });
    await logAudit(req, 'vm_backup_reminder', `${node}/${vmid}`, enabled ? 'on' : 'off');
    res.json({ enabled });
  } catch (err) { sendError(res, err); }
});

export default router;
