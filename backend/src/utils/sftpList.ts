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
