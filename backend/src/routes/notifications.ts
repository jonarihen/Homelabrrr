import { createHash, randomInt } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { and, eq, gt, isNotNull, lt, sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { userEmails, users, notificationWebhooks } from '../db/schema/index.ts';
import { requireAuth, requireAdmin, requireInteractiveSession } from '../middleware/auth.ts';
import { sanitizeError } from '../utils/sanitize.ts';
import { logAudit } from '../utils/audit.ts';
import { encryptSecret, decryptSecret } from '../utils/secrets.ts';
import { EVENT_TYPES, sendTestWebhook } from '../utils/notify.ts';
import { httpError, sendError } from '../utils/httpError.ts';
import { getMailConfig, isEmailAddress, mailEnabled, outboxStatus, render, saveMailConfig, sendNow } from '../utils/mail.ts';
import { MAIL_TOPICS, normalizeTopics } from '../utils/mailTopics.ts';

const router = Router();
router.use(requireAuth);

const VALID_EVENT_KEYS = new Set(EVENT_TYPES.map(e => e.key));

// The stored URL is a channel secret — never return it. Show only a masked hint
// so admins can tell webhooks apart.
function maskUrl(encrypted) {
  try {
    const url = decryptSecret(encrypted);
    const m = url.match(/\/webhooks\/(\d+)\//);
    if (m) return `discord.com/api/webhooks/${m[1]}/••••••`;
    return `${url.slice(0, 24)}…`;
  } catch {
    return '••••••';
  }
}

// event_types is a jsonb column: it arrives as an array already, no parsing.
function eventTypesOf(value) {
  return Array.isArray(value) ? value : [];
}

function sanitizeEventTypes(input) {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.filter(k => VALID_EVENT_KEYS.has(k)))];
}

function isValidWebhookUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return /(^|\.)discord(app)?\.com$/i.test(u.hostname);
  } catch {
    return false;
  }
}

function serializeWebhook(row) {
  return {
    id: row.id,
    name: row.name,
    eventTypes: eventTypesOf(row.event_types),
    enabled: !!row.enabled,
    urlHint: maskUrl(row.url),
    createdAt: row.created_at,
  };
}

async function getWebhook(id) {
  // PostgreSQL rejects a NaN integer parameter, so parse defensively — a
  // non-numeric route id resolves to "not found" (a 404), never a 500.
  const parsed = Number.parseInt(id, 10);
  if (!Number.isInteger(parsed)) return undefined;
  const [row] = await db.select().from(notificationWebhooks)
    .where(eq(notificationWebhooks.id, parsed)).limit(1);
  return row;
}

// ─── Event catalogue (any authenticated user — used by the opt-out UI too) ────

router.get('/event-types', (req, res) => {
  res.json(EVENT_TYPES.map(({ key, label, category, ownerScoped }) => ({ key, label, category, ownerScoped })));
});

// ─── Per-user notification preferences ───────────────────────────────────────

async function preferences(userId: number) {
  const [user] = await db.select({ notify_opt_out: users.notify_opt_out }).from(users).where(eq(users.id, userId)).limit(1);
  const [mail] = await db.select().from(userEmails).where(eq(userEmails.user_id, userId)).limit(1);
  return {
    optOut: !!user?.notify_opt_out,
    mail: {
      available: await mailEnabled(),
      address: mail?.address || null,
      pending: mail?.pending_address && mail.code_expires_at && mail.code_expires_at.getTime() > Date.now() ? mail.pending_address : null,
      topics: normalizeTopics(mail?.topics),
    },
    topics: MAIL_TOPICS.map(({ key, label, about }) => ({ key, label, about })),
  };
}

router.get('/preferences', async (req, res) => {
  res.json(await preferences(req.session.userId));
});

router.put('/preferences', async (req, res) => {
  const { userId } = req.session;
  const { optOut, topics } = req.body || {};
  if (optOut !== undefined) await db.update(users).set({ notify_opt_out: !!optOut }).where(eq(users.id, userId));
  if (topics && typeof topics === 'object') {
    // Only known topics with a real yes or no; the others keep their value.
    const changes = Object.fromEntries(MAIL_TOPICS.filter(({ key }) => typeof topics[key] === 'boolean').map(({ key }) => [key, topics[key]]));
    await db.insert(userEmails).values({ user_id: userId, topics: changes })
      .onConflictDoUpdate({ target: userEmails.user_id, set: { topics: sql`${userEmails.topics} || ${JSON.stringify(changes)}::jsonb` } });
  }
  res.json(await preferences(userId));
});

// ─── The user's own mail address ─────────────────────────────────────────────
// Nothing is sent to an address before its owner typed the code from it, so
// nobody can point the portal's mail at somebody else.

const CODE_MINUTES = 30;
const CODE_ATTEMPTS = 5;
const hashCode = (userId: number, code: string) => createHash('sha256').update(`${userId}:${code}`).digest('hex');
const perUser = (max: number, minutes: number, error: string) => rateLimit({
  windowMs: minutes * 60_000, max, standardHeaders: true, legacyHeaders: false, message: { error },
  keyGenerator: (req: any) => `user:${req.session.userId}`,
});
const codeLimiter = perUser(5, 60, 'Too many codes requested. Try again in an hour.');
const testLimiter = perUser(10, 10, 'Too many test mails. Try again in a few minutes.');

router.post('/mail/address', requireInteractiveSession, codeLimiter, async (req, res) => {
  const { userId } = req.session;
  const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
  try {
    if (!isEmailAddress(address)) throw httpError(400, 'Enter a valid mail address');
    const config = await getMailConfig();
    if (!config.enabled) throw httpError(409, 'Mail is not set up on this portal');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const pending = { pending_address: address, code_hash: hashCode(userId, code), code_expires_at: new Date(Date.now() + CODE_MINUTES * 60_000), code_attempts: 0 };
    await db.insert(userEmails).values({ user_id: userId, ...pending }).onConflictDoUpdate({ target: userEmails.user_id, set: pending });
    try {
      await sendNow(config, address, render({
        title: `${code} is your code`,
        body: `Enter this code in the portal to confirm this address: ${code}\n\nIt works for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this mail; you will not get any more.`,
        reason: 'Somebody entered this address in their account.',
        settings: false,
      }));
    } catch (err) {
      console.warn(`[mail] confirmation failed: ${err.message}`);
      throw httpError(502, 'The mail could not be sent. Check the address, or tell an administrator.');
    }
    await logAudit(req, 'user_mail_code_sent', String(userId), '');
    res.json(await preferences(userId));
  } catch (err) { sendError(res, err); }
});

router.post('/mail/address/confirm', requireInteractiveSession, async (req, res) => {
  const { userId } = req.session;
  const code = String(req.body?.code || '').replace(/\s/g, '');
  try {
    // Count the attempt first, so parallel guesses cannot share one.
    const [row] = await db.update(userEmails).set({ code_attempts: sql`${userEmails.code_attempts} + 1` })
      .where(and(eq(userEmails.user_id, userId), isNotNull(userEmails.code_hash), gt(userEmails.code_expires_at, new Date()), lt(userEmails.code_attempts, CODE_ATTEMPTS))).returning();
    if (!row) throw httpError(400, 'The code has expired. Ask for a new one.');
    if (hashCode(userId, code) !== row.code_hash) {
      throw httpError(400, row.code_attempts >= CODE_ATTEMPTS ? 'Wrong code. Ask for a new one.' : 'Wrong code. Try again.');
    }
    await db.update(userEmails)
      .set({ address: row.pending_address, verified_at: new Date(), pending_address: null, code_hash: null, code_expires_at: null, code_attempts: 0 })
      .where(and(eq(userEmails.user_id, userId), eq(userEmails.code_hash, row.code_hash)));
    await logAudit(req, 'user_mail_confirmed', String(userId), '');
    res.json(await preferences(userId));
  } catch (err) { sendError(res, err); }
});

// Removes the address, or only the one waiting for its code (?pending=1).
router.delete('/mail/address', requireInteractiveSession, async (req, res) => {
  const { userId } = req.session;
  const unconfirmed = { pending_address: null, code_hash: null, code_expires_at: null, code_attempts: 0 };
  await db.update(userEmails).set(req.query.pending === '1' ? unconfirmed : { ...unconfirmed, address: null, verified_at: null })
    .where(eq(userEmails.user_id, userId));
  await logAudit(req, 'user_mail_removed', String(userId), '');
  res.json(await preferences(userId));
});

// ─── Mail server (admin only) ────────────────────────────────────────────────

async function serializeMailConfig() {
  const config = await getMailConfig();
  return {
    enabled: config.enabled, host: config.host, port: config.port, security: config.security, username: config.username,
    hasPassword: !!config.password, fromAddress: config.from_address, fromName: config.from_name, outbox: await outboxStatus(),
  };
}

router.get('/mail', requireAdmin, async (req, res) => {
  res.json(await serializeMailConfig());
});

router.put('/mail', requireAdmin, requireInteractiveSession, async (req, res) => {
  try {
    const saved = await saveMailConfig(req.body || {});
    await logAudit(req, 'mail_config_update', saved.host, `${saved.enabled ? 'on' : 'off'} port=${saved.port} ${saved.security} from=${saved.from_address}`);
    res.json(await serializeMailConfig());
  } catch (err) { sendError(res, err); }
});

router.post('/mail/test', requireAdmin, requireInteractiveSession, testLimiter, async (req, res) => {
  const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
  try {
    if (!isEmailAddress(to)) throw httpError(400, 'Enter a valid mail address');
    const config = await getMailConfig();
    if (!config.host) throw httpError(400, 'Save the mail server first');
    await sendNow(config, to, render({ title: 'Test mail', body: 'Mail from the portal works.', reason: 'An administrator sent this test.', settings: false }));
    await logAudit(req, 'mail_test', config.host, '');
    res.json({ ok: true });
  } catch (err) {
    // The server's own answer is what helps to fix the settings.
    if (err.statusCode) sendError(res, err);
    else res.status(502).json({ error: sanitizeError(err.message) });
  }
});

// ─── Webhook management (admin only) ─────────────────────────────────────────

router.get('/webhooks', requireAdmin, async (req, res) => {
  const rows = await db.select().from(notificationWebhooks)
    .orderBy(notificationWebhooks.name, notificationWebhooks.id);
  res.json(rows.map(serializeWebhook));
});

router.post('/webhooks', requireAdmin, async (req, res) => {
  const { name, url, eventTypes, enabled } = req.body;
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Name is required' });
  if (!isValidWebhookUrl(String(url || '').trim())) {
    return res.status(400).json({ error: 'A valid Discord webhook URL (https://discord.com/api/webhooks/…) is required' });
  }

  const [inserted] = await db.insert(notificationWebhooks).values({
    name: String(name).trim(),
    url: encryptSecret(String(url).trim()),
    event_types: sanitizeEventTypes(eventTypes),
    enabled: enabled !== false,
  }).returning({ id: notificationWebhooks.id });

  await logAudit(req, 'notification_webhook_create', String(inserted.id), String(name).trim());
  res.json(serializeWebhook(await getWebhook(inserted.id)));
});

router.put('/webhooks/:id', requireAdmin, async (req, res) => {
  const existing = await getWebhook(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Webhook not found' });

  const name = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
  if (!name) return res.status(400).json({ error: 'Name is required' });

  const eventTypes = req.body.eventTypes !== undefined
    ? sanitizeEventTypes(req.body.eventTypes)
    : eventTypesOf(existing.event_types);
  const enabled = req.body.enabled !== undefined ? !!req.body.enabled : existing.enabled;

  // Only replace the URL when a new, real one is supplied — the client sends
  // back the masked hint unchanged when the admin doesn't rotate it.
  let url = existing.url;
  const submittedUrl = req.body.url !== undefined ? String(req.body.url).trim() : '';
  if (submittedUrl && !submittedUrl.includes('•')) {
    if (!isValidWebhookUrl(submittedUrl)) {
      return res.status(400).json({ error: 'A valid Discord webhook URL is required' });
    }
    url = encryptSecret(submittedUrl);
  }

  await db.update(notificationWebhooks)
    .set({ name, url, event_types: eventTypes, enabled })
    .where(eq(notificationWebhooks.id, existing.id));

  await logAudit(req, 'notification_webhook_update', String(existing.id), name);
  res.json(serializeWebhook(await getWebhook(existing.id)));
});

router.delete('/webhooks/:id', requireAdmin, async (req, res) => {
  const existing = await getWebhook(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Webhook not found' });
  await db.delete(notificationWebhooks).where(eq(notificationWebhooks.id, existing.id));
  await logAudit(req, 'notification_webhook_delete', String(existing.id), existing.name);
  res.json({ ok: true });
});

router.post('/webhooks/:id/test', requireAdmin, async (req, res) => {
  const existing = await getWebhook(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Webhook not found' });
  try {
    await sendTestWebhook(decryptSecret(existing.url));
    await logAudit(req, 'notification_webhook_test', String(existing.id), existing.name);
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: sanitizeError(err.message) });
  }
});

export default router;
