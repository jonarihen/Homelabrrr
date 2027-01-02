// Sorting, filtering and selecting in a folder (pure).
import { compareNames, isFolder } from './remotePath.js';

export const SORT_KEYS = ['name', 'size', 'modified'];
const VALUES = { size: (entry) => entry.size || 0, modified: (entry) => entry.modifyTime || 0 };

/** Folders stay on top, whichever way the rest is sorted, and equal ones are in the order of their names. */
export function sortEntries(entries, { key, down }) {
  const sign = down ? -1 : 1;
  return [...entries].sort((a, b) => {
    if (isFolder(a) !== isFolder(b)) return isFolder(a) ? -1 : 1;
    if (key === 'name') return sign * compareNames(a.name, b.name);
    // A folder's size says nothing about what is in it.
    const difference = key === 'size' && isFolder(a) ? 0 : VALUES[key](a) - VALUES[key](b);
    return sign * difference || compareNames(a.name, b.name);
  });
}

/** The sort after clicking a header: the newest and biggest are what people look for first. */
export const nextSort = (sort, key) => (sort.key === key ? { key, down: !sort.down } : { key, down: key !== 'name' });

/** Names that contain every word of the filter. */
export function filterEntries(entries, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? entries.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word))) : entries;
}

/** `selected` after clicking the checkbox of `name`. With `from`, all between the two get the same state. */
export function toggleSelection(selected, names, name, from = null) {
  const next = new Set(selected);
  const on = !selected.has(name);
  const ends = [names.indexOf(name), names.indexOf(from ?? name)];
  const range = ends.includes(-1) ? [name] : names.slice(Math.min(...ends), Math.max(...ends) + 1);
  for (const one of range) { if (on) next.add(one); else next.delete(one); }
  return next;
}

const count = (number, one) => `${number} ${one}${number === 1 ? '' : 's'}`;
/** "3 files and 1 folder" */
export function describeEntries(entries) {
  const folders = entries.filter(isFolder).length;
  const files = entries.length - folders;
  return [files && count(files, 'file'), folders && count(folders, 'folder')].filter(Boolean).join(' and ');
}

export function formatSize(bytes) {
  if (bytes == null) return '—';
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(bytes, 1)) / 10));
  return unit ? `${(bytes / 1024 ** unit).toFixed(1)} ${['', 'KB', 'MB', 'GB', 'TB'][unit]}` : `${bytes} B`;
}
