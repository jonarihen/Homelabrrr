// Folder listings, each fetched once. Every listing is a request to the server,
// so what is known is filtered in the browser, until something changes there.
const FRESH_MS = 30_000;
// Answers about the folder itself, which would be the same a second later.
const FINAL = [400, 403, 404];

/** `list(path, signal)` fetches a listing: { path, entries }. */
export function createFolderCache(list, now = Date.now) {
  let known = new Map(); // path → { listing } or { error }, with the time
  const put = (path, listing) => {
    const entry = { listing, at: now() };
    known.set(path, entry);
    if (listing.path) known.set(listing.path, entry); // the same folder behind a link
  };
  const fetch = async (path, signal) => {
    const mine = known;
    try {
      const listing = await list(path, signal);
      // Not when something changed on the way, or nobody waits for it any more.
      if (mine === known && !signal?.aborted) put(path, listing);
      return listing;
    } catch (error) {
      if (mine === known && !signal?.aborted && FINAL.includes(error?.response?.status)) known.set(path, { error, at: now() });
      throw error;
    }
  };
  return {
    /** { listing }, { error }, or undefined when it has not been looked at. */
    peek: (path) => known.get(path),
    put,
    fetch,
    /** The listing, without asking again if that was only a moment ago. */
    async get(path, signal) {
      const entry = known.get(path);
      if (!entry || now() - entry.at > FRESH_MS) return fetch(path, signal);
      if (entry.error) throw entry.error;
      return entry.listing;
    },
    clear() { known = new Map(); },
  };
}

/**
 * Fetches the folder somebody is typing in, when they pause for `delay`. One at a
 * time: a folder that is no longer wanted is dropped. Each answer is stored
 * under its own folder, so a late one can never stand in for a newer one.
 */
export function createFolderLoader(cache, onAnswer, delay = 150) {
  let timer;
  let running = null; // { path, controller }
  const go = async (path) => {
    const mine = { path, controller: new AbortController() };
    running = mine;
    let error = null;
    try { await cache.fetch(path, mine.controller.signal); } catch (err) { error = err; }
    if (running !== mine) return;
    running = null;
    onAnswer(path, error);
  };
  const stop = () => {
    clearTimeout(timer);
    running?.controller.abort();
    running = null;
  };
  return {
    stop,
    want(path, { soon = false } = {}) {
      clearTimeout(timer);
      if (running?.path === path) return;
      stop();
      if (cache.peek(path)) return;
      if (soon) go(path);
      else timer = setTimeout(go, delay, path);
    },
  };
}
