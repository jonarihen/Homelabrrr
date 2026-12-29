import { Router } from 'express';
import { and, asc, count, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from '../../db/client.ts';
import { vmLeases, vmReboots } from '../../db/schema/index.ts';
import { setAutostart } from '../../proxmox.ts';
import { logAudit } from '../../utils/audit.ts';
import { httpError, sendError } from '../../utils/httpError.ts';
import { leaseBlocksStart } from '../../utils/leases.ts';
import { nodeLookupCandidates } from '../../utils/nodeRef.ts';
import { isValidDaysMask, isValidTime, isValidTimezone, nextRun } from '../../utils/schedule.ts';
import { withVmPolicyWrite } from '../../utils/vmMigrationLock.ts';
import { allowOp } from './shared.ts';

const router = Router();
const MAX_REBOOTS = 10;
const MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;

// ─── Start with the host ─────────────────────────────────────────────────────
router.put('/:node/:vmid/autostart', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.autostart'))) return res.status(403).json({ error: 'Access denied' });
  const { enabled } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
  try {
    const changed = await withVmPolicyWrite(node, Number(vmid), async (tx, currentNode) => {
      // Holding the lease row keeps it from expiring between the check and the change.
      await tx.select({ id: vmLeases.id }).from(vmLeases)
        .where(and(eq(vmLeases.vmid, Number(vmid)), inArray(vmLeases.node, nodeLookupCandidates(currentNode)))).for('update');
      if (enabled && !req.session.isAdmin && await leaseBlocksStart(currentNode, vmid, tx)) {
        throw httpError(409, 'This VM\'s lease has expired. Renew it first.');
      }
      return setAutostart(currentNode, vmid, enabled, tx);
    }, { userId: req.session.userId, op: 'vm.autostart' });
    if (changed) await logAudit(req, 'vm_autostart_change', `${node}/${vmid}`, enabled ? 'on' : 'off');
    res.json({ enabled });
  } catch (err) { sendError(res, err); }
});

// ─── Scheduled reboots ───────────────────────────────────────────────────────
function serialize(row: typeof vmReboots.$inferSelect) {
  return {
    id: row.id, nextRunAt: row.next_run_at, repeats: !!row.time, time: row.time, days: row.days, timezone: row.timezone,
    force: row.force, lastRunAt: row.last_run_at, lastResult: row.last_result, lastError: row.last_error,
  };
}
const ofVm = (node: unknown, vmid: number) => and(eq(vmReboots.vmid, vmid), inArray(vmReboots.node, nodeLookupCandidates(node)));

router.get('/:node/:vmid/reboots', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.schedule.read'))) return res.status(403).json({ error: 'Access denied' });
  try {
    const rows = await db.select().from(vmReboots).where(ofVm(node, Number(vmid))).orderBy(sql`${vmReboots.next_run_at} ASC NULLS LAST`, asc(vmReboots.id));
    res.json({ reboots: rows.map(serialize), canEdit: await allowOp(req, node, vmid, 'vm.schedule.write') });
  } catch (err) { sendError(res, err); }
});

// Either { at } for one reboot, or { time, days, timezone } for a repeating one.
function parseReboot(body: any, now: number) {
  const force = body?.force === true;
  if (body?.at !== undefined) {
    const at = typeof body.at === 'string' ? Date.parse(body.at) : NaN;
    if (!Number.isFinite(at)) throw httpError(400, 'Choose a date and time');
    if (at <= now) throw httpError(400, 'Choose a time in the future');
    if (at > now + MAX_AHEAD_MS) throw httpError(400, 'Choose a time within the next year');
    return { next_run_at: new Date(at), force };
  }
  const { time, days, timezone } = body || {};
  if (!isValidTime(time)) throw httpError(400, 'The time must be HH:MM (24-hour)');
  if (!isValidDaysMask(days)) throw httpError(400, 'Choose at least one day');
  if (!isValidTimezone(timezone)) throw httpError(400, 'The timezone must be a valid name, such as Europe/Copenhagen');
  return { next_run_at: new Date(nextRun(now, { time, days, timezone })), time, days, timezone, force };
}

router.post('/:node/:vmid/reboots', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.schedule.write'))) {
    return res.status(403).json({ error: 'You can only schedule reboots for VMs assigned to you' });
  }
  try {
    const values = parseReboot(req.body, Date.now());
    const id = Number(vmid);
    const row = await withVmPolicyWrite(node, id, async (tx, currentNode) => {
      const [{ n }] = await tx.select({ n: count() }).from(vmReboots).where(and(ofVm(currentNode, id), isNotNull(vmReboots.next_run_at)));
      if (n >= MAX_REBOOTS) throw httpError(400, `A VM can have at most ${MAX_REBOOTS} scheduled reboots`);
      const [created] = await tx.insert(vmReboots).values({ node: currentNode, vmid: id, created_by_user_id: req.session.userId, ...values }).returning();
      return created;
    }, { userId: req.session.userId });
    await logAudit(req, 'vm_reboot_schedule', `${node}/${vmid}`, row.time ? `${row.time} days=${row.days} tz=${row.timezone}` : row.next_run_at!.toISOString());
    res.status(201).json({ reboot: serialize(row) });
  } catch (err) { sendError(res, err); }
});

router.delete('/:node/:vmid/reboots/:id', async (req, res) => {
  const { node, vmid, id } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.schedule.write'))) {
    return res.status(403).json({ error: 'You can only change reboots for VMs assigned to you' });
  }
  if (!/^\d{1,9}$/.test(id)) return res.status(404).json({ error: 'Scheduled reboot not found' });
  try {
    const removed = await withVmPolicyWrite(node, Number(vmid), (tx, currentNode) =>
      tx.delete(vmReboots).where(and(eq(vmReboots.id, Number(id)), ofVm(currentNode, Number(vmid)))), { userId: req.session.userId });
    if (!removed.rowCount) throw httpError(404, 'Scheduled reboot not found');
    await logAudit(req, 'vm_reboot_unschedule', `${node}/${vmid}`, `id=${id}`);
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

export default router;
