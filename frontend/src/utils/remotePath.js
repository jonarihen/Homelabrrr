// Paths on a server, and the field to type them in (pure). `here` is the folder
// that is open and `home` the one the SFTP server starts in, which is the only
// way to know it: the server itself does not understand "~".

/** `folder` is an absolute path. */
export const joinPath = (folder, name) => `${folder === '/' ? '' : folder}/${name}`;
export const parentOf = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
export const baseName = (path) => path.slice(path.lastIndexOf('/') + 1);

// Copied out of a shell, a path can be quoted or have "\ " for a space.
function unquote(text) {
  const quoted = /^(['"])(.+)\1$/s.exec(text.trim());
  return quoted ? quoted[2] : text.replaceAll('\\ ', ' ');
}

/** An absolute path without "~", "..", double slashes or a slash at the end. */
export function absolutePath(text, { here, home }) {
  let path = unquote(text);
  if (/^~(?=\/|$)/.test(path)) path = home + path.slice(1);
  else if (!path.startsWith('/')) path = `${here}/${path}`;
  const parts = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

/** What to open for the typed text. Spaces and line breaks around a pasted path do not belong to it. */
export const typedPath = (text, where) => absolutePath(text.trim(), where);

/** The folder typed so far, and the beginning of the next name after it. */
export function splitTyped(text, where) {
  const typed = text.trimStart();
  const at = typed.lastIndexOf('/') + 1;
  const start = typed.slice(0, at);
  return { start, part: unquote(typed.slice(at)), folder: absolutePath(start, where) };
}

/** A path as one word of a shell command. */
export const shellQuote = (path) => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`);

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const compareNames = (a, b) => byName.compare(a, b) || (a < b ? -1 : Number(a > b));

/** A folder, or a link to one. */
export const isFolder = (entry) => entry.type === 'directory' || entry.target === 'directory';

/**
 * What the next name can be: { name, folder, at }, with the place in the name
 * where the typed part is. The name itself comes first, then those that start
 * with it, then the rest, and folders before files in each group. `start` is
 * what was typed before it.
 */
export function suggestNames(entries, part, start = '') {
  // No slash needed for these: the folder above, and home.
  if (part === '..' || (part === '~' && !start)) return [{ name: part, folder: true, at: 0 }];
  const wanted = part.toLowerCase();
  const rank = ({ name, at }) => (name === part ? 0 : at === 0 ? 1 : 2);
  return entries
    .filter(({ name }) => part.startsWith('.') || !name.startsWith('.'))
    .map((entry) => ({ name: entry.name, folder: isFolder(entry), at: entry.name.toLowerCase().indexOf(wanted) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => rank(a) - rank(b) || b.folder - a.folder || compareNames(a.name, b.name));
}

function commonStart(names) {
  let length = names[0].length;
  for (const name of names) while (!name.startsWith(names[0].slice(0, length))) length -= 1;
  return names[0].slice(0, length);
}

/**
 * Tab, as in a shell: first to the longest beginning that the matches share,
 * then to the chosen one. Returns { part } to type, { take } with the index of
 * the option to fill in, { choose } to only point at one, or null when there is
 * nothing to complete, so that Tab can leave the field as everywhere else.
 * `picked` says that somebody already chose `active` with the arrows.
 */
export function completeOnTab(part, options, active, picked) {
  if (!options.length) return null;
  if (picked) return { take: active };
  const starts = options.filter(({ at }) => at === 0);
  if (starts.length === 1) {
    const [only] = starts;
    return only.name === part && !only.folder ? null : { take: options.indexOf(only) };
  }
  const common = starts.length ? commonStart(starts.map(({ name }) => name)) : '';
  if (common !== part && common.toLowerCase().startsWith(part.toLowerCase())) return { part: common };
  return active >= 0 ? { take: active } : { choose: 0 };
}

/** Why a folder could not be opened, from the portal's answer. */
export function folderProblem(path, error) {
  const code = error?.response?.data?.code;
  if (code === 'SFTP_PATH_NOT_FOUND' || code === 'SFTP_NOT_A_DIRECTORY') return `There is no folder ${path}.`;
  if (code === 'SFTP_PERMISSION_DENIED') return `This login may not open ${path}.`;
  return error?.response?.data?.error || 'The server did not answer. Try it again.';
}
