export const API_TOKEN_SCOPES = new Set(['read', 'vm:operate', 'infrastructure:write', 'admin']);

const INFRASTRUCTURE_PREFIXES = [
  '/api/cloud-images',
  '/api/isos',
  '/api/notifications',
  '/api/portal',
  '/api/public-ips',
  '/api/websites',
  '/api/workflows',
];

// Express matches mount paths and routes case-insensitively, while req.path
// keeps the letter case the client sent. Classify on the lower-cased path, or
// "/api/ADMIN/..." is routed to the admin handlers while being classified as
// an ordinary VM write (and "/api/AUTH/..." stops being interactive-only).
export function requiredScopeForRequest({ method, path }) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return 'read';
  const normalized = String(path || '').toLowerCase();
  if (normalized.startsWith('/api/admin')) return 'admin';
  // Cross-cluster migration is admin-only and the template catalog decides what
  // every user can clone: neither is an ordinary VM operation.
  if (normalized.startsWith('/api/migrate')) return 'admin';
  if (normalized.startsWith('/api/provision/admin')) return 'infrastructure:write';
  if (normalized.startsWith('/api/auth')) return null;
  if (INFRASTRUCTURE_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return 'infrastructure:write';
  return 'vm:operate';
}
