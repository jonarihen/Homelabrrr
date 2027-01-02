// The folders somebody worked in, per user and VM, for the path field. They stay
// in this browser, hold no file names, and go when the user signs out.
const PREFIX = 'homelabrrr.recentFolders:';
const LIMIT = 5;

const inside = (folder, path) => path !== folder && path.startsWith(folder === '/' ? '/' : `${folder}/`);

/**
 * The list after opening `path`, newest first. Only where somebody arrived is
 * worth keeping: a folder on the way there is replaced by the one inside it, and
 * going back up adds nothing.
 */
export function visitFolder(list, path) {
  const [last] = list;
  if (last && inside(path, last)) return list;
  const others = last && inside(last, path) ? list.slice(1) : list;
  return [path, ...others.filter((other) => other !== path)].slice(0, LIMIT);
}

const keyFor = (userId, vm) => `${PREFIX}${userId}:${vm}`;

export function readRecentFolders(userId, vm) {
  try {
    const list = JSON.parse(localStorage.getItem(keyFor(userId, vm)));
    return Array.isArray(list) ? list.filter((path) => typeof path === 'string' && path.startsWith('/')).slice(0, LIMIT) : [];
  } catch { return []; }
}

export function saveRecentFolders(userId, vm, list) {
  try { localStorage.setItem(keyFor(userId, vm), JSON.stringify(list)); } catch { /* storage blocked */ }
}

export function forgetRecentFolders() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
  } catch { /* storage blocked */ }
}
