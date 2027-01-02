// Wording and small derivations for the guest agent panel (pure, unit-tested).

export const AGENT_STATES = {
  disabled: { label: 'Off', tone: 'off' },
  stopped: { label: 'On, VM stopped', tone: 'off' },
  restart_required: { label: 'Restart needed', tone: 'warning' },
  starting: { label: 'Starting', tone: 'busy' },
  not_responding: { label: 'Not responding', tone: 'warning' },
  forbidden: { label: 'No access', tone: 'danger' },
  running: { label: 'Running', tone: 'ok' },
};

export const INSTALL_STEPS = [
  { key: 'debian', label: 'Debian / Ubuntu', command: 'sudo apt update && sudo apt install -y qemu-guest-agent && sudo systemctl start qemu-guest-agent' },
  { key: 'fedora', label: 'Fedora / RHEL', command: 'sudo dnf install -y qemu-guest-agent && sudo systemctl enable --now qemu-guest-agent' },
  { key: 'arch', label: 'Arch', command: 'sudo pacman -S --noconfirm qemu-guest-agent && sudo systemctl start qemu-guest-agent' },
  { key: 'alpine', label: 'Alpine', command: 'apk add qemu-guest-agent && rc-update add qemu-guest-agent && rc-service qemu-guest-agent start' },
  { key: 'windows', label: 'Windows', text: 'Attach the virtio-win ISO and run virtio-win-guest-tools.exe. It installs the drivers and the agent.' },
];

// "CET (UTC+1)", "IST (UTC+5:30)"
export function timezoneText(timezone) {
  if (!timezone) return '';
  const total = Math.round(Math.abs(timezone.offsetSeconds) / 60);
  const minutes = total % 60;
  const offset = total === 0 ? 'UTC' : `UTC${timezone.offsetSeconds < 0 ? '−' : '+'}${Math.floor(total / 60)}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
  return timezone.zone && timezone.zone !== offset ? `${timezone.zone} (${offset})` : offset;
}

export function usedPercent({ usedBytes, totalBytes }) {
  if (usedBytes === null || usedBytes === undefined || !totalBytes) return null;
  return Math.min(100, usedBytes / totalBytes * 100);
}

// Interfaces software creates inside the guest; their addresses do not lead to it.
const INTERNAL_NIC = /^(docker|br-|veth|virbr|cni|flannel|cali|podman|lxc|lxd|incus|tun|tap|wg|tailscale|zt)/i;
export const isInternalNic = (name) => INTERNAL_NIC.test(name);

// The guest's own IPv4 address, for places that show just one.
export function primaryIp(guest) {
  for (const nic of guest?.interfaces || []) {
    if (isInternalNic(nic.name)) continue;
    const v4 = nic.addresses.find(({ ip }) => !ip.includes(':'));
    if (v4) return v4.ip;
  }
  return '';
}
