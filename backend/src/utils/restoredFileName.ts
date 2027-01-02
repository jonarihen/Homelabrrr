/**
 * The name for something taken out of a backup. Proxmox sends a file as it is
 * and packs a folder as a zip (a tar only when asked for one); the content type
 * can be application/octet-stream for both, so the caller says which it is.
 *
 * `filepath` is base64, as Proxmox lists it. The result is safe to quote in a
 * Content-Disposition header.
 */
export function restoredFileName(filepath: unknown, isFolder: boolean): string {
  const path = Buffer.from(String(filepath ?? ''), 'base64').toString('utf-8');
  const name = path.split('/').filter(Boolean).pop() || 'download';
  return `${name}${isFolder ? '.zip' : ''}`.replace(/["\\\r\n]/g, '_').replace(/[^\x20-\x7E]/g, '_');
}
