// Open SSH/VNC console WebSockets, by the login session that opened them.
// Consoles are only authenticated at upgrade, so without this a revoked
// session (logout elsewhere, credential change, user deletion, expiry) would
// keep every console it already had (#329).

import { log } from './logger.ts';

interface ConsoleSocket {
  readyState: number;
  close(code?: number, reason?: string): void;
  terminate(): void;
  once(event: 'close', listener: () => void): unknown;
  on(event: 'error', listener: (err: Error & { code?: string }) => void): unknown;
}

export interface ConsoleSessionCheck {
  hasLiveSession(sessionId: string, userId: number): Promise<boolean>;
}

export interface ConsoleTarget {
  node: string;
  vmid: number | string;
  /** The VM_OP_TIERS key this console was opened under. */
  op: string;
}

interface ConsoleOwner {
  sessionId: string;
  userId: number;
  target?: ConsoleTarget;
}

const OPEN = 1;
const consoles = new Map<ConsoleSocket, ConsoleOwner>();

// 4001: application-defined close code; the browser sees a plain disconnect.
const REVOKED = [4001, 'Session revoked'] as const;

// close() alone waits up to 30s for a peer that never acknowledges, and the
// proxy keeps forwarding its input meanwhile. The close frame is a courtesy;
// terminate() drops the connection now and fires 'close', which ends upstream.
const revoked = new WeakSet<ConsoleSocket>();
function revoke(ws: ConsoleSocket): void {
  revoked.add(ws);
  try { ws.close(...REVOKED); } catch { /* the close frame is best-effort */ }
  ws.terminate();
}

/** Closed because access ended, so the console behind it must not be kept. */
export const wasRevoked = (ws: ConsoleSocket): boolean => revoked.has(ws);

// Register first, then re-read the session: a revocation that swept before the
// registration has already deleted the row, and one that sweeps after it finds
// the socket. Resolves true only for a console that may be proxied.
export async function trackConsoleSocket(
  ws: ConsoleSocket, sessionId: string, userId: number, sessions: ConsoleSessionCheck, target?: ConsoleTarget,
): Promise<boolean> {
  if (ws.readyState !== OPEN) return false;
  consoles.set(ws, { sessionId, userId, target });
  ws.once('close', () => consoles.delete(ws));
  // No proxy handler is attached yet; an invalid frame must not crash the process.
  ws.on('error', (err) => log('warn', 'console_socket_error', { code: err?.code || err?.name || 'Error' }));
  let live = false;
  try {
    live = await sessions.hasLiveSession(sessionId, userId);
    if (!live) log('warn', 'websocket_upgrade_rejected', { reason: 'session_revoked', userId });
  } catch (err) {
    log('error', 'console_session_check_failed', { errorName: (err as Error)?.name || 'Error' });
  }
  if (!consoles.has(ws)) return false;
  if (live && ws.readyState === OPEN) return true;
  consoles.delete(ws);
  revoke(ws);
  return false;
}

/**
 * Keep an SSH console without a socket (utils/consoleResume.ts) under the same
 * checks as an open one: whatever would close its socket ends it. Returns how to
 * take it out again.
 */
export function holdConsole(owner: ConsoleOwner, end: () => void): () => void {
  const held: ConsoleSocket = { readyState: OPEN, close() {}, terminate: end, once() {}, on() {} };
  consoles.set(held, owner);
  return () => { consoles.delete(held); };
}

function closeWhere(match: (owner: ConsoleOwner) => boolean): number {
  let closed = 0;
  for (const [ws, owner] of consoles) {
    if (!match(owner)) continue;
    consoles.delete(ws);
    revoke(ws);
    closed += 1;
  }
  return closed;
}

export function closeSessionConsoles(sessionId: string): number {
  return closeWhere((owner) => owner.sessionId === sessionId);
}

export function closeUserConsoles(userId: number): number {
  return closeWhere((owner) => owner.userId === userId);
}

// Access to a VM is decided when the console is opened, but it can be taken away
// while the console stays open (assignment removed, VM reassigned, a permission
// or role changed). Re-run that decision for every open console and drop the
// ones that would now be refused. A check that throws leaves the console alone:
// a brief database hiccup must not disconnect everyone, and the next tick asks
// again. Returns how many consoles were closed.
export async function revalidateConsoles(
  stillAllowed: (userId: number, target: ConsoleTarget) => Promise<boolean>,
): Promise<number> {
  let closed = 0;
  for (const [ws, owner] of [...consoles]) {
    if (!owner.target) continue;
    let allowed: boolean;
    try {
      allowed = await stillAllowed(owner.userId, owner.target);
    } catch (err) {
      log('warn', 'console_revalidation_failed', { errorName: (err as Error)?.name || 'Error' });
      continue;
    }
    if (allowed || !consoles.has(ws)) continue;
    consoles.delete(ws);
    log('warn', 'console_access_revoked', { userId: owner.userId, vmid: owner.target.vmid });
    revoke(ws);
    closed += 1;
  }
  return closed;
}
