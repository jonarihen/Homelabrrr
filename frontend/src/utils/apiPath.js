// Route parameters (node, vmid) are pasted into API paths, and the browser
// resolves dot-segments before sending. A crafted link to a console or VM page
// could therefore make the signed-in app call a different endpoint. Refuse any
// request path the URL parser would rewrite.
export function isSafeApiPath(url) {
  if (String(url ?? '').includes('#')) return false; // would cut the path short
  const path = String(url ?? '').split('?')[0];
  if (path.includes('\\')) return false;
  return !path.split('/').some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment));
}

// The console and VM pages build API paths from their own URL, and React Router
// decodes %2F, %3F and %23 inside a parameter, so a parameter could otherwise
// name a different endpoint altogether.
export function isValidVmRoute(node, vmid) {
  return /^(?:\d+~)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(node ?? '')) && /^\d+$/.test(String(vmid ?? ''));
}
