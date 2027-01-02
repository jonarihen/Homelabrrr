// Pure helpers behind the Roles page: search filtering, and the before/after diff
// shown in the review step before a role is saved.

import { isDangerPerm, permLabel } from './permissionDefs.js';

// Case-insensitive match on the role name, description, or any granted
// permission's key (also typed with spaces) or label.
export function roleMatchesQuery(role, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const hay = [
    role.name, role.description,
    ...(role.permissions || []).flatMap((k) => [k, k.replaceAll('_', ' '), permLabel(k)]),
  ].filter(Boolean).join('\n').toLowerCase();
  return hay.includes(q);
}

// The limits of a role, and of a member: what all their VMs together may use.
export const QUOTA_FIELDS = [
  { key: 'maxCores', column: 'max_cores', used: 'cores', field: 'Cores', label: 'Core limit', unit: '' },
  { key: 'maxMemoryGb', column: 'max_memory_gb', used: 'memoryGb', field: 'Memory, GB', label: 'Memory limit', unit: ' GB' },
  { key: 'maxStorageGb', column: 'max_storage_gb', used: 'diskGb', field: 'Storage, GB', label: 'Storage limit', unit: ' GB' },
];

function normQuota(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : v;
}

// Limits must be empty (none) or a whole non-negative number — the same
// rule the server enforces — so what the review shows is what gets saved.
export function isValidQuota(v) {
  if (v === null || v === undefined || v === '') return true;
  return /^\d{1,10}$/.test(String(v).trim()) && Number(String(v).trim()) <= 2147483647;
}

export function invalidRoleQuotaKeys(draft) {
  return QUOTA_FIELDS.filter((q) => !isValidQuota(draft[q.key])).map((q) => q.key);
}

function fmtQuota(v, unit) {
  return v === null ? 'no limit' : `${v}${unit}`;
}

// Draft = { name, description, permissions: string[]|Set, maxCores, maxMemoryGb, maxStorageGb }
// Original = a serialized role from GET /admin/roles (or null when creating).
// Returns a flat list of { kind, label, from?, to?, danger? } entries.
export function diffRole(original, draft) {
  const changes = [];
  const before = original || { name: '', description: '', permissions: [] };
  if ((draft.name || '').trim() !== (before.name || '')) {
    changes.push({ kind: 'field', label: 'Name', from: before.name || '—', to: (draft.name || '').trim() });
  }
  if ((draft.description || '') !== (before.description || '')) {
    changes.push({ kind: 'field', label: 'Description', from: before.description || '—', to: draft.description || '—' });
  }
  const oldPerms = new Set(before.permissions || []);
  const newPerms = new Set(draft.permissions || []);
  for (const key of [...newPerms].filter((k) => !oldPerms.has(k)).sort()) {
    changes.push({ kind: 'grant', label: permLabel(key), key, danger: isDangerPerm(key) });
  }
  for (const key of [...oldPerms].filter((k) => !newPerms.has(k)).sort()) {
    changes.push({ kind: 'revoke', label: permLabel(key), key });
  }
  for (const q of QUOTA_FIELDS) {
    const from = normQuota(before[q.column]);
    const to = normQuota(draft[q.key]);
    if (from !== to) changes.push({ kind: 'field', label: q.label, from: fmtQuota(from, q.unit), to: fmtQuota(to, q.unit) });
  }
  return changes;
}
