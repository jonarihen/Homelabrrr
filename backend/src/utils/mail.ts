// SMTP settings and delivery. Everything goes through one relay an administrator sets up.

import nodemailer from 'nodemailer';
import { and, asc, count, desc, eq, gt, inArray, lt, lte, ne } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { mailConfig, mailOutbox, userEmails } from '../db/schema/index.ts';
import { httpError } from './httpError.ts';
import { normalizeTopics, type MailTopic } from './mailTopics.ts';
import { render, type Message } from './mailTemplate.ts';
import { sanitizeError } from './sanitize.ts';
import { decryptSecret, encryptSecret } from './secrets.ts';

export type MailConfig = typeof mailConfig.$inferSelect;
export { render, type Message };

const EMPTY: MailConfig = {
  id: 1, enabled: false, host: '', port: 587, security: 'starttls', username: '', password: '', from_address: '', from_name: 'Homelabrrr', updated_at: new Date(0),
};

// ─── Settings ────────────────────────────────────────────────────────────────

export async function getMailConfig(): Promise<MailConfig> {
  const [row] = await db.select().from(mailConfig).where(eq(mailConfig.id, 1)).limit(1);
  return row ?? EMPTY;
}

export async function mailEnabled() {
  return (await getMailConfig()).enabled;
}

/** A single, plain address: no display name, list or control characters. */
export function isEmailAddress(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254
    && /^[^\s@<>(),;:"\\[\]]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value);
}

export async function saveMailConfig(input: any): Promise<MailConfig> {
  const current = await getMailConfig();
  const text = (value: unknown, fallback: string) => (value === undefined ? fallback : String(value).trim());
  const next = {
    enabled: input.enabled === undefined ? current.enabled : input.enabled === true,
    host: text(input.host, current.host).toLowerCase(),
    port: input.port === undefined ? current.port : Number(input.port),
    security: text(input.security, current.security),
    username: text(input.username, current.username),
    from_address: text(input.fromAddress, current.from_address),
    from_name: text(input.fromName, current.from_name) || 'Homelabrrr',
  };
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(next.host)) throw httpError(400, 'Enter the server name, such as smtp.example.com');
  if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw httpError(400, 'The port must be between 1 and 65535');
  if (!['starttls', 'tls'].includes(next.security)) throw httpError(400, 'Choose STARTTLS or TLS');
  if (!isEmailAddress(next.from_address)) throw httpError(400, 'Enter a valid sender address');
  if (/[\r\n]/.test(next.from_name) || next.from_name.length > 100) throw httpError(400, 'The sender name is not valid');

  // An empty password keeps the saved one, but only for the server and account
  // it was entered for: otherwise it could be sent to any server by changing the name.
  const typed = typeof input.password === 'string' ? input.password : '';
  const moved = next.host !== current.host || next.port !== current.port || next.username !== current.username || next.security !== current.security;
  let password = current.password;
  if (!next.username) password = '';
  else if (typed) password = encryptSecret(typed) as string;
  else if (moved || !current.password) throw httpError(400, current.password ? 'Enter the password again, because the server or user name changed' : 'Enter the password');

  const values = { ...next, password, updated_at: new Date() };
  const [row] = await db.insert(mailConfig).values({ id: 1, ...values }).onConflictDoUpdate({ target: mailConfig.id, set: values }).returning();
  return row!;
}

// ─── Sending ─────────────────────────────────────────────────────────────────

export async function sendNow(config: MailConfig, to: string, mail: { subject: string; text: string; html: string }) {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === 'tls',
    requireTLS: true, // never fall back to an unencrypted connection
    auth: config.username ? { user: config.username, pass: decryptSecret(config.password) as string } : undefined,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: process.env.ALLOW_INSECURE_UPSTREAM_TLS !== 'true' },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    await transport.sendMail({
      from: { name: config.from_name, address: config.from_address },
      to: { name: '', address: to },
      ...mail,
      headers: { 'Auto-Submitted': 'auto-generated' }, // no out-of-office replies
    });
  } finally {
    transport.close();
  }
}

// ─── Outbox ──────────────────────────────────────────────────────────────────

const TICK_MS = 30_000;
const RETRY_MINUTES = [1, 5, 15, 60, 180];
const STALE_MS = 24 * 60 * 60_000; // old news helps nobody
const KEEP_MS = 7 * 24 * 60 * 60_000;
// Something that keeps going up and down must not fill a mailbox, or get the
// sender's account blocked. Per kind, so noise about one thing cannot use up
// the room for another.
const MAX_PER_HOUR = 20;

let timer: ReturnType<typeof setInterval> | null = null;
let draining: Promise<void> | null = null;
let stopping = false;

/** Queue a message for users. Callers have already checked that they want it. */
export async function queueMail({ kind, topic }: { kind: string; topic: MailTopic }, userIds: number[], message: Message) {
  if (!userIds.length) return 0;
  const recent = await db.select({ user_id: mailOutbox.user_id, n: count() }).from(mailOutbox)
    .where(and(eq(mailOutbox.kind, kind), inArray(mailOutbox.user_id, userIds), gt(mailOutbox.created_at, new Date(Date.now() - 60 * 60_000))))
    .groupBy(mailOutbox.user_id);
  const full = new Set(recent.filter((row) => row.n >= MAX_PER_HOUR).map((row) => row.user_id));
  if (full.size) console.warn(`[mail] hourly limit reached for ${full.size} user(s), "${message.title.slice(0, 80)}" not sent to them`);
  const mail = render(message);
  const rows = userIds.filter((id) => !full.has(id)).map((user_id) => ({ user_id, kind, topic, ...mail }));
  if (!rows.length) return 0;
  await db.insert(mailOutbox).values(rows);
  void deliverMail();
  return rows.length;
}

async function deliverDue() {
  const now = new Date();
  await db.delete(mailOutbox).where(and(ne(mailOutbox.status, 'queued'), lt(mailOutbox.created_at, new Date(now.getTime() - KEEP_MS))));
  const config = await getMailConfig();
  if (!config.enabled) return;
  await db.update(mailOutbox).set({ status: 'failed', last_error: 'Not delivered within a day' })
    .where(and(eq(mailOutbox.status, 'queued'), lt(mailOutbox.created_at, new Date(now.getTime() - STALE_MS))));
  while (!stopping) {
    const [item] = await db.select({ mail: mailOutbox, address: userEmails.address, topics: userEmails.topics }).from(mailOutbox)
      .leftJoin(userEmails, eq(userEmails.user_id, mailOutbox.user_id))
      .where(and(eq(mailOutbox.status, 'queued'), lte(mailOutbox.next_attempt_at, new Date()))).orderBy(asc(mailOutbox.id)).limit(1);
    if (!item) return;
    const { mail, address, topics } = item;
    const update = (set: Partial<typeof mailOutbox.$inferInsert>) => db.update(mailOutbox).set(set).where(eq(mailOutbox.id, mail.id));
    if (!address) { await update({ status: 'dropped', text: '', html: '' }); continue; }
    if (!normalizeTopics(topics)[mail.topic as MailTopic]) { await update({ status: 'dropped', text: '', html: '' }); continue; }
    try {
      await sendNow(config, address, mail);
      // The text is not needed any more; the row stays for the hourly limit.
      await update({ status: 'sent', text: '', html: '', last_error: '' });
    } catch (err: any) {
      const refused = err.responseCode >= 500 && ['RCPT TO', 'DATA'].includes(err.command);
      const wait = RETRY_MINUTES[mail.attempts];
      await update({
        attempts: mail.attempts + 1, last_error: sanitizeError(err.message).slice(0, 500),
        ...(refused || wait === undefined ? { status: 'failed' } : { next_attempt_at: new Date(Date.now() + wait * 60_000) }),
      });
      console.warn(`[mail] delivery failed: ${err.code || ''} ${err.responseCode || ''}`.trim());
      // Not about this message: the server is unreachable or refuses the login.
      if (!refused) return;
    }
  }
}

/** Send what is due. Runs once at a time; resolves when it is done. */
export function deliverMail(): Promise<void> {
  if (!draining) {
    draining = deliverDue()
      .catch((err) => console.warn(`[mail] outbox failed: ${err.message}`))
      .finally(() => { draining = null; });
  }
  return draining;
}

export async function outboxStatus() {
  const rows = await db.select({ status: mailOutbox.status, n: count() }).from(mailOutbox)
    .where(gt(mailOutbox.created_at, new Date(Date.now() - KEEP_MS))).groupBy(mailOutbox.status);
  const of = (status: string) => rows.find((row) => row.status === status)?.n ?? 0;
  const [last] = await db.select({ error: mailOutbox.last_error }).from(mailOutbox)
    .where(ne(mailOutbox.last_error, '')).orderBy(desc(mailOutbox.id)).limit(1);
  return { queued: of('queued'), sent: of('sent'), failed: of('failed'), lastError: last?.error || '' };
}

export function startMailDelivery() {
  stopping = false;
  timer = setInterval(() => { void deliverMail(); }, TICK_MS);
  timer.unref?.();
}

export async function stopMailDelivery() {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = null;
  await draining;
}
