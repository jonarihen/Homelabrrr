// Absolute link back to a portal page, if a base URL is configured. Falls back
// to ALLOWED_ORIGIN (the one host we already trust as the portal's public URL).
export function portalLink(path?: string): string | undefined {
  const base = (process.env.PORTAL_BASE_URL || process.env.ALLOWED_ORIGIN || '').replace(/\/+$/, '');
  if (!base) return undefined;
  if (!path) return base;
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}
