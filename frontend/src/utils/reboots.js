import { describeDays } from './schedule.js';

const RESULTS = {
  ok: 'rebooted',
  forced: 'reset, because the VM did not shut down in time',
  failed: 'failed',
  missed: 'skipped, because the portal or the host was not available in time',
  not_running: 'skipped, the VM was off',
  lease_expired: 'skipped, the lease had expired',
  running: 'rebooting now',
  unknown: 'started, but the portal restarted before it finished',
};

const when = (value) => new Date(value).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Title and details of one scheduled reboot, as a list row shows them. */
export function describeReboot(reboot) {
  const title = reboot.repeats ? `${describeDays(reboot.days)} at ${reboot.time}` : reboot.nextRunAt ? `Once, ${when(reboot.nextRunAt)}` : `Once, ${when(reboot.lastRunAt)}`;
  const details = [];
  if (reboot.repeats && reboot.nextRunAt) details.push(`Next: ${when(reboot.nextRunAt)} your time (set in ${reboot.timezone})`);
  if (reboot.lastRunAt) details.push(`${reboot.repeats ? `Last: ${when(reboot.lastRunAt)}, ` : ''}${RESULTS[reboot.lastResult] || reboot.lastResult}${reboot.lastError ? `: ${reboot.lastError}` : ''}`);
  if (reboot.force && reboot.nextRunAt) details.push('Resets the VM if it does not shut down');
  return { title, details: details.map((text) => text[0].toUpperCase() + text.slice(1)), failed: ['failed', 'missed'].includes(reboot.lastResult) };
}

/** Tomorrow at 03:00 on this computer's clock, as a datetime-local value. */
export function defaultRebootTime(now = new Date()) {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 3, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
