export const MAX_SERVERS = 24; // as in backend/src/utils/sshWorkspace.ts

// Pane order is independent of sidebar order. Switching to a third server
// replaces only the focused pane, keeping both live connections mounted.
/** Whether a server is in there already, or fits in. */
export const hasRoom = ({ servers }, id) => servers.length < MAX_SERVERS || servers.some((s) => s.id === id);

/** "Quick access", or "Quick access 2" when there is one: names are unique per person. */
export function freeName(name, projects) {
  for (let n = 1; ; n += 1) {
    const next = n === 1 ? name : `${name} ${n}`;
    if (!projects.some((p) => p.name.toLowerCase() === next.toLowerCase())) return next;
  }
}

export function showServer(layout, id, split = false) {
  if (layout.active === id) return layout;
  const entry = { id, selected: 0, tabs: [{ kind: 'shell' }], identity: null };
  const servers = layout.servers.some((s) => s.id === id) ? layout.servers : [...layout.servers, entry];
  let panes = layout.split;
  if (split && layout.active) panes = [layout.active, id];
  else if (panes && !panes.includes(id)) panes = panes.map((pane) => pane === layout.active ? id : pane);
  return { active: id, servers, ...(panes && { split: panes }), ...(panes && !split && layout.ratio && { ratio: layout.ratio }) };
}

// `ratio` is the width of the left side in percent. Two halves are not written
// down, like in the layouts from before the divider could be moved.
export const HALF = 50;
export const RATIO = { min: 20, max: 80 }; // as in backend/src/utils/sshWorkspace.ts
export const clampRatio = (value) => Math.round(Math.min(RATIO.max, Math.max(RATIO.min, value)));

export function resizeSplit(layout, value) {
  const { ratio = HALF, ...rest } = layout;
  const next = clampRatio(value);
  if (!layout.split || next === ratio) return layout;
  return next === HALF ? rest : { ...rest, ratio: next };
}

/** Each server keeps its width on the other side. */
export function swapSides(layout) {
  if (!layout.split) return layout;
  const [left, right] = layout.split;
  return resizeSplit({ ...layout, split: [right, left] }, 100 - (layout.ratio ?? HALF));
}

export function removeServer(layout, id, launched) {
  const servers = layout.servers.filter((s) => s.id !== id);
  const active = layout.split?.find((pane) => pane !== id && launched.has(pane)) ?? servers.find((s) => launched.has(s.id))?.id ?? null;
  return { active, servers };
}

/** With the servers somebody else has added to `base`, the last layout both knew. */
export function takeOver(layout, base, theirs) {
  const known = new Set([...base.servers, ...layout.servers].map((s) => s.id));
  const added = theirs.servers.filter((s) => !known.has(s.id)).slice(0, MAX_SERVERS - layout.servers.length);
  return added.length ? { ...layout, servers: [...layout.servers, ...added] } : layout;
}

export function moveItem(items, id, index) {
  const at = items.findIndex((item) => item.id === id);
  if (at < 0 || index < 0 || index >= items.length || index === at) return items;
  const result = items.slice();
  result.splice(index, 0, ...result.splice(at, 1));
  return result;
}

export function cycle(items, current, step) {
  const index = items.indexOf(current);
  if (index < 0) return step > 0 ? items[0] : items.at(-1);
  return items[(index + step + items.length) % items.length];
}
