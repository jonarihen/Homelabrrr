export const API_TOKEN_SCOPES = new Set(['read', 'vm:operate', 'infrastructure:write', 'admin']);

// What a request that changes something needs, by the start of its path. The first
// match counts; anything else is an ordinary VM operation. null is for the
// browser only. utils/apiTokenCalls.ts tells token owners the same from this list.
export const WRITE_RULES: readonly { prefix: string; scope: string | null }[] = [
  { prefix: '/api/admin', scope: 'admin' },
  // Cross-cluster migration is admin-only and the template catalog decides what
  // every user can clone: neither is an ordinary VM operation.
  { prefix: '/api/migrate', scope: 'admin' },
  { prefix: '/api/provision/admin', scope: 'infrastructure:write' },
  { prefix: '/api/auth', scope: null },
  ...[
    '/api/cloud-images',
    '/api/isos',
    '/api/notifications',
    '/api/portal',
    '/api/public-ips',
    '/api/websites',
    '/api/workflows',
  ].map((prefix) => ({ prefix, scope: 'infrastructure:write' })),
];

// Express matches mount paths and routes case-insensitively, while req.path
// keeps the letter case the client sent. Classify on the lower-cased path, or
// "/api/ADMIN/..." is routed to the admin handlers while being classified as
// an ordinary VM write (and "/api/AUTH/..." stops being interactive-only).
export function requiredScopeForRequest({ method, path }) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return 'read';
  const normalized = String(path || '').toLowerCase();
  const rule = WRITE_RULES.find(({ prefix }) => normalized.startsWith(prefix));
  return rule ? rule.scope : 'vm:operate';
}
