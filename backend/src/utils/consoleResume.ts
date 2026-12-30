// An SSH console whose browser disappeared without closing it: a phone that was
// put away, a laptop that slept, a switch from wifi to mobile data. The SSH
// connection is kept for a while, so the same login can pick its shells up again
// where they were. Closing the console on purpose still ends it at once.

import { randomUUID } from 'node:crypto';
import { holdConsole } from './consoleSockets.ts';

export const HOLD_MS = 10 * 60 * 1000;
export const MAX_HELD_PER_USER = 12;
// 1006: the connection broke off. 4000: the browser gave up on a socket that
// stopped answering, and is about to come back.
const HOLD_CODES = new Set([1006, 4000]);
export const canHold = (closeCode: unknown): boolean => HOLD_CODES.has(closeCode as number);

/** What has to be the same for a new sign-in to be allowed onto an old console. */
const SAME = ['userId', 'sessionId', 'node', 'vmid', 'op', 'host', 'port', 'username', 'hostFingerprint'] as const;
export type ConsoleLogin = Record<(typeof SAME)[number], any>;

interface Resumable {
  login: ConsoleLogin;
  attach(ws: unknown): void;
  end(): void;
  timer: NodeJS.Timeout | null;
  untrack: () => void;
}

const consoles = new Map<string, Resumable>();

/** Make a console resumable. Returns its id and how to hold and forget it. */
export function registerConsole(login: ConsoleLogin, { attach, end }: Pick<Resumable, 'attach' | 'end'>) {
  const id = randomUUID();
  const entry: Resumable = { login, attach, end, timer: null, untrack: () => {} };
  consoles.set(id, entry);
  return {
    id,
    hold() {
      const held = [...consoles.values()].filter((other) => other.timer && other.login.userId === login.userId);
      if (held.length >= MAX_HELD_PER_USER) held[0].end(); // the one waiting longest
      // Last in the map, so the order is that of losing the browser.
      consoles.delete(id);
      consoles.set(id, entry);
      entry.timer = setTimeout(end, HOLD_MS);
      entry.timer.unref?.();
      // Without a socket it still has to end when the login or the access does.
      entry.untrack = holdConsole({ sessionId: login.sessionId, userId: login.userId, target: { node: login.node, vmid: login.vmid, op: login.op } }, end);
    },
    forget() {
      release(entry);
      consoles.delete(id);
    },
  };
}

function release(entry: Resumable) {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  entry.untrack();
  entry.untrack = () => {};
}

const find = (id: unknown, login: ConsoleLogin): Resumable | null => {
  const entry = typeof id === 'string' ? consoles.get(id) : undefined;
  return entry && SAME.every((key) => String(entry.login[key]) === String(login[key])) ? entry : null;
};

export const canResume = (id: unknown, login: ConsoleLogin): boolean => !!find(id, login);

/** Hand the console over to a new socket. False when it is gone, or not theirs. */
export function resumeConsole(id: unknown, login: ConsoleLogin, ws: unknown): boolean {
  const entry = find(id, login);
  if (!entry) return false;
  release(entry);
  entry.attach(ws);
  return true;
}

export function endHeldConsoles(): void {
  for (const entry of [...consoles.values()]) if (entry.timer) entry.end();
}

/**
 * The last output of one terminal. What the server sent just before a connection
 * broke may never have arrived, so the browser says how much it received and gets
 * the rest again.
 */
const HISTORY_BYTES = 256 * 1024;
export class OutputHistory {
  total = 0;
  private chunks: Buffer[] = [];
  private kept = 0;

  push(data: Buffer): void {
    this.chunks.push(data);
    this.total += data.length;
    this.kept += data.length;
    while (this.chunks.length > 1 && this.kept - this.chunks[0].length >= HISTORY_BYTES) this.kept -= this.chunks.shift()!.length;
  }

  /** Everything after the first `received` bytes, as far as it is still here. */
  since(received: unknown): Buffer {
    if (!Number.isSafeInteger(received) || (received as number) < 0 || (received as number) >= this.total) return Buffer.alloc(0);
    const missing = Math.min(this.total - (received as number), this.kept);
    const all = Buffer.concat(this.chunks);
    return all.subarray(all.length - missing);
  }
}
