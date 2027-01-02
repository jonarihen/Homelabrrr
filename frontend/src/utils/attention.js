// Words for what the portal noticed about a VM (backend: utils/vmHealth.ts).

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const count = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

function until(ms) {
  if (ms < HOUR) return 'in less than an hour';
  return ms < DAY ? `in ${count(Math.floor(ms / HOUR), 'hour')}` : `in ${count(Math.ceil(ms / DAY), 'day')}`;
}

export function checkedAgo(at, now = Date.now()) {
  const minutes = Math.floor((now - at) / MINUTE);
  if (minutes < 1) return 'Checked just now.';
  return `Checked ${minutes < 120 ? count(minutes, 'minute') : count(Math.floor(minutes / 60), 'hour')} ago.`;
}

/** What is wrong, what to do about it, and the tab of the VM page to do it on. */
export function describeProblem(problem, now = Date.now()) {
  switch (problem.kind) {
    case 'disk':
      return { text: `${problem.where ? `Disk ${problem.where}` : 'The disk'} is ${problem.percent}% full`, next: 'Free up space in the VM, or make the disk larger.', tab: 'settings', link: 'Open settings' };
    case 'backup':
      return { text: problem.at === null ? 'There is no backup yet' : `The last backup is ${count(Math.floor((now - problem.at) / DAY), 'day')} old`, next: 'Make one now, or let the portal make them at set times.', tab: 'backups', link: 'Open backups' };
    case 'lease':
      return problem.ended
        ? { text: 'The lease has ended', next: 'The VM stays off until the lease is renewed. Nothing was deleted.', tab: '', link: 'Open VM' }
        : { text: `The lease ends ${until(problem.at - now)}`, next: 'The VM is shut down then. Renew the lease to keep it running.', tab: '', link: 'Open VM' };
    case 'stopped':
      return { text: `The VM did not start again after ${problem.after === 'reboot' ? 'the planned reboot' : 'off hours'}`, next: 'Start it and watch the console for errors.', tab: 'power', link: 'Open power' };
    default:
      return null;
  }
}

/** A few words for the card of a VM. The lease has its own badge there. */
export function shortProblem(problem, now = Date.now()) {
  switch (problem.kind) {
    case 'disk': return `Disk ${problem.percent}% full`;
    case 'backup': return problem.at === null ? 'No backup' : `Backup ${count(Math.floor((now - problem.at) / DAY), 'day')} old`;
    case 'stopped': return 'Did not start again';
    default: return '';
  }
}
