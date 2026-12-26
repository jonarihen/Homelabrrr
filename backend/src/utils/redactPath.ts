// Invite tokens travel in the URL path, so anything that records a request path
// (request log, audit trail) must mask that segment: an unused invite can carry
// admin rights, and only its hash is meant to be stored.
export function redactPath(path: unknown): string {
  return String(path ?? '').replace(/(\/invite\/)[^/?#]+/gi, '$1[redacted]');
}
