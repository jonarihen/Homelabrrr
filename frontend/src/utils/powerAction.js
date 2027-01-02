// Questions and answers around switching a VM on and off. Proxmox only confirms that
// it has started to work on it, so the page watches the VM until it is there.

/** What to ask first. Starting a VM interrupts nobody, so it needs no question. */
export function powerQuestion(action, name) {
  return {
    reboot: { title: 'Reboot VM', message: `Reboot ${name}? Everything that runs in it is interrupted until it is back.`, confirmLabel: 'Reboot' },
    shutdown: { title: 'Shut down VM', message: `Shut down ${name}? It cannot be reached until someone starts it again.`, confirmLabel: 'Shut down' },
    stop: { title: 'Stop VM', message: `Cut the power of ${name}? Unsaved data in it is lost. Use Shut down for a clean stop.`, confirmLabel: 'Stop', danger: true },
  }[action];
}

/** The same for several at once, which says which ones they are. */
export function manyQuestion(action, names) {
  const list = `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return {
    shutdown: { title: `Shut down ${names.length} VMs`, message: `Shut down ${list}? They cannot be reached until someone starts them again.`, confirmLabel: 'Shut down' },
    stop: { title: `Stop ${names.length} VMs`, message: `Cut the power of ${list}? Unsaved data in them is lost. Use Shut down for a clean stop.`, confirmLabel: 'Stop', danger: true },
  }[action];
}

export const WATCHING = { start: 'Starting…', reboot: 'Rebooting…', shutdown: 'Shutting down…', stop: 'Stopping…' };
// Proxmox itself gives up on an operating system that does not react after three minutes.
const GIVE_UP_SECONDS = 200;

/**
 * Whether the action that was asked for `elapsed` seconds ago has worked out.
 * Returns {} to keep looking, or the message for the end.
 */
export function powerOutcome(action, vm, elapsed, name) {
  const running = vm?.status === 'running';
  // A VM that has come back has been up for less time than has passed.
  const done = { start: running, reboot: running && vm.uptime < elapsed, shutdown: vm?.status === 'stopped', stop: vm?.status === 'stopped' }[action];
  if (done) {
    return { ok: { start: `${name} is running.`, reboot: `${name} has rebooted. It may take a moment before you can sign in.`, shutdown: `${name} is off.`, stop: `${name} is off.` }[action] };
  }
  if (elapsed < GIVE_UP_SECONDS) return {};
  return {
    error: action === 'reboot' || action === 'shutdown'
      ? `${name} has not ${action === 'reboot' ? 'rebooted' : 'shut down'} after 3 minutes. Its operating system may not be reacting: look at the console, or use Stop.`
      : `${name} has not ${action === 'start' ? 'started' : 'stopped'} after 3 minutes. Try again, or ask an administrator.`,
  };
}
