import { eq, or } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { userEmails, userNews, users, notificationWebhooks, vmAssignments } from '../db/schema/index.ts';
import { decryptSecret } from './secrets.ts';
import { getHosts, getHostStatus } from '../proxmox.ts';
import { mailEnabled, queueMail, type Message } from './mail.ts';
import { MAIL_TOPICS, normalizeTopics, topicOf } from './mailTopics.ts';
import { decodeNodeRef } from './nodeRef.ts';
import { portalLink } from './portalLink.ts';

export { portalLink };

// ─── Event type registry ─────────────────────────────────────────────────────
// The portal events that can be routed to Discord channels and to people's mail
// (who gets which mail: mailRecipients below and utils/mailTopics.ts).
// `ownerScoped` events are about one user's own resource — the resource owner
// can opt out of them (users.notify_opt_out) so nothing about their VMs is
// broadcast. Non-scoped events (health/security/notices) always send.
export const EVENT_TYPES = [
  { key: 'deployment.finished', label: 'VM deployment finished', category: 'deployment', ownerScoped: true },
  { key: 'deployment.failed', label: 'VM deployment failed', category: 'deployment', ownerScoped: true },
  { key: 'backup.created', label: 'Backup created', category: 'backup', ownerScoped: true },
  { key: 'backup.failed', label: 'Backup failed', category: 'backup', ownerScoped: true },
  // Set by users on their VM (alarmMonitor.ts); a channel only gets them when an
  // administrator routes them there and the user picked Discord for the alarm.
  { key: 'vm.alarm', label: 'VM alarms that users send to Discord', category: 'alarm', ownerScoped: true },
  { key: 'node.unreachable', label: 'Node unreachable', category: 'health', ownerScoped: false },
  { key: 'node.recovered', label: 'Node recovered', category: 'health', ownerScoped: false },
  { key: 'notice.published', label: 'New notice published', category: 'notice', ownerScoped: false },
  // Who wants what, without the member's own words: the channel is shared, and
  // Discord would format them.
  { key: 'request.created', label: 'New request from a member', category: 'request', ownerScoped: false },
  { key: 'security.lockout', label: 'Account locked out', category: 'security', ownerScoped: false },
  // Deduplicated: one notice per persistent failure streak, one on recovery.
  // Normal power-mode changes stay in operation history, never here.
  { key: 'hardware.power_control_failing', label: 'Power mode control failing', category: 'health', ownerScoped: false },
  { key: 'hardware.power_control_recovered', label: 'Power mode control recovered', category: 'health', ownerScoped: false },
  // Private owner alert: ElOverblik polling paused until the owner reconnects
  // or reselects the meter. Carries no meter ID, token or household data.
  { key: 'energy.meter_attention', label: 'Electricity meter sync needs attention', category: 'energy', ownerScoped: false },
  // TIE-IN (#21 — lease expiry): the event type is registered now so admins can
  // pre-select a channel for it, but the emit call site lives in the lease
  // tracker from #21 and is wired in when that branch merges. See PR notes.
  { key: 'lease.expiring', label: 'Lease expiry warning', category: 'lease', ownerScoped: true },
];

const EVENT_BY_KEY = new Map(EVENT_TYPES.map(e => [e.key, e]));

// Discord embed accent colors (decimal RGB) — mirrors the AARIS status palette.
const COLORS = {
  success: 0x3fd97f, // --ok
  failure: 0xe5484d, // red
  warning: 0xffb224, // --warning (amber)
  info: 0x5865f2,    // discord blurple
};

// Loose payload shape — call sites pass ad-hoc event context.
export interface NotifyPayload {
  vm?: unknown;
  domain?: unknown;
  owner?: unknown;
  status?: unknown;
  detail?: unknown;
  url?: string;
  ownerUserId?: number | null;
  /** Mail only: the account an event is about, or the host it happened on. */
  accountUserId?: number | null;
  hostId?: number;
  /** Only this node of the host, instead of all of it. */
  nodeName?: string;
  /** Names of the host's nodes, to place assignments stored without a host. */
  hostNodes?: string[];
  /** Mail only: instead of `detail`. Mail is private and shows it as plain text. */
  mailDetail?: string;
  /** Discord only: replaces the event's own title and colour. */
  title?: string;
  tone?: keyof typeof COLORS;
  [key: string]: unknown;
}

interface DiscordEmbedField { name: string; value: string; inline?: boolean }
interface DiscordEmbed {
  title: string;
  color: number;
  timestamp: string;
  footer: { text: string };
  description?: string;
  fields?: DiscordEmbedField[];
  url?: string;
}

function colorForEvent(key: string, status: unknown): number {
  if (key === 'deployment.failed' || key === 'backup.failed'
    || key === 'node.unreachable' || key === 'security.lockout' || key === 'hardware.power_control_failing') return COLORS.failure;
  if (key === 'node.recovered' || key === 'backup.created' || key === 'hardware.power_control_recovered') return COLORS.success;
  if (key === 'deployment.finished') return status === 'warning' ? COLORS.warning : COLORS.success;
  if (key === 'lease.expiring' || key === 'energy.meter_attention') return COLORS.warning;
  return COLORS.info;
}

function buildEmbed(eventType: string, payload: NotifyPayload): DiscordEmbed {
  const meta = EVENT_BY_KEY.get(eventType);
  const fields: DiscordEmbedField[] = [];
  const resource = payload.vm || payload.domain;
  if (resource) fields.push({ name: payload.vm ? 'VM' : 'Resource', value: String(resource).slice(0, 256), inline: true });
  if (payload.owner) fields.push({ name: 'Owner', value: String(payload.owner).slice(0, 256), inline: true });
  if (payload.status) fields.push({ name: 'Status', value: String(payload.status).slice(0, 256), inline: true });

  const embed: DiscordEmbed = {
    title: (payload.title || meta?.label || eventType).slice(0, 256),
    color: payload.tone ? COLORS[payload.tone] : colorForEvent(eventType, payload.status),
    timestamp: new Date().toISOString(),
    footer: { text: 'Homelabrrr' },
  };
  if (payload.detail) embed.description = String(payload.detail).slice(0, 2048);
  if (fields.length) embed.fields = fields;
  if (payload.url) embed.url = payload.url; // makes the embed title a link
  return embed;
}

// ─── In-memory queue / rate limiter (per webhook) ────────────────────────────
// Discord allows ~30 requests/min per webhook. Each webhook gets its own queue
// and a sliding-window send log; the drain loop paces sends so a burst of
// events never trips Discord's rate limit. State is in-memory only — dropped
// events on restart are acceptable for notifications.
const RATE_MAX = 28;            // stay safely under Discord's ~30/min
const RATE_WINDOW_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_QUEUE = 200;          // drop-and-log if a webhook is wedged

interface WebhookWorker {
  queue: { url: string; body: unknown }[];
  sends: number[];  // epoch-ms timestamps of recent sends (sliding window)
  running: boolean;
}

const workers = new Map<number, WebhookWorker>();

function workerFor(id: number): WebhookWorker {
  let w = workers.get(id);
  if (!w) { w = { queue: [], sends: [], running: false }; workers.set(id, w); }
  return w;
}

async function postJson(url: string, body: unknown): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Discord webhook returned HTTP ${res.status}${text ? ` ${text.slice(0, 200)}` : ''}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function drain(id: number): Promise<void> {
  const w = workerFor(id);
  if (w.running) return;
  w.running = true;
  try {
    while (w.queue.length) {
      const now = Date.now();
      w.sends = w.sends.filter(t => now - t < RATE_WINDOW_MS);
      if (w.sends.length >= RATE_MAX) {
        const wait = RATE_WINDOW_MS - (now - w.sends[0]) + 50;
        await new Promise(r => setTimeout(r, wait));
        continue;
      }
      const item = w.queue.shift()!;
      w.sends.push(Date.now());
      try {
        await postJson(item.url, item.body);
      } catch (err) {
        console.warn(`[notify] webhook ${id} send failed: ${(err as Error).message}`);
      }
    }
  } finally {
    w.running = false;
  }
}

function enqueue(id: number, url: string, body: unknown): void {
  const w = workerFor(id);
  if (w.queue.length >= MAX_QUEUE) {
    console.warn(`[notify] webhook ${id} queue full — dropping event`);
    return;
  }
  w.queue.push({ url, body });
  drain(id).catch(err => console.warn(`[notify] drain error: ${err.message}`));
}

// ─── Public fire-and-forget entrypoint ───────────────────────────────────────
// notify()'s promise NEVER rejects — every failure (including the DB reads) is
// caught here, so a webhook/config failure must not break provisioning,
// backups, or auth. Call it inline without await right next to the
// corresponding logAudit call; awaiting it is also safe.
export async function notify(eventType: string, payload: NotifyPayload = {}): Promise<void> {
  const meta = EVENT_BY_KEY.get(eventType);
  if (!meta) return;
  for (const [channel, send] of [['webhook', toWebhooks], ['mail', toMail]] as const) {
    try { await send(eventType, meta, payload); }
    // A notifier failure must NEVER surface to the calling flow.
    catch (err) { console.warn(`[notify] ${channel} failed for ${eventType}: ${(err as Error).message}`); }
  }
}

type EventType = (typeof EVENT_TYPES)[number];

export async function webhooksFor(eventType: string) {
  const rows = await db.select().from(notificationWebhooks).where(eq(notificationWebhooks.enabled, true));
  // event_types is jsonb — already an array; guard against odd stored shapes.
  return rows.filter((row) => Array.isArray(row.event_types) && row.event_types.includes(eventType));
}

async function toWebhooks(eventType: string, meta: EventType, payload: NotifyPayload) {
  // Per-user opt-out: suppress owner-scoped events when the resource owner
  // has opted out of notifications about their own resources.
  if (meta.ownerScoped && payload.ownerUserId) {
    const [row] = await db.select({ notify_opt_out: users.notify_opt_out })
      .from(users).where(eq(users.id, payload.ownerUserId)).limit(1);
    if (row?.notify_opt_out) return;
  }

  const body = { embeds: [buildEmbed(eventType, payload)] };

  for (const wh of await webhooksFor(eventType)) {
    let url;
    try { url = decryptSecret(wh.url); } catch { continue; }
    if (!url) continue;

    enqueue(wh.id, url, body);
  }
}

// ─── Mail ────────────────────────────────────────────────────────────────────

// Whom an event concerns. Mail is private, so this decides who may know:
//   a notice            everyone
//   somebody's own VM   its owner
//   a host or node      people with a VM on it, and administrators
//   anything else       administrators, plus the account it is about
async function mailAudience(eventType: string, meta: EventType, payload: NotifyPayload): Promise<{ id: number; isAdmin: boolean }[]> {
  const confirmed = db.select({ id: users.id, isAdmin: users.is_admin, topics: userEmails.topics, address: userEmails.address })
    .from(userEmails).innerJoin(users, eq(users.id, userEmails.user_id)).$dynamic();
  // Anybody can type a name that does not exist; that is no news.
  if (eventType === 'security.lockout' && !payload.accountUserId) return [];
  let rows;
  if (eventType === 'notice.published') rows = await confirmed;
  else if (meta.ownerScoped && payload.ownerUserId) rows = await confirmed.where(eq(users.id, payload.ownerUserId));
  else if (payload.hostId !== undefined) {
    const affected = await usersOnHost(payload.hostId, payload);
    rows = (await confirmed).filter((row) => row.isAdmin || affected.has(row.id));
  } else rows = await confirmed.where(payload.accountUserId ? or(eq(users.is_admin, true), eq(users.id, payload.accountUserId)) : eq(users.is_admin, true));
  const topic = topicOf(eventType, payload.status);
  return rows.filter((row) => row.address && topic && normalizeTopics(row.topics)[topic]).map((row) => ({ id: row.id, isAdmin: !!row.isAdmin }));
}

// Assignments from before hosts had numbers carry only the node's name. With a
// single host there is no doubt; otherwise the name has to be one of its nodes.
async function usersOnHost(hostId: number, { nodeName, hostNodes = [] }: NotifyPayload) {
  const [assignments, hosts] = await Promise.all([
    db.selectDistinct({ userId: vmAssignments.user_id, node: vmAssignments.node }).from(vmAssignments), getHosts(),
  ]);
  return new Set(assignments.filter(({ node }) => {
    const ref = decodeNodeRef(node);
    const onHost = ref.hostId === null ? hosts.length <= 1 || hostNodes.includes(ref.nodeName) : ref.hostId === hostId;
    return onHost && (!nodeName || ref.nodeName === nodeName);
  }).map(({ userId }) => userId));
}

// Preview uses the same notice message as delivery, without looking up recipients.
export function noticeMessage(title: string, body: string, level: unknown): Message {
  const topic = MAIL_TOPICS.find(entry => entry.key === topicOf('notice.published', level))!;
  return { title, body, notice: true, reason: `You get this mail because "${topic.label}" is on.` };
}

async function toMail(eventType: string, meta: EventType, payload: NotifyPayload) {
  const topic = MAIL_TOPICS.find((entry) => entry.key === topicOf(eventType, payload.status));
  if (!topic || !await mailEnabled()) return;
  const audience = await mailAudience(eventType, meta, payload);
  if (!audience.length) return;
  const subject = payload.vm || payload.domain;
  const detail = String(payload.mailDetail || payload.detail || '');
  const message: Message = eventType === 'notice.published'
    ? noticeMessage(String(subject || meta.label), detail, payload.status)
    : {
      title: `${meta.label}${subject ? `: ${subject}` : ''}`,
      body: detail.slice(0, 4000),
      facts: payload.status ? [['Status', String(payload.status).slice(0, 256)]] : [],
      reason: `You get this mail because "${topic.label}" is on.`,
    };
  // Only administrators can open the admin pages.
  const adminLink = !!payload.url && new URL(payload.url).pathname.startsWith('/admin/');
  await queueMail({ kind: eventType, topic: topic.key }, audience.filter((user) => user.isAdmin || !adminLink).map((user) => user.id), { ...message, url: payload.url });
  await queueMail({ kind: eventType, topic: topic.key }, audience.filter((user) => !user.isAdmin && adminLink).map((user) => user.id), message);
}

// ─── News for one person ─────────────────────────────────────────────────────

/**
 * Tell a member something about what they have: on the overview until they have seen
 * it, and by mail if they want that. Plain text. Never throws: what happened stands.
 */
export async function tellMember(userId: number, { title, body, path }: { title: string; body: string; path: string }) {
  try {
    await db.insert(userNews).values({ user_id: userId, title, body, path });
    if (!await mailEnabled()) return;
    const [user] = await db.select().from(userEmails).where(eq(userEmails.user_id, userId)).limit(1);
    if (!user?.address || !normalizeTopics(user.topics).requests) return;
    const label = MAIL_TOPICS.find((entry) => entry.key === 'requests')!.label;
    await queueMail({ kind: 'member.news', topic: 'requests' }, [userId], { title, body, url: portalLink(path), reason: `You get this mail because "${label}" is on.` });
  } catch (err) { console.warn(`[notify] could not tell user ${userId}: ${(err as Error).message}`); }
}

// ─── Alarms ──────────────────────────────────────────────────────────────────

export interface AlarmMessage { title: string; body: string; url?: string; tone: 'success' | 'warning' | 'info' }

/** One user's alarm, to the channels they picked for it. Never throws. */
export async function sendAlarm(alarm: { id: number; user_id: number; by_mail: boolean; by_discord: boolean }, vm: string, message: AlarmMessage) {
  const { title, body, url, tone } = message;
  try {
    if (alarm.by_mail && await mailEnabled()) {
      const [user] = await db.select().from(userEmails).where(eq(userEmails.user_id, alarm.user_id)).limit(1);
      if (user?.address && normalizeTopics(user.topics).alarms) {
        await queueMail({ kind: `vm.alarm:${alarm.id}`, topic: 'alarms' }, [alarm.user_id], { title, body, url, reason: 'You set this alarm on the page of the VM.' });
      }
    }
  } catch (err) { console.warn(`[notify] mail failed for alarm ${alarm.id}: ${(err as Error).message}`); }
  try {
    // Shared channel: the VM and what happened, not whose it is.
    if (alarm.by_discord) await toWebhooks('vm.alarm', EVENT_BY_KEY.get('vm.alarm')!, { title, vm, detail: body, url, tone, ownerUserId: alarm.user_id });
  } catch (err) { console.warn(`[notify] webhook failed for alarm ${alarm.id}: ${(err as Error).message}`); }
}

// Send a one-off test embed to a raw webhook URL. Unlike notify(), this awaits
// and rethrows so the admin "Send test" route can report the real outcome.
export async function sendTestWebhook(url: string): Promise<void> {
  await postJson(url, {
    embeds: [{
      title: 'Homelabrrr test notification',
      description: 'If you can read this in Discord, your webhook is wired up correctly.',
      color: COLORS.info,
      timestamp: new Date().toISOString(),
      footer: { text: 'Homelabrrr' },
    }],
  });
}

// ─── Node health monitor ─────────────────────────────────────────────────────
// Polls the same host/node health used by the Overview page and emits
// node.unreachable / node.recovered on state transitions only. The first
// observation of a host/node seeds state silently so a node that is already
// down at startup does not fire a spurious alert.
const nodeHealthState = new Map<string, 'online' | 'offline'>();

export async function pollNodeHealth(): Promise<void> {
  // getHosts() is still synchronous mid-migration; the await is a no-op today
  // and keeps this call site correct once proxmox.ts goes async.
  let hosts;
  try { hosts = await getHosts(); } catch { return; }

  for (const host of hosts) {
    let status;
    try { status = await getHostStatus(host); } catch { status = { online: false }; }

    const hostKey = `host:${host.id}`;
    // As last seen; a host that is down cannot tell.
    const hostNodes = [...nodeHealthState.keys()].filter((key) => key.startsWith(`${host.id}~`)).map((key) => decodeNodeRef(key).nodeName);
    if (!status.online) {
      if (nodeHealthState.get(hostKey) === 'online') {
        await notify('node.unreachable', {
          domain: host.name,
          hostId: host.id,
          hostNodes,
          status: 'unreachable',
          detail: 'Proxmox host is not responding',
          url: portalLink('/welcome'),
        });
      }
      nodeHealthState.set(hostKey, 'offline');
      continue;
    }

    if (nodeHealthState.get(hostKey) === 'offline') {
      await notify('node.recovered', {
        domain: host.name,
        hostId: host.id,
        hostNodes,
        status: 'online',
        detail: 'Proxmox host is reachable again',
        url: portalLink('/welcome'),
      });
    }
    nodeHealthState.set(hostKey, 'online');

    for (const n of status.nodes || []) {
      const key = `${host.id}~${n.node}`;
      const cur = n.status === 'online' ? 'online' : 'offline';
      const prev = nodeHealthState.get(key);
      if (prev && prev !== cur) {
        await notify(cur === 'online' ? 'node.recovered' : 'node.unreachable', {
          domain: `${host.name} / ${n.node}`,
          hostId: host.id,
          nodeName: n.node,
          hostNodes: [n.node],
          status: n.status,
          detail: cur === 'online' ? 'Node is back online' : 'Node is offline',
          url: portalLink('/welcome'),
        });
      }
      nodeHealthState.set(key, cur);
    }
  }
}
