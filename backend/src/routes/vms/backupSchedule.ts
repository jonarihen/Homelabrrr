import { Router } from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.ts';
import { vmBackupSchedules } from '../../db/schema/index.ts';
import { getBackupStorages } from '../../proxmox.ts';
import { logAudit } from '../../utils/audit.ts';
import { parsePlan } from '../../utils/backupPlan.ts';
import { httpError, sendError } from '../../utils/httpError.ts';
import { nodeLookupCandidates } from '../../utils/nodeRef.ts';
import { portalBackupsOn } from '../../utils/portalBackups.ts';
import { nextRun } from '../../utils/schedule.ts';
import { filterExposedStorages } from '../../utils/storageVisibility.ts';
import { withVmPolicyWrite } from '../../utils/vmMigrationLock.ts';
import { allowOp } from './shared.ts';

const router = Router();
const op = 'vm.backups.schedule';
const REFUSED = 'You may not schedule backups of this VM';
const ofVm = (node: unknown, vmid: unknown) => and(eq(vmBackupSchedules.vmid, Number(vmid)), inArray(vmBackupSchedules.node, nodeLookupCandidates(node)));

function serialize(row: typeof vmBackupSchedules.$inferSelect) {
  return {
    time: row.time, days: row.days, timezone: row.timezone, storage: row.storage, keep: row.keep, nextRunAt: row.next_run_at, stopped: row.stopped,
    lastRunAt: row.last_run_at, lastResult: row.last_result, lastError: row.last_error,
  };
}

router.get('/:node/:vmid/backup-schedule', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.backups.list'))) return res.status(403).json({ error: 'Access denied' });
  try {
    const [row] = await db.select().from(vmBackupSchedules).where(ofVm(node, vmid)).limit(1);
    res.json({ schedule: row ? serialize(row) : null, enabled: await portalBackupsOn(), canEdit: await allowOp(req, node, vmid, op) });
  } catch (err) { sendError(res, err); }
});

router.put('/:node/:vmid/backup-schedule', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, op))) return res.status(403).json({ error: REFUSED });
  const plan = parsePlan(req.body);
  if ('error' in plan) return res.status(400).json({ error: plan.error });
  try {
    if (!await portalBackupsOn()) throw httpError(409, 'Automatic backups are switched off in this portal');
    const storages: { storage: string }[] = await filterExposedStorages(node, await getBackupStorages(node), req.session, vmid);
    if (!storages.some(({ storage }) => storage === plan.storage)) throw httpError(400, 'This storage cannot be used for backups of this VM');
    const values = { ...plan, user_id: req.session.userId, next_run_at: new Date(nextRun(Date.now(), plan)), stopped: '' };
    const row = await withVmPolicyWrite(node, Number(vmid), async (tx, currentNode) => {
      // Saving keeps what is known about earlier runs, and so which backups may be deleted.
      const [changed] = await tx.update(vmBackupSchedules).set(values).where(ofVm(currentNode, vmid)).returning();
      if (changed) return changed;
      const [created] = await tx.insert(vmBackupSchedules).values({ ...values, node: currentNode, vmid: Number(vmid) }).returning();
      return created!;
    }, { userId: req.session.userId, op });
    await logAudit(req, 'vm_backup_schedule', `${node}/${vmid}`, `${row.time} days=${row.days} tz=${row.timezone} storage=${row.storage} keep=${row.keep}`);
    res.json({ schedule: serialize(row) });
  } catch (err) { sendError(res, err); }
});

// The backups it made stay.
router.delete('/:node/:vmid/backup-schedule', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, op))) return res.status(403).json({ error: REFUSED });
  try {
    const removed = await withVmPolicyWrite(node, Number(vmid), (tx, currentNode) => tx.delete(vmBackupSchedules).where(ofVm(currentNode, vmid)), { userId: req.session.userId, op });
    if (!removed.rowCount) throw httpError(404, 'There is no backup schedule');
    await logAudit(req, 'vm_backup_unschedule', `${node}/${vmid}`);
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

export default router;
