// Serialises the "check the quota, then change the VM" sequence per owner.
// Without it two hardware edits started together both read the same usage and
// both pass. The backend runs as a single process (see README, Operational
// Constraints), so an in-process chain is enough and no database transaction has
// to stay open across the call to Proxmox.
const tails = new Map<number, Promise<unknown>>();

export function withUserQuotaLock<T>(userId: number, action: () => Promise<T>): Promise<T> {
  const run = (tails.get(userId) ?? Promise.resolve()).then(action);
  const tail = run.catch(() => {});
  tails.set(userId, tail);
  void tail.then(() => { if (tails.get(userId) === tail) tails.delete(userId); });
  return run;
}
