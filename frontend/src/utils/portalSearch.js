// The search of the portal (Ctrl+K): what can be found, which results come first and
// which part of them matched. Pure, so it answers while typing. What is in the index
// is decided by the server, GET /api/search.
import { makeCan, visibleSections } from './navSections.js';

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
export const SEARCH_KEYS = IS_MAC ? '⌘K' : 'Ctrl K';

/** Ctrl+K, or Cmd+K on a Mac, where Ctrl+K deletes to the end of the line. */
export function isSearchKey(event, mac = IS_MAC) {
  return event.key?.toLowerCase() === 'k' && !event.altKey && !event.shiftKey && !event.isComposing
    && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
}

// Other words people look for a page with.
const PAGE_WORDS = {
  '/welcome': 'home start notices status',
  '/dashboard': 'virtual machines containers servers',
  '/websites': 'domain https certificate publish',
  '/ssh': 'terminal console shell',
  '/ssh-keys': 'public private key',
  '/energy': 'electricity power cost budget',
  '/support': 'donate paypal ko-fi',
  '/account': 'password two-factor 2fa passkey recovery codes sign in profile',
  '/account/console': 'terminal font theme colours clipboard',
  '/account/notifications': 'mail email discord',
  '/account/api': 'token script',
  '/admin/hosts': 'proxmox node server maintenance storage ilo',
  '/admin/templates': 'cloud image iso',
  '/admin/assignments': 'owner member claim tags',
  '/admin/leases': 'expire expiry',
  '/admin/operations': 'backup database restore key rotation',
  '/admin/vlans': 'vlan subnet',
  '/admin/policies': 'policy policies firewall allow block',
  '/admin/port-forwarding': 'port forwarding public address wan vip',
  '/admin/firewalls': 'fortigate wan vdom',
  '/admin/workflows': 'fortigate steps automation',
  '/admin/websites': 'caddy reverse proxy domain certificate',
  '/admin/users': 'users people account invite password',
  '/admin/roles': 'permission rights limits quota',
  '/admin/audit-log': 'history who changed log',
  '/admin/notifications': 'mail server smtp discord webhook',
  '/admin/energy-data': 'electricity meter eloverblik tariff',
  '/admin/paypal': 'donate ko-fi money',
};
const ACCOUNT_PAGES = [['/account/console', 'SSH console settings'], ['/account/notifications', 'Notifications'], ['/account/api', 'API access']];

// In this order where two groups match equally well.
export const GROUPS = ['VMs', 'Actions', 'Pages', 'Members', 'Networks', 'Port forwards', 'Websites', 'Hosts'];

const text = (value) => ({ text: String(value) });
const data = (value) => ({ text: String(value), data: true });
const vmPath = ({ node, vmid }) => `/vm/${node}/${vmid}`;
const ownerText = (vm) => vm.owners?.map((owner) => (owner.you ? 'yours' : owner.name)).join(', ') || (vm.owners && !vm.template ? 'nobody’s' : '');

/**
 * Everything one person can find. `pages` are the links of the menu, `index` the
 * answer of the server (null while it is on its way). Each entry: `title`, `detail`
 * (what it is, in pieces), `words` (found by these but not shown), and what it does:
 * `to` a page, `ssh` to a VM, or `restore` the minimized workspace.
 */
export function searchEntries({ index, user, pages = [], workspace = null, inWorkspace = false }) {
  const can = makeCan(user);
  const entries = [];
  const add = (group, key, title, detail, rest) => entries.push({ group, key, title, detail: detail.filter((piece) => piece?.text), words: [], ...rest });

  for (const { to, label } of pages) {
    const words = [PAGE_WORDS[to] || ''];
    if (to === '/provision') add('Actions', to, label, [text('Create a VM')], { to, words: ['create deploy machine container image'] });
    // The list of workspaces would close the one that is open.
    else if (to === '/ssh' && workspace) add('Actions', 'restore', `Restore workspace ${workspace.name}`, [text('Terminals stay connected')], { restore: true, words });
    else if (to !== '/ssh' || !inWorkspace) add('Pages', to, label, [text('Page')], { to, words });
  }
  for (const [to, label] of ACCOUNT_PAGES) add('Pages', to, label, [text('Page, Account')], { to, words: [PAGE_WORDS[to], 'account'] });
  for (const section of visibleSections(can)) {
    for (const { to, label } of section.links) add('Pages', to, label, [text(`Page, ${section.label}`)], { to, words: [PAGE_WORDS[to] || ''] });
  }
  if (can('canManageUsers')) add('Actions', 'add-member', 'Add a member', [text('New account or invite link')], { to: '/admin/users?add=1', words: ['create account person people'] });
  if (!index) return entries;

  for (const vm of index.vms || []) {
    const kind = vm.type === 'lxc' ? 'Container' : 'VM';
    add('VMs', `vm:${vm.node}/${vm.vmid}`, vm.name, [text(`${kind} ${vm.vmid}`), text(vm.template ? 'template' : vm.status), text(ownerText(vm))], {
      to: vmPath(vm), ids: [String(vm.vmid)], addresses: vm.addresses, words: [vm.hostName, vm.owners?.some((owner) => owner.you) ? vm.owners.find((owner) => owner.you).name : ''],
    });
    if (vm.canOperate && vm.status === 'running' && !inWorkspace) {
      add('Actions', `ssh:${vm.node}/${vm.vmid}`, `Open SSH on ${vm.name}`, [text(`Terminal, ${kind} ${vm.vmid}`)], { ssh: { nodeRef: vm.node, vmid: vm.vmid, name: vm.name }, ids: [String(vm.vmid)], addresses: vm.addresses, follows: vm.name, words: ['open console shell'] });
    }
  }
  for (const person of index.users || []) {
    add('Members', `user:${person.id}`, person.name, [text('Member'), text(person.isAdmin ? 'administrator' : person.role ? `role ${person.role}` : ''), text(person.vmCount === 1 ? '1 VM' : `${person.vmCount} VMs`)], { to: `/admin/users?user=${person.id}`, words: ['user account'] });
  }
  for (const network of index.networks || []) {
    add('Networks', `network:${network.id}`, network.name, [text('Network'), text(`tag ${network.tag}`), data(network.subnets.join(', '))], { to: `/admin/vlans?network=${network.id}`, ids: [String(network.tag)], words: ['vlan'] });
  }
  for (const forward of index.forwards || []) {
    add('Port forwards', `forward:${forward.firewallId}/${forward.name}`, forward.name, [text('Port forward'), data(`${forward.externalIp || 'WAN'}:${forward.externalPort}/${forward.protocol} → ${forward.targetIp}:${forward.targetPort}`)], {
      to: `/admin/port-forwarding?firewall=${forward.firewallId}&forward=${encodeURIComponent(forward.name)}`, ids: [String(forward.externalPort)], words: [forward.firewall],
    });
  }
  const sites = can('canManageWebsites') ? '/admin/websites' : '/websites';
  for (const site of index.websites || []) {
    add('Websites', `site:${site.id}`, site.domain, [text('Website'), text(site.status), text(site.owner && site.owner !== user?.username ? site.owner : '')], { to: `${sites}?site=${site.id}` });
  }
  for (const host of index.hosts || []) {
    add('Hosts', `host:${host.id}`, host.name, [text('Host'), data(host.address)], { to: `/admin/hosts?host=${host.id}`, words: ['proxmox server'] });
  }
  return entries;
}

// How well one word matches one field: all of it, its start, the start of a word in it, or somewhere.
function quality(field, word) {
  const value = String(field || '').toLowerCase();
  const at = value.indexOf(word);
  if (at < 0) return 0;
  if (value === word) return 100;
  if (at === 0) return 80;
  return /[^\p{L}\p{N}]/u.test(value[at - 1]) ? 60 : 40;
}

const words = (query) => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

function score(entry, wanted) {
  let total = 0;
  for (const word of wanted) {
    // "Open SSH on api-01" goes with its VM, and is asked for by "ssh".
    const title = entry.follows ? Math.max(quality(entry.follows, word), quality('ssh', word) * 0.75) : quality(entry.title, word);
    const best = Math.max(
      title,
      ...(entry.ids || []).map((id) => quality(id, word)),
      ...(entry.addresses || []).map((address) => quality(address, word) * 0.95),
      ...entry.detail.map((piece) => quality(piece.text, word) * 0.6),
      ...entry.words.map((other) => quality(other, word) * 0.5),
    );
    if (!best) return 0;
    total += best;
  }
  return total / wanted.length;
}

// The address that was looked for, otherwise the first one.
function shownAddress({ addresses = [] }, wanted) {
  return addresses.find((address) => wanted.some((word) => address.toLowerCase().includes(word))) || addresses[0];
}
const shown = (entry, wanted) => {
  const address = shownAddress(entry, wanted);
  return address ? { ...entry, detail: [...entry.detail, data(address)] } : entry;
};

const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true });
// Actions stay few, or every VM of a group of names would offer one.
const limit = (name) => (name === 'Actions' ? 3 : 6);

/** The results in groups, the best first: [{ name, entries, more }]. Every word typed has to match. */
export function findEntries(entries, query) {
  const wanted = words(query);
  if (!wanted.length) return [];
  const found = entries.map((entry) => ({ entry, score: score(entry, wanted) })).filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || byTitle(a.entry, b.entry));
  const groups = Map.groupBy(found, (hit) => hit.entry.group);
  return [...groups].sort(([a, [bestA]], [b, [bestB]]) => bestB.score - bestA.score || GROUPS.indexOf(a) - GROUPS.indexOf(b))
    .map(([name, hits]) => ({ name, entries: hits.slice(0, limit(name)).map((hit) => shown(hit.entry, wanted)), more: Math.max(0, hits.length - limit(name)) }));
}

/** Before anything is typed: what was opened lately, then the actions and pages. */
export function startEntries(entries, recent, { loaded, pathname }) {
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const lately = recent
    // Once the index is here, whatever is not in it any more is gone for this person.
    .map((entry) => (byKey.has(entry.key) ? shown(byKey.get(entry.key), []) : loaded ? null : entry))
    .filter((entry) => entry && entry.to !== pathname);
  const used = new Set(lately.map((entry) => entry.key));
  const rest = (group) => entries.filter((entry) => entry.group === group && !entry.ssh && !used.has(entry.key) && entry.to !== pathname);
  return [['Recent', lately], ['Actions', rest('Actions')], ['Pages', rest('Pages')]]
    .filter(([, list]) => list.length).map(([name, list]) => ({ name, entries: list, more: 0 }));
}

const KEEP = 6;
/** The list of recent entries after choosing one. Only what is needed to show and open it again. */
export function remember(recent, { key, group, title, detail, to, ssh }) {
  if (!to && !ssh) return recent;
  return [{ key, group, title, detail, to, ssh, words: [] }, ...recent.filter((entry) => entry.key !== key)].slice(0, KEEP);
}

/** A text in pieces, with the parts that were typed marked. */
export function markParts(value, query) {
  const lower = value.toLowerCase();
  const ranges = [];
  for (const word of words(query)) {
    // Prefer the start of a word: "db" in "webdb-db" is the last one.
    const starts = [...lower].map((_, at) => at).filter((at) => lower.startsWith(word, at));
    const at = starts.find((i) => i === 0 || /[^\p{L}\p{N}]/u.test(lower[i - 1])) ?? starts[0];
    if (at !== undefined) ranges.push([at, at + word.length]);
  }
  const parts = [];
  let end = 0;
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0])) {
    if (to <= end) continue;
    const start = Math.max(from, end);
    if (start > end) parts.push({ text: value.slice(end, start) });
    parts.push({ text: value.slice(start, to), hit: true });
    end = to;
  }
  if (end < value.length) parts.push({ text: value.slice(end) });
  return parts;
}
