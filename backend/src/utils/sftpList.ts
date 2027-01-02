import { posix } from 'node:path';
import ssh2 from 'ssh2';

// The server is the member's own guest, so its replies are not trusted to end: a
// directory listing is read in batches up to a cap on entries and on rounds (a
// server can answer with empty batches forever), then reported as truncated.
export const MAX_LIST_ENTRIES = 10_000;
export const MAX_LIST_ROUNDS = 2_000;

export function readDirectory(sftp, path: string): Promise<{ entries: any[]; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    sftp.opendir(path, (openErr, handle) => {
      if (openErr) return reject(openErr);
      const entries: any[] = [];
      let rounds = 0;
      // Never wait for the CLOSE reply: the guest may not send one, and on a
      // dropped connection the callback does not run at all.
      const finish = (truncated: boolean) => { sftp.close(handle, () => {}); resolve({ entries, truncated }); };
      const next = () => sftp.readdir(handle, (err, list) => {
        if (err) {
          if (err.code === ssh2.utils.sftp.STATUS_CODE.EOF) return finish(false);
          sftp.close(handle, () => {});
          return reject(err);
        }
        rounds += 1;
        for (const entry of list || []) {
          if (entries.length >= MAX_LIST_ENTRIES) return finish(true);
          entries.push(entry);
        }
        if (rounds >= MAX_LIST_ROUNDS) return finish(true);
        next();
      });
      next();
    });
  });
}

// More links than this in one folder are listed without looking where they lead.
export const MAX_LINKS = 500;

/** What the symbolic links among `entries` point to, by name. A broken link is left out. */
export async function readLinks(sftp, path: string, entries: any[]): Promise<Map<string, any>> {
  const links = entries.filter((entry) => entry.attrs.isSymbolicLink()).slice(0, MAX_LINKS);
  const found = await Promise.all(links.map(({ filename }) => new Promise<[string, any]>((resolve) => {
    sftp.stat(posix.join(path, filename), (err, attrs) => resolve([filename, err ? null : attrs]));
  })));
  return new Map(found.filter(([, attrs]) => attrs));
}

/** A whole file, or null when it has more than `max` bytes. Its stated size is not trusted, and /proc says 0. */
export function readSmallFile(sftp, path: string, max: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    const stream = sftp.createReadStream(path);
    stream.on('data', (chunk) => {
      length += chunk.length;
      if (length <= max) { chunks.push(chunk); return; }
      stream.destroy();
      resolve(null);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}
