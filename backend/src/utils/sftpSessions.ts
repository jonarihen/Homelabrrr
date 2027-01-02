import type { Client } from 'ssh2';

/** An SSH connection with the SFTP subsystem started. */
export interface OpenSftp { conn: Client; sftp: any }

export interface SftpSession {
  userId: number;
  sessionId: string;
  node: string;
  vmid: number | string;
  workspaceServer?: number;
  host: string;
  port: number;
  username: string;
  hostFingerprint: string;
  privateKey: string;
  passphrase: string;
  expires: number;
  absoluteExpires: number;
  /** The connection of the last short operation, waiting for the next one. */
  kept?: OpenSftp & { timer: NodeJS.Timeout };
}

// A listing is one round trip, signing in for it takes about ten, and some
// firewalls (`ufw limit ssh`) block an address that signs in often. So a
// connection is kept for a few seconds. It grants nothing by itself: every
// request still goes through the checks on its session first.
const KEEP_MS = 10_000;

/** The kept connection, for one operation only. */
export function takeConnection(sess: SftpSession): OpenSftp | undefined {
  const { kept } = sess;
  clearTimeout(kept?.timer);
  sess.kept = undefined;
  return kept;
}

/** Keep a connection that just worked. Ends it if the session is gone or has one already. */
export function keepConnection(sess: SftpSession, { conn, sftp }: OpenSftp): void {
  if (sess.kept || !Array.from(sftpSessions.values()).includes(sess)) { conn.end(); return; }
  const timer = setTimeout(() => takeConnection(sess)?.conn.end(), KEEP_MS);
  timer.unref();
  sess.kept = { conn, sftp, timer };
}

// Whatever ends a session ends the connection it kept.
class SftpSessions extends Map<string, SftpSession> {
  delete(token: string): boolean {
    const sess = this.get(token);
    if (sess) takeConnection(sess)?.conn.end();
    return super.delete(token);
  }

  clear(): void {
    for (const token of Array.from(this.keys())) this.delete(token);
  }
}

export const sftpSessions: Map<string, SftpSession> = new SftpSessions();

export function revokeSftpSession(sessionId: string): void {
  for (const [token, sess] of sftpSessions) {
    if (sess.sessionId === sessionId) sftpSessions.delete(token);
  }
}

export function revokeUserSftpSessions(userId: number): void {
  for (const [token, sess] of sftpSessions) {
    if (sess.userId === userId) sftpSessions.delete(token);
  }
}
