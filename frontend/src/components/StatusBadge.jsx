import Status from './Status.jsx';

const STATES = {
  running: ['ok', 'Running'],
  stopped: ['off', 'Off'],
  paused: ['warning', 'Paused'],
  error: ['danger', 'Error'],
  warning: ['warning', 'Warning'],
  cloning: ['busy', 'Cloning'],
  creating: ['busy', 'Creating'],
  configuring: ['busy', 'Configuring'],
  timeout: ['danger', 'Timed out'],
  ready: ['ok', 'Ready'],
  needs_review: ['danger', 'Needs an administrator'],
};

/** The state of a VM or of a job, in the words Proxmox and the portal use for it. */
export default function StatusBadge({ status }) {
  const [tone, label] = STATES[status] || ['off', status];
  return <Status tone={tone}>{label}</Status>;
}
