// A layout is a list of bookmarks. Keep only the fields needed to reopen them.
// SSH config IDs follow migrations and disappear on deletion (even if a VMID
// is reused). No host, key, credential, terminal contents or tmux IDs here.
import { httpError } from './httpError.ts';

const validText = (value: unknown, length: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= length && !/[\p{Cc}]/u.test(value);

export function workspaceName(value: unknown) {
  if (typeof value !== 'string' || !validText(value.trim(), 64)) throw httpError(400, 'Enter a workspace name of up to 64 characters');
  return value.trim();
}

export function workspaceId(value: unknown) {
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 2147483647) throw httpError(400, 'Invalid workspace identifier');
  return Number(value);
}

function terminalTabs(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 8) throw httpError(400, 'Use 1 to 8 terminals per server');
  const names = new Set<string>();
  const numbers = new Set<number>();
  return value.map((tab) => {
    if (tab?.kind === 'shell') {
      if (tab.number === undefined) return { kind: 'shell' }; // legacy layout or login shell
      const number = workspaceId(tab.number);
      if (number < 2 || numbers.has(number)) throw httpError(400, 'Invalid or duplicate shell number');
      numbers.add(number);
      return { kind: 'shell', number };
    }
    if (tab?.kind !== 'tmux' || !validText(tab.name, 100) || names.has(tab.name)) throw httpError(400, 'Invalid or duplicate tmux session');
    names.add(tab.name);
    return { kind: 'tmux', name: tab.name };
  });
}

export function workspaceLayout(value: any) {
  if (!Array.isArray(value?.servers) || value.servers.length > 24) throw httpError(400, 'Use at most 24 servers in a workspace');
  const ids = new Set<number>();
  const servers = value.servers.map((server) => {
    const id = workspaceId(server?.id);
    if (ids.has(id)) throw httpError(400, 'A server can only appear once');
    ids.add(id);
    const tabs = terminalTabs(server.tabs);
    if (tabs.length === 8 && !tabs.some((tab) => tab.kind === 'shell' && !tab.number)) throw httpError(400, 'Reserve one terminal for the login shell');
    const selected = server.selected;
    if (!Number.isInteger(selected) || selected < 0 || selected >= tabs.length) throw httpError(400, 'Invalid selected tab');
    const identity = server.identity ?? null;
    if (identity !== null && (typeof identity !== 'string' || !/^[a-f0-9]{64}$/.test(identity))) throw httpError(400, 'Invalid SSH identity');
    if (!identity && tabs.some((tab) => tab.kind === 'tmux')) throw httpError(400, 'A tmux session needs a verified sign-in');
    const { color, label } = server;
    if (color !== undefined && (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color))) throw httpError(400, 'Invalid server color');
    if (label !== undefined && (!validText(label, 24) || !label.trim())) throw httpError(400, 'Invalid environment label');
    return { id, selected, tabs, identity, ...(color && { color }), ...(label && { label: label.trim() }) };
  });
  const active = value.active;
  if (active !== null && !ids.has(active)) throw httpError(400, 'Unknown active server');
  const split = value.split;
  if (split === undefined) return { active, servers };
  if (!Array.isArray(split) || split.length !== 2 || split[0] === split[1]
      || !split.includes(active) || !split.every((id) => ids.has(id))) {
    throw httpError(400, 'Split view requires two different servers and a focused pane');
  }
  // The width of the left side in percent, left out for two halves as in every
  // layout from before it could be moved.
  const { ratio } = value;
  if (ratio !== undefined && (!Number.isInteger(ratio) || ratio < 20 || ratio > 80)) throw httpError(400, 'Invalid split position');
  return { active, servers, split, ...(ratio && ratio !== 50 && { ratio }) };
}
