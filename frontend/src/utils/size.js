// Memory and storage in the words people use: "620 MB", "1.6 GB", "384 GB".
const GB = 1024 ** 3;
const short = (n) => String(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);

export function size(bytes) {
  if (!bytes) return '0 GB';
  return bytes >= GB ? `${short(bytes / GB)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

/** "1.6 of 4 GB" */
export const sizeOf = (used, total) => `${total >= GB ? short((used || 0) / GB) : Math.round((used || 0) / 1024 ** 2)} of ${size(total)}`;
