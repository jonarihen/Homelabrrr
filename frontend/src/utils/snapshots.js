// What the Snapshots section says about a name and about work that is going on.

export const NAME_RULE = 'Use 2 to 40 letters, digits, - and _, starting with a letter.';

// The same rule as in the backend (proxmox.ts), plus the two names Proxmox keeps for itself.
export function snapshotNameProblem(name, snapshots = []) {
  if (!name) return `Give the snapshot a name. ${NAME_RULE}`;
  if (!/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(name)) return `“${name}” cannot be used as a name. ${NAME_RULE}`;
  if (/^(current|pending)$/.test(name)) return `“${name}” has a meaning of its own in Proxmox. Choose another name.`;
  if (snapshots.some((snap) => snap.name === name)) return `There is already a snapshot called “${name}”. Choose another name.`;
  return '';
}

const DOING = { create: 'Being made…', delete: 'Being deleted…', rollback: 'Rolling back…' };

/**
 * The list with what is going on in it. `work` is what this page started; Proxmox
 * marks the rest (`snapstate`), such as a snapshot made from another browser. A new
 * one is shown before Proxmox lists it.
 */
export function snapshotRows(snapshots, work) {
  const rows = snapshots.map((snap) => ({
    ...snap,
    doing: work?.name === snap.name ? DOING[work.kind] : snap.snapstate ? DOING[snap.snapstate === 'delete' ? 'delete' : 'create'] : '',
  }));
  if (work?.kind !== 'create' || rows.some((snap) => snap.name === work.name)) return rows;
  return [{ name: work.name, description: work.description, doing: DOING.create }, ...rows];
}

/** What to say when Proxmox is done. `ok` is a confirmation, `error` stays on the page. */
export function snapshotOutcome({ kind, name }, task, vmName) {
  if (task.status === 'ok') {
    return { ok: { create: `Snapshot “${name}” is ready.`, delete: `Snapshot “${name}” is deleted.`, rollback: `${vmName} is back at “${name}”.` }[kind] };
  }
  if (task.status !== 'failed') return {};
  const what = { create: `Snapshot “${name}” could not be made`, delete: `Snapshot “${name}” could not be deleted`, rollback: `${vmName} could not go back to “${name}”` }[kind];
  return { error: task.detail ? `${what}. Proxmox says: ${task.detail}` : `${what}.` };
}
