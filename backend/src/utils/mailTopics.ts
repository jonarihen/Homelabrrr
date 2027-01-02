// What a user can choose to get by mail. Pure: which event belongs to which
// topic, and whether somebody wants it.

export const MAIL_TOPICS = [
  { key: 'maintenance', label: 'Maintenance', about: 'Planned work on hosts and services.', on: true },
  { key: 'critical', label: 'Critical alerts', about: 'A host with your VMs is down or back, a backup or deployment of yours failed, the lease of a VM ends, warnings from administrators, or your account was locked after failed sign-ins.', on: true },
  { key: 'alarms', label: 'VM alarms', about: 'The alarms you set on your VMs. Switching this off silences all of them.', on: true },
  { key: 'requests', label: 'Your requests and access', about: 'The answer to something you asked for, and changes to your VMs, networks, limits and permissions. Administrators also hear what members ask for.', on: true },
  { key: 'announcements', label: 'Other announcements', about: 'News that administrators publish.', on: false },
  { key: 'activity', label: 'Finished work', about: 'Backups and deployments of your VMs that went well.', on: false },
] as const;

export type MailTopic = (typeof MAIL_TOPICS)[number]['key'];

/** The user's choices, with the default for everything they never touched. */
export function normalizeTopics(stored: unknown): Record<MailTopic, boolean> {
  const own = stored && typeof stored === 'object' ? stored as Record<string, unknown> : {};
  return Object.fromEntries(MAIL_TOPICS.map(({ key, on }) => [key, typeof own[key] === 'boolean' ? own[key] : on])) as Record<MailTopic, boolean>;
}

/** The topic of a portal event, or null when it is never mailed. */
export function topicOf(eventType: string, status?: unknown): MailTopic | null {
  switch (eventType) {
    case 'notice.published':
      return status === 'maintenance' ? 'maintenance' : status === 'warning' ? 'critical' : 'announcements';
    case 'deployment.finished':
      return status === 'warning' ? 'critical' : 'activity';
    case 'backup.created':
      return 'activity';
    case 'request.created':
      return 'requests';
    case 'deployment.failed':
    case 'backup.failed':
    case 'node.unreachable':
    case 'node.recovered':
    case 'security.lockout':
    case 'hardware.power_control_failing':
    case 'hardware.power_control_recovered':
    case 'energy.meter_attention':
    case 'lease.expiring':
      return 'critical';
    default:
      return null;
  }
}
