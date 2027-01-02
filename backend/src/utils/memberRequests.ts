// What a member can ask an administrator for, what each request has to say, and how
// it reads. Pure: routes/requests.ts stores and answers them.
import { boundedInteger, boundedString, validateObject, validatePort, ValidationError } from './validation.ts';

export const MAX_OPEN = 5;
// Including withdrawn ones: each new request is posted to the administrators.
export const MAX_PER_DAY = 15;
export const MAX_TEXT = 500;
const MAX_NAME = 80;

export const REQUEST_KINDS = {
  quota: 'higher limit',
  port_forward: 'port forward',
  access: 'access',
  right: 'permission',
  other: 'something else',
} as const;
export type RequestKind = keyof typeof REQUEST_KINDS;

/** The permissions a member may ask for. The others are for running the portal. */
export const REQUESTABLE_RIGHTS = {
  can_provision: 'create VMs from images and templates',
  can_create_vms: 'build VMs from scratch',
  can_edit_vm_hardware: 'change the processor and memory of own VMs',
  can_manage_port_forwards: 'make port forwards for own VMs',
} as const;
export type RequestableRight = keyof typeof REQUESTABLE_RIGHTS;

export const LIMITS = [
  { key: 'cores', column: 'max_cores', limit: 'maxCores', text: (n: number) => `${n} ${n === 1 ? 'core' : 'cores'}` },
  { key: 'memoryGb', column: 'max_memory_gb', limit: 'maxMemoryGb', text: (n: number) => `${n} GB memory` },
  { key: 'storageGb', column: 'max_storage_gb', limit: 'maxStorageGb', text: (n: number) => `${n} GB storage` },
] as const;

export const isKind = (kind: unknown): kind is RequestKind => typeof kind === 'string' && Object.hasOwn(REQUEST_KINDS, kind);

// One line, as it is shown in lists, mail and the audit log.
const line = (value: unknown, field: string, min = 1) => boundedString(value, { field, min, max: MAX_NAME }).replace(/\s+/g, ' ');

/** The limits somebody wants or gets: only the ones named, as whole numbers. */
export function parseLimits(value: unknown) {
  const input = validateObject(value, { fields: LIMITS.map(({ key }) => key) });
  const limits: Partial<Record<(typeof LIMITS)[number]['key'], number>> = {};
  for (const { key } of LIMITS) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== '') limits[key] = boundedInteger(input[key], { field: key, min: 1, max: 1_000_000 });
  }
  if (!Object.keys(limits).length) throw new ValidationError('Enter at least one new limit', { field: 'wanted' });
  return limits;
}

/** Check what is wanted, and keep nothing else. Throws a ValidationError. */
export function parseWanted(kind: RequestKind, value: unknown): Record<string, any> {
  if (kind === 'quota') return parseLimits(value);
  if (kind === 'port_forward') {
    const input = validateObject(value, { fields: ['port', 'protocol', 'externalPort'], required: ['port'] });
    const protocol = input.protocol ?? 'tcp';
    if (protocol !== 'tcp' && protocol !== 'udp') throw new ValidationError('The protocol is tcp or udp', { field: 'protocol' });
    return {
      port: validatePort(input.port), protocol,
      externalPort: input.externalPort === undefined || input.externalPort === null || input.externalPort === '' ? null : validatePort(input.externalPort, 'externalPort'),
    };
  }
  if (kind === 'access') {
    const input = validateObject(value, { fields: ['what', 'name'], required: ['what'] });
    if (input.what !== 'vm' && input.what !== 'network') throw new ValidationError('Ask for a VM or a network', { field: 'what' });
    return { what: input.what, name: line(input.name ?? '', 'name', 0) };
  }
  if (kind === 'right') {
    const { right } = validateObject(value, { fields: ['right'], required: ['right'] });
    if (typeof right !== 'string' || !Object.hasOwn(REQUESTABLE_RIGHTS, right)) throw new ValidationError('You cannot ask for this permission here', { field: 'right' });
    return { right };
  }
  return { subject: line(validateObject(value, { fields: ['subject'], required: ['subject'] }).subject, 'subject') };
}

export const limitsText = (limits: Record<string, any>) => LIMITS.filter(({ key }) => limits[key] !== undefined).map(({ key, text }) => text(limits[key])).join(', ');

/** What the request says, in one line. May hold words of the member: plain text only. */
export function requestTitle({ kind, wanted }: { kind: string; wanted: Record<string, any> }): string {
  switch (kind) {
    case 'quota': return `Higher limit: ${limitsText(wanted)}`;
    case 'port_forward': return `Port forward: ${wanted.port}/${wanted.protocol} to ${wanted.vm}${wanted.vmid ? ` (${wanted.vmid})` : ''}${wanted.externalPort ? `, outside port ${wanted.externalPort}` : ''}`;
    case 'access': return `Access to a ${wanted.what === 'vm' ? 'VM' : 'network'}${wanted.name ? `: ${wanted.name}` : ''}`;
    case 'right': return `Permission: ${REQUESTABLE_RIGHTS[wanted.right as RequestableRight] || wanted.right}`;
    default: return String(wanted.subject || 'Something else');
  }
}

/** What was given in the end, or '' when there is nothing to add to the request. */
export function grantedText({ kind, granted }: { kind: string; granted: Record<string, any> | null }): string {
  if (!granted) return '';
  switch (kind) {
    case 'quota': return `Your limit is now ${limitsText(granted)}.`;
    case 'port_forward': return `Reachable at ${granted.address}:${granted.externalPort}/${granted.protocol}.`;
    case 'access': return `You have ${granted.name} now.`;
    default: return '';
  }
}
