// What the Alarms tab of a VM says about each alarm. The rules themselves are in
// the backend (utils/vmAlarms.ts).

export const KINDS = [
  { key: 'disk', label: 'Disk is filling up', about: 'Read from the guest agent every 5 minutes.', level: true, suggested: 85 },
  { key: 'memory', label: 'Memory is high', about: 'As the host sees it. Some systems use spare memory as cache, which counts too.', level: true, suggested: 90, timed: true },
  { key: 'cpu', label: 'Processor is busy', about: 'All cores together.', level: true, suggested: 90, timed: true },
  { key: 'stopped', label: 'VM was stopped', about: 'By anyone, including off hours and an expired lease.' },
  { key: 'started', label: 'VM was started', about: 'By anyone, or with the host.' },
  { key: 'rebooted', label: 'VM was rebooted', about: 'Through the portal or the host, and planned reboots that failed. A reboot from inside the VM cannot be seen from outside.' },
];

const NOTES = {
  agent: 'Not watched right now: the guest agent does not answer.',
  missing: 'Not watched right now: the VM does not report this disk.',
};

export function describeAlarm(alarm) {
  const kind = KINDS.find((item) => item.key === alarm.kind);
  const place = alarm.mountpoint ? `Disk ${alarm.mountpoint}` : 'Any disk';
  const title = alarm.kind === 'disk' ? `${place} above ${alarm.threshold}%`
    : kind?.timed ? `${alarm.kind === 'cpu' ? 'Processor' : 'Memory'} above ${alarm.threshold}% for ${alarm.minutes} ${alarm.minutes === 1 ? 'minute' : 'minutes'}`
      : kind?.label || alarm.kind;
  const status = NOTES[alarm.note] || (!kind?.level ? '' : alarm.percent === null ? 'Not measured yet.' : `Now at ${Math.round(alarm.percent)}%.`);
  const channels = [alarm.byMail && 'mail', alarm.byDiscord && 'Discord'].filter(Boolean).join(' and ');
  return { title, status, channels, tone: alarm.firing ? 'firing' : alarm.note ? 'blind' : 'ok' };
}

/** Why mail or Discord would not arrive, or an empty string when it would. */
export function mailProblem(state) {
  return { no_server: 'Mail is not set up on this portal.', no_address: 'You have not added a mail address yet.', off: 'You switched VM alarms off for your mail.' }[state] || '';
}
export function discordProblem({ names, optedOut }) {
  if (names.length === 0) return 'No Discord channel takes VM alarms yet. An administrator can choose one.';
  return optedOut ? 'You asked not to have your VMs mentioned in Discord.' : '';
}

/**
 * Why no alarm can arrive at all, or null when mail or Discord works. `own` says
 * whether the person can change that, or only an administrator.
 */
export function noChannel({ mail, discord }) {
  const problems = [mailProblem(mail), discordProblem(discord)];
  if (problems.includes('')) return null;
  if (mail !== 'no_server' || discord.names.length > 0) return { why: problems.join(' '), own: true };
  return { why: 'Mail is not set up on this portal, and no Discord channel takes VM alarms. Ask an administrator for one of the two.', own: false };
}
