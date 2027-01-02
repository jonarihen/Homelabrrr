import test from 'node:test';
import assert from 'node:assert/strict';
import { findEntries, isSearchKey, markParts, remember, searchEntries, startEntries } from './portalSearch.js';
import { mainLinks } from './navSections.js';

const admin = { id: 1, username: 'root', isAdmin: true };
const member = { id: 7, username: 'maja', permissions: {} };
const vm = (vmid, name, extra = {}) => ({ node: '1~pve', vmid, name, type: 'qemu', status: 'running', addresses: [], owners: [{ name: 'maja', id: 7 }], canOperate: true, hostName: 'lab', ...extra });
const index = {
  vms: [
    vm(103, 'api-01', { addresses: ['192.0.2.5', '10.10.10.23'], owners: [{ name: 'tobias', id: 8 }] }),
    vm(110, 'web-01'), vm(111, 'webdb', { status: 'stopped' }), vm(112, 'old', { owners: [] }), vm(900, 'debian', { owners: [], template: true, status: 'stopped' }),
  ],
  users: [{ id: 8, name: 'tobias', role: 'Member', vmCount: 1 }],
  networks: [{ id: 3, name: 'tobias-lab', tag: 1010, subnets: ['10.10.10.0/24'] }],
  forwards: [{ firewallId: 1, firewall: 'fw', name: 'api-01 - SSH', protocol: 'tcp', externalIp: '203.0.113.1', externalPort: 2201, targetIp: '10.10.10.23', targetPort: 22 }],
  websites: [{ id: 5, domain: 'api.example.com', status: 'live', owner: 'tobias' }],
  hosts: [{ id: 1, name: 'lab', address: '192.0.2.10' }],
};
const all = (user = admin, more = {}) => searchEntries({ index, user, pages: mainLinks(user), ...more });
const find = (query, user, more) => findEntries(all(user, more), query);
const titles = (groups) => groups.map((group) => [group.name, ...group.entries.map((entry) => entry.title)]);
const say = (entry) => entry.detail.map((piece) => piece.text).join(', ');

test('a VM is found by its name, number, address and owner, and says what it is', () => {
  const [first] = find('10.10.10.23');
  assert.equal(first.name, 'VMs');
  assert.deepEqual(first.entries.map((entry) => [entry.title, entry.to, say(entry)]), [['api-01', '/vm/1~pve/103', 'VM 103, running, tobias, 10.10.10.23']]);
  assert.equal(find('103')[0].entries[0].title, 'api-01');
  assert.equal(say(find('api-01')[0].entries[0]), 'VM 103, running, tobias, 192.0.2.5');
  const owned = find('tobias');
  assert.deepEqual(owned.slice(0, 2).map((group) => group.name), ['Members', 'Networks']);
  assert.ok(titles(owned).some(([group, title]) => group === 'VMs' && title === 'api-01'));
  assert.equal(say(find('old')[0].entries[0]), 'VM 112, running, nobody’s');
  assert.equal(say(find('debian')[0].entries[0]), 'VM 900, template');
});

test('the best match comes first, and every word has to match', () => {
  assert.deepEqual(titles(find('web'))[0], ['VMs', 'web-01', 'webdb']);
  assert.deepEqual(titles(find('db'))[0], ['VMs', 'webdb']);
  assert.deepEqual(titles(find('api tobias')).map(([group]) => group), ['VMs', 'Websites']);
  assert.deepEqual(find('api nothing'), []);
});

test('SSH follows the VM, comes first when asked for, and only where one may', () => {
  const groups = titles(find('web-01'));
  assert.deepEqual(groups.slice(0, 2), [['VMs', 'web-01'], ['Actions', 'Open SSH on web-01']]);
  assert.equal(titles(find('ssh web-01'))[0][1], 'Open SSH on web-01');
  assert.equal(titles(find('open ssh on web-01'))[0][1], 'Open SSH on web-01');
  assert.equal(find('ssh')[0].name, 'Pages');
  assert.equal(find('webdb').some((group) => group.name === 'Actions'), false); // it does not run
  const seen = searchEntries({ index: { vms: [vm(101, 'theirs', { canOperate: false })] }, user: member });
  assert.deepEqual(titles(findEntries(seen, 'theirs')), [['VMs', 'theirs']]);
});

test('pages are those of the menu, also by other names', () => {
  assert.deepEqual(titles(find('network rule'))[0], ['Pages', 'Network rules']);
  assert.equal(find('subnet')[0].entries[0].to, '/admin/vlans');
  assert.deepEqual(titles(find('new vm', { ...member, canProvision: true }))[0], ['Actions', 'New VM']);
  const pages = all(member).filter((entry) => entry.group === 'Pages').map((entry) => entry.to);
  assert.ok(pages.includes('/dashboard') && pages.includes('/account/console'));
  assert.ok(!pages.some((to) => to.startsWith('/admin')) && !all(member).some((entry) => entry.to === '/provision'));
});

test('a long group says how many more there are', () => {
  const many = { vms: Array.from({ length: 9 }, (_, i) => vm(200 + i, `node-${i + 1}`)) };
  const [group] = findEntries(searchEntries({ index: many, user: member }), 'node');
  assert.deepEqual([group.entries.length, group.more, group.entries[0].title], [6, 3, 'node-1']);
});

test('an open workspace is never closed by a page of the same name, a minimized one comes back', () => {
  const about = (more) => all(admin, more).filter((entry) => entry.to === '/ssh' || entry.restore).map((entry) => entry.title);
  assert.deepEqual(about({}), ['SSH workspaces']);
  assert.deepEqual(about({ workspace: { name: 'Shop' } }), ['Restore workspace Shop']);
  assert.deepEqual(about({ inWorkspace: true }), []);
  assert.equal(all(admin, { inWorkspace: true }).some((entry) => entry.ssh), false);
});

test('recent entries come first, without the page one is on and without what is gone', () => {
  const entries = all();
  const opened = ['/vm/1~pve/103', '/vm/1~pve/110', '/dashboard'].map((to) => entries.find((entry) => entry.to === to));
  let recent = opened.reduce(remember, []);
  recent = remember(recent, opened[0]);
  assert.deepEqual(recent.map((entry) => entry.title), ['api-01', 'My VMs', 'web-01']);
  recent = remember(recent, { key: 'vm:1~pve/999', group: 'VMs', title: 'gone', detail: [], to: '/vm/1~pve/999' });
  const start = (loaded, list = entries) => startEntries(list, recent, { loaded, pathname: '/dashboard' }).map((group) => [group.name, group.entries[0].title, group.entries.length]);
  assert.deepEqual(start(true)[0], ['Recent', 'api-01', 2]);
  // Before the index has arrived they are shown as they were.
  assert.deepEqual(start(false, searchEntries({ index: null, user: admin, pages: mainLinks(admin) }))[0], ['Recent', 'gone', 3]);
  assert.deepEqual(start(true).map(([name]) => name), ['Recent', 'Actions', 'Pages']);
  let long = [];
  for (let i = 0; i < 9; i += 1) long = remember(long, { ...opened[0], key: `k${i}` });
  assert.equal(long.length, 6);
});

test('the matching part is marked, at the start of a word if there is one', () => {
  const marked = (value, query) => markParts(value, query).map((part) => (part.hit ? `[${part.text}]` : part.text)).join('');
  assert.equal(marked('api-01', 'API'), '[api]-01');
  assert.equal(marked('webdb-db', 'db'), 'webdb-[db]');
  assert.equal(marked('tobias-lab', 'lab tob'), '[tob]ias-[lab]');
  assert.equal(marked('tobias', 'tobi bias'), '[tobi][as]');
  assert.equal(marked('tobias', ''), 'tobias');
});

test('Ctrl+K opens it, on a Mac Cmd+K', () => {
  const press = (mods) => ({ key: 'k', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(isSearchKey(press({ ctrlKey: true }), false), true);
  assert.equal(isSearchKey(press({ metaKey: true }), false), false);
  assert.equal(isSearchKey(press({ metaKey: true }), true), true);
  assert.equal(isSearchKey(press({ ctrlKey: true }), true), false);
  assert.equal(isSearchKey({ ...press({ ctrlKey: true }), key: 'K', shiftKey: true }, false), false);
});
