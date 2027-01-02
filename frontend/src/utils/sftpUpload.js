// What to do with files whose name is already taken in the folder.

/** "photo.jpg" → "photo (1).jpg", the first number nobody uses. */
export function freeName(name, taken) {
  const dot = name.lastIndexOf('.');
  const [base, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let number = 1; ; number += 1) {
    const candidate = `${base} (${number})${ending}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The names among `uploads` that the folder already has. */
export function takenNames(uploads, entries) {
  const present = new Set(entries.map((entry) => entry.name));
  return uploads.map(({ name }) => name).filter((name) => present.has(name));
}

/**
 * The uploads to make, in order, as { file, name, replace }. `uploads` holds
 * { file, name }: the name to use, which is not the file's own any more when an
 * earlier "keep both" chose another.
 * `choice` says what happens to taken names: 'replace', 'keep' (a free name for
 * the new file) or 'skip'.
 */
export function planUploads(uploads, entries, choice) {
  const taken = new Set(entries.map((entry) => entry.name));
  return uploads.flatMap(({ file, name }) => {
    if (!taken.has(name)) { taken.add(name); return [{ file, name, replace: false }]; }
    if (choice === 'skip') return [];
    if (choice === 'replace') return [{ file, name, replace: true }];
    const free = freeName(file.name, taken);
    taken.add(free);
    return [{ file, name: free, replace: false }];
  });
}
