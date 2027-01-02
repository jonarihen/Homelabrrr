import { ALL_DAYS, describeDays, localTimezone } from './schedule.js';

export const MAX_KEEP = 14;

const RESULTS = {
  running: 'running now',
  ok: 'worked',
  failed: 'failed',
  missed: 'missed, because the portal, the host or the VM was not available for 6 hours',
  skipped: 'skipped, another backup of this VM was running',
  unknown: 'started, but the portal lost sight of it',
};
const STOPPED = {
  access: () => 'Stopped. The person who set this up can no longer use this VM.',
  storage: (storage) => `Stopped. An administrator closed the storage ${storage} for users.`,
};

const when = (value) => new Date(value).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** One sentence for the schedule, and what there is to know about its runs. */
export function describeBackupSchedule(schedule, here = localTimezone()) {
  const details = [];
  const stopped = schedule.nextRunAt ? '' : (STOPPED[schedule.stopped]?.(schedule.storage) ?? 'Stopped.');
  if (stopped) details.push({ text: `${stopped} Change it and save to go on.`, bad: true });
  else details.push({ text: `Next: ${when(schedule.nextRunAt)}${schedule.timezone === here ? '' : ` your time (${schedule.time} in ${schedule.timezone})`}, to ${schedule.storage}` });
  if (schedule.lastRunAt) {
    details.push({
      text: `Last: ${when(schedule.lastRunAt)}, ${RESULTS[schedule.lastResult] || schedule.lastResult}${schedule.lastError ? `. ${schedule.lastError}` : ''}`,
      bad: schedule.lastResult === 'failed' || schedule.lastResult === 'missed' || !!schedule.lastError,
    });
  }
  return { title: `${describeDays(schedule.days)} at ${schedule.time}, keeps ${schedule.keep}`, details };
}

/** What the form starts with: the schedule as it is, on a storage that can still be chosen. */
export function scheduleForm(schedule, storages) {
  const names = storages.map(({ storage }) => storage);
  const { time = '03:00', days = ALL_DAYS, timezone = localTimezone(), keep = 7, storage } = schedule || {};
  return { time, days, timezone, keep, storage: names.includes(storage) ? storage : names[0] || '' };
}
