// What a new VM takes of somebody's limits, before it is created. The server
// counts the same way and has the last word (backend: utils/quota.ts).

const LIMITS = [
  { key: 'cores', limit: 'maxCores', label: 'CPU', unit: 'cores' },
  { key: 'memoryGb', limit: 'maxMemoryGb', label: 'Memory', unit: 'GB' },
  { key: 'diskGb', limit: 'maxStorageGb', label: 'Storage', unit: 'GB' },
];
const number = (value) => Math.max(0, Number.parseFloat(value) || 0);
const short = (n) => Math.round(n * 10) / 10;

/** `{ limits: [{ key, label, percent, text, over }], over, text }`; `limits` only holds the ones that exist. */
export function costOf(quota, size = {}) {
  const limits = LIMITS.filter(({ limit }) => quota?.limits?.[limit] != null).map(({ key, limit, label, unit }) => {
    const max = quota.limits[limit];
    const used = number(quota.usage?.[key]) + number(size[key]);
    return { key, label, percent: max ? (used / max) * 100 : 101, text: `${short(used)} of ${short(max)} ${unit}`, over: used > max };
  });
  const cores = number(size.cores);
  return {
    limits,
    over: limits.some((limit) => limit.over),
    text: `${cores} ${cores === 1 ? 'core' : 'cores'}, ${number(size.memoryGb)} GB memory and a disk of ${number(size.diskGb)} GB`,
  };
}
