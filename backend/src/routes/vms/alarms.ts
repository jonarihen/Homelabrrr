import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { vmName } from '../../alarmMonitor.ts';
import { db } from '../../db/client.ts';
import { userEmails, users, vmAlarms } from '../../db/schema/index.ts';
import { logAudit } from '../../utils/audit.ts';
import { httpError, sendError } from '../../utils/httpError.ts';
import { mailEnabled } from '../../utils/mail.ts';
import { normalizeTopics } from '../../utils/mailTopics.ts';
import { nodeLookupCandidates } from '../../utils/nodeRef.ts';
import { portalLink, sendAlarm, webhooksFor } from '../../utils/notify.ts';
import { isLevel, parseAlarm, type AlarmSettings, type LevelState, type PowerState } from '../../utils/vmAlarms.ts';
import { withVmPolicyWrite } from '../../utils/vmMigrationLock.ts';
import { allowOp } from './shared.ts';

const router = Router();
const MAX_ALARMS = 20;
const op = 'vm.alarms.write';
const REFUSED = 'You can only set alarms on VMs assigned to you';

const testLimiter = rateLimit({
  windowMs: 10 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many tests. Try again in a few minutes.' },
  keyGenerator: (req: any) => `user:${req.session.userId}`,
});

// Alarms are personal: everybody sees and changes only their own.
const mine = (req: any, node: unknown, vmid: unknown) =>
  and(eq(vmAlarms.user_id, req.session.userId), eq(vmAlarms.vmid, Number(vmid)), inArray(vmAlarms.node, nodeLookupCandidates(node)));

function serialize(row: typeof vmAlarms.$inferSelect) {
  const state = row.state as LevelState & PowerState;
  return {
    id: row.id, kind: row.kind, threshold: row.threshold, minutes: row.minutes, mountpoint: row.mountpoint, byMail: row.by_mail, byDiscord: row.by_discord,
    firing: !!state.firing, percent: isLevel(row.kind) ? state.percent ?? null : null, note: row.note,
  };
}
const columns = (alarm: AlarmSettings) => ({
  kind: alarm.kind, threshold: alarm.threshold, minutes: alarm.minutes, mountpoint: alarm.mountpoint, by_mail: alarm.byMail, by_discord: alarm.byDiscord,
  state: {}, note: '', updated_at: new Date(),
});

// What would become of an alarm sent by mail or to Discord right now.
async function channels(userId: number) {
  const [user] = await db.select({ optOut: users.notify_opt_out }).from(users).where(eq(users.id, userId)).limit(1);
  const [mail] = await db.select().from(userEmails).where(eq(userEmails.user_id, userId)).limit(1);
  return {
    mail: !await mailEnabled() ? 'no_server' : !mail?.address ? 'no_address' : !normalizeTopics(mail.topics).alarms ? 'off' : 'ready',
    discord: { names: (await webhooksFor('vm.alarm')).map((row) => row.name), optedOut: !!user?.optOut },
  };
}

router.get('/:node/:vmid/alarms', async (req: any, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.alarms.read'))) return res.status(403).json({ error: 'Access denied' });
  try {
    const rows = await db.select().from(vmAlarms).where(mine(req, node, vmid)).orderBy(asc(vmAlarms.id));
    res.json({ alarms: rows.map(serialize), canEdit: await allowOp(req, node, vmid, op), channels: await channels(req.session.userId) });
  } catch (err) { sendError(res, err); }
});

router.post('/:node/:vmid/alarms', async (req: any, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, op))) return res.status(403).json({ error: REFUSED });
  const alarm = parseAlarm(req.body);
  if ('error' in alarm) return res.status(400).json({ error: alarm.error });
  try {
    const row = await withVmPolicyWrite(node, Number(vmid), async (tx, currentNode) => {
      const [{ n }] = await tx.select({ n: count() }).from(vmAlarms).where(mine(req, currentNode, vmid));
      if (n >= MAX_ALARMS) throw httpError(400, `You can set at most ${MAX_ALARMS} alarms on a VM`);
      const [created] = await tx.insert(vmAlarms).values({ node: currentNode, vmid: Number(vmid), user_id: req.session.userId, ...columns(alarm) }).returning();
      return created!;
    }, { userId: req.session.userId, op });
    await logAudit(req, 'vm_alarm_create', `${node}/${vmid}`, `${alarm.kind}${alarm.threshold ? ` ${alarm.threshold}%` : ''}${alarm.byDiscord ? ' discord' : ''}`);
    res.status(201).json({ alarm: serialize(row) });
  } catch (err) { sendError(res, err); }
});

async function own(req: any) {
  const { node, vmid, id } = req.params;
  const [row] = /^\d{1,9}$/.test(id) ? await db.select().from(vmAlarms).where(and(eq(vmAlarms.id, Number(id)), mine(req, node, vmid))).limit(1) : [];
  if (!row) throw httpError(404, 'Alarm not found');
  return row;
}

router.put('/:node/:vmid/alarms/:id', async (req: any, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, op))) return res.status(403).json({ error: REFUSED });
  const alarm = parseAlarm(req.body);
  if ('error' in alarm) return res.status(400).json({ error: alarm.error });
  try {
    const { id } = await own(req);
    const [row] = await db.update(vmAlarms).set(columns(alarm)).where(eq(vmAlarms.id, id)).returning();
    if (!row) throw httpError(404, 'Alarm not found');
    await logAudit(req, 'vm_alarm_update', `${node}/${vmid}`, `${alarm.kind}${alarm.threshold ? ` ${alarm.threshold}%` : ''}${alarm.byDiscord ? ' discord' : ''}`);
    res.json({ alarm: serialize(row) });
  } catch (err) { sendError(res, err); }
});

// Removing your own alarm needs no more than having it.
router.delete('/:node/:vmid/alarms/:id', async (req: any, res) => {
  try {
    const { id } = await own(req);
    await db.delete(vmAlarms).where(eq(vmAlarms.id, id));
    await logAudit(req, 'vm_alarm_delete', `${req.params.node}/${req.params.vmid}`, `id=${id}`);
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

router.post('/:node/:vmid/alarms/:id/test', testLimiter, async (req: any, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, op))) return res.status(403).json({ error: REFUSED });
  try {
    const alarm = await own(req);
    const vm = await vmName(alarm.node, alarm.vmid);
    await sendAlarm(alarm, vm, { title: `Test of an alarm on ${vm}`, body: 'Nothing is wrong. This is how the alarm will reach you.', url: portalLink(`/vm/${alarm.node}/${vmid}/alarms`), tone: 'info' });
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

export default router;
