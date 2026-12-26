// Longest a sign-in lasts however busy it is. The session cookie's own expiry
// slides forward with every request, so without this a stolen cookie that is
// used daily never dies.
export const SESSION_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export function sessionTooOld(createdAt: unknown, now = Date.now()): boolean {
  const started = Number(createdAt);
  return Number.isFinite(started) && started > 0 && now - started > SESSION_MAX_AGE_MS;
}
