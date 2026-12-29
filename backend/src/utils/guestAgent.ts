// QEMU guest agent: the VM's `agent` config line, and what the agent reports.
// Pure and unit-tested; the Proxmox calls live in routes/vms/guestAgent.ts.
//
// Everything the agent reports is written by the guest, so it is untrusted:
// strings are stripped of control characters and cut, lists are capped.

export type AgentSettings = {
  enabled: boolean;
  /** Freeze filesystems around backups, snapshots and clones. */
  freezeFs: boolean;
  /** Run fstrim after a disk move or a migration. */
  fstrim: boolean;
  type: 'virtio' | 'isa';
};

const DEFAULTS: AgentSettings = { enabled: false, freezeFs: true, fstrim: false, type: 'virtio' };
// One setting, three spellings: `freeze-fs` is current, the other two are its
// aliases. Hosts older than the rename only accept `freeze-fs-on-backup`, and
// newer ones still do, so that is the one written when none is present yet.
const FREEZE_KEYS = ['freeze-fs', 'guest-fsfreeze', 'freeze-fs-on-backup'];

const isTrue = (value: string | undefined) => /^(1|on|yes|true)$/i.test(value ?? '');

// `agent: 1,fstrim_cloned_disks=1`: a bare first value is `enabled`.
function agentFields(line: unknown): Map<string, string> {
  const fields = new Map<string, string>();
  for (const part of String(line ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const at = part.indexOf('=');
    if (at === -1) fields.set('enabled', part);
    else fields.set(part.slice(0, at), part.slice(at + 1));
  }
  return fields;
}

export function parseAgentConfig(line: unknown): AgentSettings {
  const fields = agentFields(line);
  const freezeKey = FREEZE_KEYS.find((key) => fields.has(key));
  return {
    enabled: isTrue(fields.get('enabled')),
    freezeFs: freezeKey ? isTrue(fields.get(freezeKey)) : DEFAULTS.freezeFs,
    fstrim: isTrue(fields.get('fstrim_cloned_disks')),
    type: fields.get('type') === 'isa' ? 'isa' : 'virtio',
  };
}

/**
 * The `agent` line with `settings` applied to the current one. Properties the
 * portal does not manage (such as `sync-time-on-resume`) are kept, and a
 * default the line never mentioned stays unmentioned.
 */
export function buildAgentConfig(current: unknown, settings: AgentSettings): string {
  const fields = agentFields(current);
  fields.delete('enabled');
  const put = (key: string, value: string, isDefault: boolean) => {
    if (fields.has(key) || !isDefault) fields.set(key, value);
  };
  put(FREEZE_KEYS.find((key) => fields.has(key)) ?? 'freeze-fs-on-backup', settings.freezeFs ? '1' : '0', settings.freezeFs === DEFAULTS.freezeFs);
  put('fstrim_cloned_disks', settings.fstrim ? '1' : '0', settings.fstrim === DEFAULTS.fstrim);
  put('type', settings.type, settings.type === DEFAULTS.type);
  return [`enabled=${settings.enabled ? 1 : 0}`, ...[...fields].map(([key, value]) => `${key}=${value}`)].join(',');
}

/** Validate a settings body from the client; the error text is user-facing. */
export function parseAgentSettings(body: unknown): { settings: AgentSettings } | { error: string } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  for (const key of ['enabled', 'freezeFs', 'fstrim'] as const) {
    if (typeof input[key] !== 'boolean') return { error: `${key} must be true or false` };
  }
  if (input.type !== 'virtio' && input.type !== 'isa') return { error: 'type must be "virtio" or "isa"' };
  return { settings: { enabled: input.enabled as boolean, freezeFs: input.freezeFs as boolean, fstrim: input.fstrim as boolean, type: input.type } };
}

/**
 * Read the agent line from a Proxmox `pending` list: `active` is what the
 * running VM uses, `configured` what it will use after its next full start.
 */
export function agentFromPending(pending: unknown) {
  const entry = (Array.isArray(pending) ? pending : []).find((item) => item?.key === 'agent');
  const staged = !!entry && (entry.pending !== undefined || !!Number(entry.delete));
  const configuredLine = !staged ? entry?.value : entry.pending;
  return {
    configuredLine,
    configured: parseAgentConfig(configuredLine),
    active: parseAgentConfig(entry?.value),
    staged,
  };
}

// ─── What the agent reports ──────────────────────────────────────────────────

const MAX_ITEMS = 64;

function text(value: unknown, max = 120): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max);
}

// Proxmox may hand a number back as a string.
const count = (value: unknown): number | null => (/^\d+$/.test(String(value ?? '')) ? Number(value) : null);
const result = (payload: any): any => (payload && typeof payload === 'object' && 'result' in payload ? payload.result : payload);
const list = (payload: unknown): any[] => {
  const value = result(payload);
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
};

export const normalizeAgentVersion = (payload: unknown) => text(result(payload)?.version, 40);
export const normalizeHostName = (payload: unknown) => text(result(payload)?.['host-name'], 253);

export function normalizeOsInfo(payload: unknown) {
  const os = result(payload);
  if (!os || typeof os !== 'object') return null;
  const name = text(os['pretty-name']) || [text(os.name), text(os.version)].filter(Boolean).join(' ');
  const kernel = text(os['kernel-release']);
  const arch = text(os.machine, 40);
  return name || kernel ? { name, kernel, arch } : null;
}

export function normalizeTimezone(payload: unknown) {
  const zone = result(payload);
  const offset = Number(zone?.offset);
  if (zone?.offset === undefined || !Number.isFinite(offset) || Math.abs(offset) > 86400) return null;
  return { zone: text(zone.zone, 60), offsetSeconds: offset };
}

export function normalizeUsers(payload: unknown): string[] {
  const names = list(payload).map((entry) => [text(entry.domain, 60), text(entry.user, 60)].filter(Boolean).join('\\'));
  return [...new Set(names.filter(Boolean))].slice(0, MAX_ITEMS);
}

// Read-only images that are always 100% full, and say nothing about free space.
const IMAGE_FILESYSTEMS = new Set(['squashfs', 'iso9660', 'udf', 'cdfs', 'erofs']);

export function normalizeFilesystems(payload: unknown) {
  const seen = new Set<string>();
  const out: Array<{ mountpoint: string; device: string; type: string; usedBytes: number | null; totalBytes: number | null }> = [];
  const mounts = list(payload)
    .map((fs) => ({ mountpoint: text(fs.mountpoint, 200), device: text(fs.name, 200), type: text(fs.type, 40), usedBytes: count(fs['used-bytes']), totalBytes: count(fs['total-bytes']) }))
    .filter((fs) => fs.mountpoint && !IMAGE_FILESYSTEMS.has(fs.type.toLowerCase()))
    // Shortest first, so a bind mount never hides the filesystem's own mount.
    .sort((a, b) => a.mountpoint.length - b.mountpoint.length || a.mountpoint.localeCompare(b.mountpoint));
  for (const fs of mounts) {
    // The same device mounted again (bind mounts, btrfs subvolumes) is the same space.
    if (fs.device && seen.has(fs.device)) continue;
    seen.add(fs.device);
    out.push(fs);
  }
  return out.slice(0, MAX_ITEMS).sort((a, b) => a.mountpoint.localeCompare(b.mountpoint));
}

export function normalizeInterfaces(payload: unknown) {
  return list(payload).map((nic) => {
    const addresses = (Array.isArray(nic['ip-addresses']) ? nic['ip-addresses'] : [])
      .map((entry: any) => ({ ip: text(entry?.['ip-address'], 60), prefix: count(entry?.prefix) }))
      // Loopback and link-local addresses identify nothing outside the guest.
      .filter(({ ip }) => ip && !/^(127\.|169\.254\.|::1$|fe[89ab][0-9a-f]:)/i.test(ip));
    return { name: text(nic.name, 60), mac: text(nic['hardware-address'], 20), addresses: addresses.slice(0, 16) };
  }).filter((nic) => nic.addresses.length > 0).slice(0, MAX_ITEMS);
}
