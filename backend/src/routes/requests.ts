import { Router } from 'express';
import { and, asc, count, desc, eq, gt, inArray } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.ts';
import { memberRequests, userNews, users } from '../db/schema/index.ts';
import { requireAuth, requireInteractiveSession, requireRecentReauthentication } from '../middleware/auth.ts';
import { getAllVMs } from '../proxmox.ts';
import { choices, decider, grant, usernames, type MemberRequest } from '../services/memberRequests.ts';
import { logAudit } from '../utils/audit.ts';
import { errorPayload, httpError, sendError } from '../utils/httpError.ts';
import {
  grantedText, isKind, LIMITS, limitsText, MAX_OPEN, MAX_PER_DAY, MAX_TEXT, parseWanted, REQUEST_KINDS, requestTitle,
} from '../utils/memberRequests.ts';
import { nodeLookupCandidates } from '../utils/nodeRef.ts';
import { notify, portalLink, tellMember } from '../utils/notify.ts';
import { userHasPermission } from '../utils/permissions.ts';
import { getUserQuota } from '../utils/quota.ts';
import { boundedString, validateObject, validateVmid, ValidationError } from '../utils/validation.ts';
import { userCanPerformVmOp } from '../utils/vmAccess.ts';
import { withVmPolicyWrite } from '../utils/vmMigrationLock.ts';

// What members ask an administrator for, and the answers. What a request says are the
// member's own words: always plain text, never in a mail subject or a shared channel.
const router = Router();
router.use(requireAuth);

const DAY_MS = 24 * 60 * 60_000;
// Requests being answered right now. The backend is a single process (README), so
// this is enough to keep two people from granting the same thing twice.
const answering = new Set<number>();

async function alone<T>(row: MemberRequest, work: () => Promise<T>): Promise<T> {
  if (answering.has(row.id)) throw httpError(409, 'Somebody is answering this request right now');
  answering.add(row.id);
  try { return await work(); } finally { answering.delete(row.id); }
}

const auditTarget = (row: MemberRequest) => `#${row.id} ${requestTitle(row)}`;
const ref = (row: MemberRequest) => `request:${row.id}`;

async function load(req): Promise<MemberRequest> {
  const { id } = req.params;
  const [row] = /^\d{1,9}$/.test(id) ? await db.select().from(memberRequests).where(eq(memberRequests.id, Number(id))).limit(1) : [];
  if (!row) throw httpError(404, 'This request no longer exists');
  return row;
}

async function loadToDecide(req) {
  const row = await load(req);
  if (row.user_id === req.session.userId) throw httpError(403, 'You cannot answer your own request. Somebody else has to.');
  if (row.state !== 'open') throw httpError(409, 'This request has already been answered');
  if (!await (await decider(req))(row)) throw httpError(404, 'This request no longer exists');
  return row;
}

async function toDecide(req) {
  const mayDecide = await decider(req);
  const open = await db.select().from(memberRequests).where(eq(memberRequests.state, 'open')).orderBy(asc(memberRequests.id));
  const allowed = await Promise.all(open.map(mayDecide));
  return open.filter((_row, i) => allowed[i]);
}

// ─── What there is ───────────────────────────────────────────────────────────

router.get('/', async (req: any, res) => {
  try {
    // Open ones first, so that the limit never hides one that can still be withdrawn.
    const mine = await db.select().from(memberRequests).where(eq(memberRequests.user_id, req.session.userId))
      .orderBy(desc(eq(memberRequests.state, 'open')), desc(memberRequests.id)).limit(50);
    const waiting = await toDecide(req);
    const names = await usernames([...mine.map((row) => row.decided_by_user_id), ...waiting.map((row) => row.user_id)]);
    res.json({
      mine: mine.map((row) => ({
        id: row.id, kind: row.kind, title: requestTitle(row), reason: row.reason, state: row.state, answer: row.answer, granted: grantedText(row),
        createdAt: row.created_at, decidedAt: row.decided_at, decidedBy: names.get(row.decided_by_user_id) || '',
      })),
      toDecide: waiting.map((row) => ({
        id: row.id, kind: row.kind, title: requestTitle(row), reason: row.reason, wanted: row.wanted, node: row.node, vmid: row.vmid,
        username: names.get(row.user_id) || '', problem: row.problem, createdAt: row.created_at,
      })),
    });
  } catch (err) { sendError(res, err); }
});

// For the menu and the overview.
router.get('/summary', async (req: any, res) => {
  try {
    const waiting = await toDecide(req);
    const names = await usernames(waiting.map((row) => row.user_id));
    const news = await db.select().from(userNews).where(eq(userNews.user_id, req.session.userId)).orderBy(desc(userNews.id)).limit(20);
    res.json({
      waiting: waiting.map((row) => ({ id: row.id, username: names.get(row.user_id) || '', title: requestTitle(row) })),
      news: news.map(({ id, title, body, path, created_at }) => ({ id, title, body, path, createdAt: created_at })),
    });
  } catch (err) { sendError(res, err); }
});

// Seen: exactly what was on the screen. Older ones may not have fitted in.
router.post('/news/seen', async (req: any, res) => {
  try {
    const seen = req.body?.ids;
    if (!Array.isArray(seen) || !seen.length || seen.length > 100 || !seen.every((id) => Number.isInteger(id) && id > 0 && id < 2 ** 31)) throw httpError(400, 'Invalid ids');
    await db.delete(userNews).where(and(eq(userNews.user_id, req.session.userId), inArray(userNews.id, seen)));
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

// ─── Asking ──────────────────────────────────────────────────────────────────

// Nothing to ask for when the person has it already.
async function assertMissing(userId: number, kind: string, wanted: Record<string, any>) {
  if (kind === 'right' && await userHasPermission(userId, wanted.right)) throw httpError(400, 'You already have this permission. Reload the page to use it.');
  if (kind !== 'quota') return;
  const quota = await getUserQuota(userId);
  for (const { key, limit, text } of LIMITS) {
    if (wanted[key] === undefined) continue;
    const now = quota?.isAdmin ? null : quota?.[limit] ?? null;
    if (now === null) throw httpError(400, `You have no such limit (${limitsText({ [key]: wanted[key] })})`);
    if (wanted[key] <= now) throw httpError(400, `Your limit is ${text(now)} already. Ask for more than that.`);
  }
}

// The VM a request is about, where it is now.
async function findVm(node: unknown, vmid: unknown) {
  const id = validateVmid(vmid);
  const vm = (await getAllVMs()).find((entry) => Number(entry.vmid) === id && nodeLookupCandidates(entry.nodeRef || entry.node).includes(String(node)));
  if (!vm) throw httpError(404, 'The portal cannot find this VM right now. Try again in a moment.');
  return { node: vm.nodeRef || vm.node, vmid: id, name: String(vm.name || `VM ${id}`) };
}

router.post('/', async (req: any, res) => {
  const { userId, username } = req.session;
  try {
    const body = validateObject<Record<string, any>>(req.body, { fields: ['kind', 'wanted', 'reason', 'node', 'vmid'], required: ['kind', 'wanted'] });
    const { kind } = body;
    if (!isKind(kind)) throw httpError(400, 'Choose what you want to ask for');
    let wanted = parseWanted(kind, body.wanted);
    const reason = boundedString(body.reason ?? '', { field: 'reason', max: MAX_TEXT });
    if (!reason) throw httpError(400, 'Say in a few words what you need it for');
    await assertMissing(userId, kind, wanted);

    const aboutVm = kind === 'port_forward' || (kind === 'access' && wanted.what === 'vm' && body.vmid);
    const op = kind === 'port_forward' ? 'vm.request.portForward' : 'vm.status';
    if (aboutVm && !await userCanPerformVmOp(userId, String(body.node), body.vmid, req.session.isAdmin, op)) throw httpError(403, 'You can only ask for this for a VM of your own');
    const vm = aboutVm ? await findVm(body.node, body.vmid) : null;
    if (vm) wanted = kind === 'port_forward' ? { ...wanted, vm: vm.name, vmid: vm.vmid } : { ...wanted, name: `${vm.name} (${vm.vmid})` };

    const store = async (tx: DbOrTx, node: string | null) => {
      // One at a time per person, so that the numbers below hold.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      const open = await tx.select().from(memberRequests).where(and(eq(memberRequests.user_id, userId), eq(memberRequests.state, 'open')));
      if (open.some((row) => row.kind === kind && row.node === node && row.vmid === (vm?.vmid ?? null) && requestTitle(row) === requestTitle({ kind, wanted }))) throw httpError(409, 'You have already asked for this. The answer is still to come.');
      if (open.length >= MAX_OPEN) throw httpError(409, `You have ${open.length} open requests. Wait for an answer, or withdraw one on the Requests page.`);
      const [{ n }] = await tx.select({ n: count() }).from(memberRequests)
        .where(and(eq(memberRequests.user_id, userId), gt(memberRequests.created_at, new Date(Date.now() - DAY_MS))));
      if (n >= MAX_PER_DAY) throw httpError(429, 'You have asked for a lot today. Try again tomorrow.');
      const [created] = await tx.insert(memberRequests).values({ user_id: userId, kind, wanted, reason, node, vmid: vm?.vmid ?? null }).returning();
      return created!;
    };
    const row = vm
      ? await withVmPolicyWrite(vm.node, vm.vmid, store, { userId, op })
      : await db.transaction((tx) => store(tx, null));

    await logAudit(req, 'request_create', auditTarget(row), reason, 'success', ref(row));
    const title = requestTitle(row);
    void notify('request.created', {
      domain: `${REQUEST_KINDS[kind]}, from ${username}`,
      detail: kind === 'access' || kind === 'other' ? 'Open the portal to read and answer it.' : title,
      mailDetail: `${title}\n\n${username} writes:\n${reason}`,
      url: portalLink('/requests'),
    });
    res.status(201).json({ id: row.id, title });
  } catch (err) { sendError(res, err); }
});

const close = (row: MemberRequest, set: Partial<MemberRequest>) => db.update(memberRequests)
  .set({ ...set, problem: '', node: null, vmid: null, decided_at: new Date() })
  .where(and(eq(memberRequests.id, row.id), eq(memberRequests.state, 'open')));

router.post('/:id/withdraw', async (req: any, res) => {
  try {
    const row = await load(req);
    if (row.user_id !== req.session.userId) throw httpError(404, 'This request no longer exists');
    await alone(row, async () => {
      if (!(await close(row, { state: 'withdrawn' })).rowCount) throw httpError(409, 'This request has already been answered');
    });
    await logAudit(req, 'request_withdraw', auditTarget(row), '', 'success', ref(row));
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

// ─── Answering ───────────────────────────────────────────────────────────────

router.get('/:id/choices', async (req: any, res) => {
  try { res.json(await choices(req, await loadToDecide(req))); }
  catch (err) { sendError(res, err); }
});

const answerText = (value: unknown) => boundedString(value ?? '', { field: 'answer', max: MAX_TEXT });

router.post('/:id/decline', requireInteractiveSession, async (req: any, res) => {
  try {
    const row = await loadToDecide(req);
    const answer = answerText(req.body?.answer);
    if (!answer) throw httpError(400, 'Say in a few words why');
    await alone(row, async () => {
      if (!(await close(row, { state: 'declined', answer, decided_by_user_id: req.session.userId })).rowCount) throw httpError(409, 'This request has already been answered');
    });
    await logAudit(req, 'request_decline', auditTarget(row), answer, 'success', ref(row));
    await tellMember(row.user_id, { title: `Your request was declined: ${REQUEST_KINDS[row.kind]}`, body: `${requestTitle(row)}\n${answer}`, path: '/requests' });
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

// Changing somebody's access asks for a recent sign-in, as on the Users page.
const CONFIRMED = ['quota', 'right', 'access'];

router.post('/:id/approve', requireInteractiveSession, async (req: any, res) => {
  let row: MemberRequest;
  try {
    row = await loadToDecide(req);
    if (CONFIRMED.includes(row.kind)) {
      let confirmed = false;
      requireRecentReauthentication(req, res, () => { confirmed = true; });
      if (!confirmed) return;
    }
    if (answering.has(row.id)) throw httpError(409, 'Somebody is answering this request right now');
  } catch (err) { return sendError(res, err); }

  answering.add(row.id);
  try {
    // Somebody else may have answered it since it was read.
    if ((await load(req)).state !== 'open') throw httpError(409, 'This request has already been answered');
    const answer = answerText(req.body?.answer);
    const { granted, path } = await grant(req, row, req.body?.values ?? {});
    await close(row, { state: 'approved', granted, answer, decided_by_user_id: req.session.userId });
    const given = grantedText({ kind: row.kind, granted });
    await logAudit(req, 'request_approve', auditTarget(row), [given, answer].filter(Boolean).join(' '), 'success', ref(row));
    await tellMember(row.user_id, { title: `Your request was approved: ${REQUEST_KINDS[row.kind]}`, body: [requestTitle(row), given, answer].filter(Boolean).join('\n'), path });
    res.json({ ok: true, granted: given });
  } catch (err) {
    // It stays open, with the reason for whoever looks at it next.
    const { error } = errorPayload(err);
    if (!(err instanceof ValidationError)) {
      await db.update(memberRequests).set({ problem: String(error).slice(0, MAX_TEXT) }).where(and(eq(memberRequests.id, row.id), eq(memberRequests.state, 'open'))).catch(() => {});
      await logAudit(req, 'request_approve_failed', auditTarget(row), String(error).slice(0, MAX_TEXT), 'failed', ref(row)).catch(() => {});
    }
    sendError(res, err);
  } finally {
    answering.delete(row.id);
  }
});

export default router;
