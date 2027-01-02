// What a member can ask for. The server decides and words the finished request
// (backend/src/utils/memberRequests.ts); a test keeps the two lists equal.

export const KINDS = {
  quota: { option: 'A higher limit for my VMs', title: 'Ask for a higher limit' },
  port_forward: { option: 'A port forward to one of my VMs', title: 'Ask for a port forward' },
  access: { option: 'Access to a VM or a network', title: 'Ask for access' },
  right: { option: 'Permission to do something', title: 'Ask for permission' },
  other: { option: 'Something else', title: 'Ask an administrator' },
};

export const RIGHTS = {
  can_provision: 'Create VMs from images and templates',
  can_create_vms: 'Build VMs from scratch',
  can_edit_vm_hardware: 'Change the processor and memory of my VMs',
  can_manage_port_forwards: 'Make port forwards for my VMs',
};

export const LIMITS = [
  { key: 'cores', limit: 'maxCores', used: 'cores', label: 'Processor cores', unit: ['core', 'cores'] },
  { key: 'memoryGb', limit: 'maxMemoryGb', used: 'memoryGb', label: 'Memory in GB', unit: ['GB', 'GB'] },
  { key: 'storageGb', limit: 'maxStorageGb', used: 'diskGb', label: 'Storage in GB', unit: ['GB', 'GB'] },
];

export const STATES = {
  open: { label: 'Waiting for an answer', led: 'aaris-led--off' },
  approved: { label: 'Approved', led: 'aaris-led--ok' },
  declined: { label: 'Declined', led: 'aaris-led--error' },
  withdrawn: { label: 'Withdrawn', led: 'aaris-led--off' },
};

export const MAX_TEXT = 500;

const amount = (n, [one, many]) => `${Math.round(n * 10) / 10} ${n === 1 ? one : many}`;

/** The limits somebody has, with a hint for each. Only these can be raised. */
export function raisableLimits(quota) {
  return LIMITS.filter(({ limit }) => quota?.limits?.[limit] != null).map((entry) => ({
    ...entry, hint: `Now ${amount(quota.limits[entry.limit], entry.unit)}, ${amount(quota.usage?.[entry.used] || 0, entry.unit)} in use.`,
  }));
}

/** The form's fields as the server wants them: nothing empty, numbers as numbers. */
export function wantedFrom(kind, fields) {
  const filled = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== '' && value !== null && value !== undefined));
  const numbers = (keys) => Object.fromEntries(keys.filter((key) => filled[key] !== undefined).map((key) => [key, Number(filled[key])]));
  if (kind === 'quota') return numbers(LIMITS.map(({ key }) => key));
  if (kind === 'port_forward') return { ...numbers(['port', 'externalPort']), protocol: filled.protocol || 'tcp' };
  if (kind === 'access') return { what: filled.what || 'vm', name: filled.name || '' };
  if (kind === 'right') return { right: filled.right || Object.keys(RIGHTS)[0] };
  return { subject: filled.subject || '' };
}

/** The entry of a list that somebody probably meant: "games" for "Games LAN". */
export function bestMatch(list, name) {
  const wanted = (name || '').trim().toLowerCase();
  if (!wanted) return undefined;
  return list.find((entry) => entry.name.toLowerCase() === wanted)
    || list.find((entry) => String(entry.vmid ?? entry.tag) === wanted || entry.name.toLowerCase().includes(wanted) || wanted.includes(entry.name.toLowerCase()));
}

export const when = (value) => new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
