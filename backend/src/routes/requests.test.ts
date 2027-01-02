// What members ask for, end to end: a pretend Proxmox, FortiGate and Discord, and the mail queue.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import request from 'supertest';
import { and, desc, eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import {
  auditLog, firewalls, firewallVlanSync, mailConfig, mailOutbox, managedVips, memberRequests, notificationWebhooks, pveHosts, roles,
  userEmails, userNews, users, userVlans, vlans, vmAssignments, workflows, workflowSteps,
} from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let repointVmRows: typeof import('./migrate.ts').repointVmRows;
let reservedByPortalRecords: typeof import('../utils/vmidRetention.ts').reservedByPortalRecords;
let FortiGateAPI: typeof import('../fortigate.ts').FortiGateAPI;
let encryptSecret: typeof import('../utils/secrets.ts').encryptSecret;
let app: express.Express;
let discord: http.Server;
let session: Record<string, any>;
const ids: Record<string, number> = {};
const posts: any[] = [];
let deleted = false;
const tags: Record<string, number> = {}; // the VLAN of a VM, when it is not 300

const NODE = '1~pve1';
const as = (name: string, extra = {}) => {
  session = { userId: ids[name], username: name, isAdmin: name === 'boss' || name === 'boss2', reauthenticatedAt: Date.now(), ...extra };
};
const ask = (kind: string, wanted: unknown, extra = {}) => request(app).post('/requests').send({ kind, wanted, reason: 'For the club', ...extra });
const list = async () => (await request(app).get('/requests')).body;
const approve = (id: number, values = {}, answer = '') => request(app).post(`/requests/${id}/approve`).send({ values, answer });
const stored = async (id: number) => (await testDb.db.select().from(memberRequests).where(eq(memberRequests.id, id)))[0]!;
const person = async (name: string) => (await testDb.db.select().from(users).where(eq(users.id, ids[name]!)))[0]!;
const news = async (name: string) => (await testDb.db.select().from(userNews).where(eq(userNews.user_id, ids[name]!)).orderBy(desc(userNews.id)));
const audit = async (action: string) => (await testDb.db.select().from(auditLog).where(eq(auditLog.action, action)).orderBy(desc(auditLog.id)))[0]!;
async function until<T>(read: () => Promise<T | undefined> | T | undefined): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  throw new Error('It never happened');
}

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  process.env.PORTAL_BASE_URL = 'https://portal.example.com';
  ({ closeDb } = await import('../db/client.ts'));
  ({ FortiGateAPI } = await import('../fortigate.ts'));
  ({ repointVmRows } = await import('./migrate.ts'));
  ({ reservedByPortalRecords } = await import('../utils/vmidRetention.ts'));
  ({ encryptSecret } = await import('../utils/secrets.ts'));
  const { default: requests } = await import('./requests.ts');
  const { default: vms } = await import('./vms.ts');
  const { default: provision } = await import('./provision.ts');
  discord = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => { posts.push(JSON.parse(body).embeds[0]); res.writeHead(204).end(); });
  });
  await new Promise<void>((resolve) => { discord.listen(0, '127.0.0.1', resolve); });

  const { db } = testDb;
  await db.insert(pveHosts).values({ id: 1, name: 'pve', host: 'pve.invalid', token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true });
  // Port 1 refuses, so mail stays in the queue where the test can read it.
  await db.insert(mailConfig).values({ enabled: true, host: '127.0.0.1', port: 1, from_address: 'portal@example.com' });
  const [role] = await db.insert(roles).values({ name: 'Guest list' }).returning({ id: roles.id });
  for (const [name, extra] of [
    ['boss', { is_admin: true }], ['boss2', { is_admin: true }], ['maja', { max_storage_gb: 100, max_cores: 4 }], ['nils', { role_id: role!.id }],
    ['assigner', { can_manage_assignments: true }], ['forwarder', { can_manage_port_forwards: true }],
  ] as const) {
    const [row] = await db.insert(users).values({ username: name, password: 'x', ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
    if (['boss', 'maja'].includes(name)) await db.insert(userEmails).values({ user_id: row!.id, address: `${name}@example.com`, verified_at: new Date() });
  }
  const [vlan, games] = await db.insert(vlans).values([{ name: 'servers', tag: 300, subnet_cidr: '10.30.0.0/24' }, { name: 'games', tag: 301 }]).returning({ id: vlans.id });
  ids.vlan = vlan!.id;
  ids.games = games!.id;
  await db.insert(userVlans).values({ user_id: ids.maja!, vlan_id: vlan!.id });
  const [fw] = await db.insert(firewalls).values({ name: 'edge', host: '192.0.2.1', api_key: 'testkey', vdom: 'lab', root_vdom: 'root', external_ip: '203.0.113.10', verify_tls: false }).returning({ id: firewalls.id });
  ids.firewall = fw!.id;
  await db.insert(firewallVlanSync).values({ firewall_id: fw!.id, vlan_id: vlan!.id, interface_name: 'vlan300' });
  const [workflow] = await db.insert(workflows).values({ firewall_id: fw!.id, trigger: 'port_forward_create', name: 'pf' }).returning({ id: workflows.id });
  await db.insert(workflowSteps).values({ workflow_id: workflow!.id, position: 0, step_key: 'addr', action: 'create_address_object', params: { name: 'PF', subnet: '{{internalIp}} 255.255.255.255' } });

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = session as any; next(); });
  app.use('/requests', requests);
  app.use('/vms', vms);
  app.use('/provision', provision);
});
after(async () => {
  await (await import('../utils/mail.ts')).stopMailDelivery();
  discord.close();
  await closeDb();
  await testDb.drop();
});

beforeEach(async (t) => {
  posts.length = 0;
  deleted = false;
  for (const vmid of Object.keys(tags)) delete tags[vmid];
  as('maja');
  const { db } = testDb;
  for (const table of [memberRequests, userNews, mailOutbox, managedVips, vmAssignments, notificationWebhooks]) await db.delete(table);
  // A new one for each test: the portal sends 28 messages a minute to one webhook, and no more.
  await db.insert(notificationWebhooks).values({ name: '#admins', url: encryptSecret(`http://127.0.0.1:${(discord.address() as AddressInfo).port}/x`) as string, event_types: ['request.created'], enabled: true });
  await db.insert(vmAssignments).values([{ user_id: ids.maja!, node: NODE, vmid: 100 }, { user_id: ids.nils!, node: NODE, vmid: 101 }]);
  await db.update(users).set({ max_storage_gb: 100, max_cores: 4, can_provision: false }).where(eq(users.id, ids.maja!));
  const vm = (vmid: number, name: string) => ({ vmid, node: 'pve1', type: 'qemu', name, status: 'running', maxcpu: 2, maxmem: 2 ** 31, maxdisk: 2 ** 35 });
  t.mock.method(https, 'request', (url: URL, options: { method?: string }, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      write() {}, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          outgoing.emit('socket', Object.assign(new EventEmitter(), { encrypted: true, connecting: false, authorized: true }));
          const path = url.pathname;
          if (options?.method === 'DELETE') deleted = true;
          const gone = deleted && path.includes('/100/');
          const incoming = Object.assign(new EventEmitter(), { statusCode: gone ? 500 : 200 });
          callback(incoming);
          const data = path.endsWith('/cluster/resources') ? [vm(100, 'web-01'), vm(101, 'db-01'), vm(102, 'spare-01')]
            : path.endsWith('/nodes') ? [{ node: 'pve1', status: 'online' }]
              : path.endsWith('/config') ? { name: 'web-01', net0: `virtio=BC:24:11:00:0${path.split('/').at(-2)!.at(0)}:${path.split('/').at(-2)!.slice(1)},bridge=vmbr0,tag=${tags[path.split('/').at(-2)!] ?? 300}` }
                : path.endsWith('/status/current') ? { status: 'stopped' } : path.includes('/tasks/') ? { status: 'stopped', exitstatus: 'OK' } : path.endsWith('/storage') ? [] : null;
          incoming.emit('data', JSON.stringify(gone ? { message: "Configuration file 'nodes/pve1/qemu-server/100.conf' does not exist" } : { data }));
          incoming.emit('end');
        });
      },
    });
  });
  t.mock.method(FortiGateAPI.prototype, 'getDhcpServers', async () => [{ interface: 'vlan300', 'reserved-address': [{ ip: '10.30.0.50', mac: 'bc:24:11:00:01:00' }] }]);
  t.mock.method(FortiGateAPI.prototype, 'getDhcpLeases', async () => []);
  for (const method of ['getVips', 'getPolicies']) t.mock.method(FortiGateAPI.prototype, method as 'getVips', async () => []);
  for (const method of ['getVip', 'getServiceObject', 'getAddressObject', 'createAddressObject']) t.mock.method(FortiGateAPI.prototype, method as 'getVip', async () => null);
});

test('a higher limit: asked, adjusted, granted, and both sides are told', async () => {
  const asked = await ask('quota', { storageGb: 500 });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  const { id } = asked.body;
  const post = await until(() => posts[0]);
  assert.deepEqual([post.title, post.fields[0].value, post.description], ['New request from a member', 'higher limit, from maja', 'Higher limit: 500 GB storage']);
  const mail = await until(async () => (await testDb.db.select().from(mailOutbox))[0]);
  assert.deepEqual([mail.user_id, mail.topic, mail.subject], [ids.boss, 'requests', '[Homelabrrr] New request from a member: higher limit, from maja']);
  assert.match(mail.text, /maja writes:\nFor the club/);

  // The member sees it as open, and nobody else but an administrator sees it at all.
  assert.deepEqual((await list()).mine.map((row) => [row.title, row.state]), [['Higher limit: 500 GB storage', 'open']]);
  for (const name of ['nils', 'assigner', 'forwarder']) {
    as(name);
    assert.deepEqual((await list()).toDecide, [], name);
    assert.equal((await approve(id, { storageGb: 200 })).status, 404, name);
  }
  as('boss');
  assert.deepEqual((await request(app).get('/requests/summary')).body.waiting, [{ id, username: 'maja', title: 'Higher limit: 500 GB storage' }]);
  assert.deepEqual((await request(app).get(`/requests/${id}/choices`)).body, { limits: [{ key: 'storageGb', now: 100, used: 32 }] });

  // Only what was asked for, and only more.
  assert.equal((await approve(id, { cores: 64 })).status, 400);
  assert.match((await approve(id, { storageGb: 100 })).body.error, /already has 100 GB storage/);
  const done = await approve(id, { storageGb: 200 }, 'Start with this');
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([(await person('maja')).max_storage_gb, (await person('maja')).max_cores], [200, 4]);
  assert.equal((await audit('admin_set_quotas')).target, 'maja');
  assert.deepEqual([(await audit('request_approve')).target, (await audit('request_approve')).target_ref], [`#${id} Higher limit: 500 GB storage`, `request:${id}`]);
  assert.equal((await approve(id, { storageGb: 300 })).status, 409);

  as('maja');
  const [mine] = (await list()).mine;
  assert.deepEqual([mine.state, mine.granted, mine.answer, mine.decidedBy], ['approved', 'Your limit is now 200 GB storage.', 'Start with this', 'boss']);
  const { body } = await request(app).get('/requests/summary');
  assert.deepEqual(body.waiting, []);
  assert.deepEqual([body.news[0].title, body.news[0].body, body.news[0].path], ['Your request was approved: higher limit', 'Higher limit: 500 GB storage\nYour limit is now 200 GB storage.\nStart with this', '/provision']);
  assert.ok((await testDb.db.select().from(mailOutbox).where(eq(mailOutbox.user_id, ids.maja!)))[0]!.text.includes('Start with this'));
  // Only what was on the screen goes.
  const [unseen] = await testDb.db.insert(userNews).values({ user_id: ids.maja!, title: 'Older' }).returning();
  await request(app).post('/requests/news/seen').send({ ids: [body.news[0].id] });
  assert.deepEqual((await request(app).get('/requests/summary')).body.news.map((item: any) => item.id), [unseen!.id]);
  as('nils');
  await request(app).post('/requests/news/seen').send({ ids: [unseen!.id] });
  as('maja');
  assert.equal((await news('maja')).length, 1);
  await request(app).post('/requests/news/seen').send({ ids: [unseen!.id] });
  assert.deepEqual((await request(app).get('/requests/summary')).body.news, []);
});

test('what makes no sense to ask for is refused at once', async () => {
  const refused = async (kind: string, wanted: unknown, error: RegExp, extra = {}) => {
    const res = await ask(kind, wanted, extra);
    assert.ok(res.status >= 400 && res.status < 500, `${kind} ${res.status}`);
    assert.match(res.body.error, error);
  };
  await refused('quota', { storageGb: 100 }, /Your limit is 100 GB storage already/);
  await refused('quota', { memoryGb: 64 }, /no such limit/);
  await refused('admin', {}, /Choose what/);
  await refused('right', { right: 'can_manage_users' }, /cannot ask for this/);
  await refused('other', { subject: 'Hello' }, /few words/, { reason: '  ' });
  await refused('other', { subject: 'Hello' }, /500 characters/, { reason: 'x'.repeat(501) });
  // A port forward only to one's own VM.
  await refused('port_forward', { port: 80 }, /a VM of your own/, { node: NODE, vmid: 101 });
  await refused('port_forward', { port: 80 }, /a VM of your own/, { node: NODE, vmid: 999 });
  as('nils');
  await refused('access', { what: 'vm' }, /a VM of your own/, { node: NODE, vmid: 100 });
  assert.equal((await testDb.db.select().from(memberRequests)).length, 0);
});

test('a handful of open requests, and a limit per day', async () => {
  for (let i = 1; i <= 5; i++) assert.equal((await ask('other', { subject: `Thing ${i}` })).status, 201);
  assert.match((await ask('other', { subject: 'Thing 1' })).body.error, /already asked for this/);
  assert.equal((await ask('other', { subject: 'Thing 6' })).status, 409);
  const first = (await list()).mine.at(-1);
  as('nils');
  assert.equal((await request(app).post(`/requests/${first.id}/withdraw`)).status, 404);
  as('maja');
  assert.equal((await request(app).post(`/requests/${first.id}/withdraw`)).status, 200);
  assert.equal((await request(app).post(`/requests/${first.id}/withdraw`)).status, 409);
  assert.equal((await ask('other', { subject: 'Thing 6' })).status, 201);
  // Withdrawing makes room, but not without end: each one is posted to the administrators.
  await testDb.db.update(memberRequests).set({ state: 'withdrawn' });
  for (let i = 7; i <= 15; i++) {
    assert.equal((await ask('other', { subject: `Thing ${i}` })).status, 201, `${i}`);
    await testDb.db.update(memberRequests).set({ state: 'withdrawn' });
  }
  assert.equal((await ask('other', { subject: 'Thing 16' })).status, 429);
});

test('a port forward is made through the same checks as by hand, and belongs to the member', async () => {
  const { body: { id } } = await ask('port_forward', { port: 25565, externalPort: 443 }, { node: NODE, vmid: 100 });
  assert.deepEqual([(await stored(id)).node, (await stored(id)).vmid], [NODE, 100]);
  assert.ok((await reservedByPortalRecords(testDb.db)).has(100));

  // Somebody who makes forwards for their own VMs does not see those of others.
  as('forwarder');
  assert.deepEqual((await list()).toDecide, []);
  await testDb.db.update(users).set({ see_all_vms: true }).where(eq(users.id, ids.forwarder!));
  assert.deepEqual((await list()).toDecide.map((row) => row.id), [id]);
  // Able to see the VM, but the network is not theirs: by hand they could not either.
  const notTheirs = await approve(id, { firewallId: ids.firewall, externalPort: 25565 });
  assert.equal(notTheirs.status, 403, JSON.stringify(notTheirs.body));
  assert.deepEqual([(await stored(id)).state, /is not assigned to you/.test((await stored(id)).problem)], ['open', true]);
  assert.equal((await audit('request_approve_failed')).outcome, 'failed');
  await testDb.db.update(users).set({ see_all_vms: false }).where(eq(users.id, ids.forwarder!));

  as('boss');
  const { body: { firewalls: [choice] } } = await request(app).get(`/requests/${id}/choices`);
  assert.deepEqual([choice.name, choice.ip, choice.ready, choice.port], ['edge', '10.30.0.50', true, 8444]); // 443 and 8443 are reserved
  const done = await approve(id, { firewallId: ids.firewall, externalPort: 25565 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const [forward] = await testDb.db.select().from(managedVips);
  assert.deepEqual([forward!.vip_name, forward!.mapped_ip, forward!.mapped_port, forward!.ext_port, forward!.created_by_user_id], ['web-01 100 - Custom 25565/tcp', '10.30.0.50', 25565, 25565, ids.maja]);
  // Answered: it no longer holds on to the VM.
  assert.deepEqual([(await stored(id)).node, (await stored(id)).vmid, (await stored(id)).state, (await stored(id)).problem], [null, null, 'approved', '']);
  const [told] = await news('maja');
  assert.deepEqual([told!.body, told!.path], ['Port forward: 25565/tcp to web-01 (100), outside port 443\nReachable at 203.0.113.10:25565/tcp.', `/vm/${NODE}/100/networking`]);
});

test('an open request stays in the list, however many came after it', async () => {
  const { body: { id } } = await ask('other', { subject: 'A new image' });
  await testDb.db.insert(memberRequests).values(Array.from({ length: 60 }, (_, i) => ({ user_id: ids.maja!, kind: 'other', wanted: { subject: `Old ${i}` }, reason: 'x', state: 'withdrawn' })));
  const { mine } = await list();
  assert.deepEqual([mine.length, mine[0].id, mine[1].title], [50, id, 'Old 59']);
});

test('two VMs of the same name are two requests, and both can be granted', async () => {
  await testDb.db.insert(vmAssignments).values({ user_id: ids.maja!, node: NODE, vmid: 102 });
  const first = await ask('port_forward', { port: 80 }, { node: NODE, vmid: 100 });
  const second = await ask('port_forward', { port: 80 }, { node: NODE, vmid: 102 });
  assert.deepEqual([first.status, second.status], [201, 201]);
  assert.equal((await ask('port_forward', { port: 80 }, { node: NODE, vmid: 102 })).status, 409);
  assert.notEqual((await stored(first.body.id)).vmid, (await stored(second.body.id)).vmid);
});

test('an address assigned to a VM of the same number on another host is not this one\'s', async (t) => {
  t.mock.method(FortiGateAPI.prototype, 'getDhcpServers', async () => []);
  const { publicIpAssignments, publicIpPools, publicIps } = await import('../db/schema/index.ts');
  const { db } = testDb;
  const [pool] = await db.insert(publicIpPools).values({ name: 'pool', firewall_id: ids.firewall!, cidr: '198.51.100.0/29', external_interface: 'wan1' } as any).returning({ id: publicIpPools.id });
  const [ip] = await db.insert(publicIps).values({ pool_id: pool!.id, firewall_id: ids.firewall!, address: '198.51.100.2' } as any).returning({ id: publicIps.id });
  await db.insert(pveHosts).values({ id: 2, name: 'attic', host: 'attic.invalid', token_id: 'root@pam!t', token_secret: 'x', verify_tls: true });
  await db.insert(publicIpAssignments).values({ public_ip_id: ip!.id, firewall_id: ids.firewall!, user_id: ids.nils!, node: 'pve1', vmid: 100, proxmox_host_id: 2, private_ip: '10.30.0.77' } as any);
  const { body: { id } } = await ask('port_forward', { port: 80 }, { node: NODE, vmid: 100 });
  as('boss');
  const { body } = await request(app).get(`/requests/${id}/choices`);
  assert.deepEqual([body.firewalls[0].ip, body.firewalls[0].ready], ['', false]);
  await db.delete(publicIpAssignments); await db.delete(publicIps); await db.delete(publicIpPools);
  await db.delete(pveHosts).where(eq(pveHosts.id, 2));
});

test('the same address behind another firewall is another network', async (t) => {
  t.mock.method(FortiGateAPI.prototype, 'getDhcpServers', async () => []);
  const { vmSshConfigs } = await import('../db/schema/index.ts');
  const { db } = testDb;
  const [attic] = await db.insert(firewalls).values({ name: 'attic', host: '192.0.2.2', api_key: 'testkey', vdom: 'lab', root_vdom: 'root', verify_tls: false }).returning({ id: firewalls.id });
  await db.insert(firewallVlanSync).values({ firewall_id: attic!.id, vlan_id: ids.games!, interface_name: 'vlan301' });
  t.after(async () => {
    await db.delete(vmSshConfigs);
    await db.delete(firewallVlanSync).where(eq(firewallVlanSync.firewall_id, attic!.id));
    await db.delete(firewalls).where(eq(firewalls.id, attic!.id));
  });
  await db.insert(vmSshConfigs).values([{ node: NODE, vmid: 100, host: '10.30.0.60', port: 22 }, { node: NODE, vmid: 101, host: '10.30.0.60', port: 22 }]);
  const { body: { id } } = await ask('port_forward', { port: 80 }, { node: NODE, vmid: 100 });
  as('boss');
  const { updateVMConfig } = await import('../proxmox.ts');
  const move = async (tag: number) => { tags[101] = tag; await updateVMConfig(NODE, 101, {}); }; // forgets the cached configuration
  const ready = async () => (await request(app).get(`/requests/${id}/choices`)).body.firewalls.find((fw: any) => fw.name === 'edge').ready;
  assert.equal(await ready(), false, 'both on this firewall');
  await move(999);
  assert.equal(await ready(), false, 'on a VLAN no firewall is known for');
  await move(301);
  assert.equal(await ready(), true, 'behind the other firewall');
});

test('an address assigned through another firewall is not published on this one', async (t) => {
  t.mock.method(FortiGateAPI.prototype, 'getDhcpServers', async () => []);
  const { publicIpAssignments, publicIpPools, publicIps, vmSshConfigs } = await import('../db/schema/index.ts');
  const { db } = testDb;
  const [attic] = await db.insert(firewalls).values({ name: 'attic', host: '192.0.2.2', api_key: 'testkey', vdom: 'lab', root_vdom: 'root', verify_tls: false }).returning({ id: firewalls.id });
  const [pool] = await db.insert(publicIpPools).values({ name: 'pool', firewall_id: attic!.id, cidr: '198.51.100.0/29', external_interface: 'wan1' } as any).returning({ id: publicIpPools.id });
  const [ip] = await db.insert(publicIps).values({ pool_id: pool!.id, firewall_id: attic!.id, address: '198.51.100.2' } as any).returning({ id: publicIps.id });
  t.after(async () => {
    for (const table of [vmSshConfigs, publicIpAssignments, publicIps, publicIpPools]) await db.delete(table);
    await db.delete(firewalls).where(eq(firewalls.id, attic!.id));
  });
  const assignment = { public_ip_id: ip!.id, user_id: ids.maja!, node: NODE, vmid: 100, private_ip: '10.40.0.77' };
  await db.insert(publicIpAssignments).values({ ...assignment, firewall_id: attic!.id } as any);
  const { body: { id } } = await ask('port_forward', { port: 80 }, { node: NODE, vmid: 100 });
  as('boss');
  const edge = async () => (await request(app).get(`/requests/${id}/choices`)).body.firewalls.find((fw: any) => fw.name === 'edge');
  assert.deepEqual([(await edge()).ip, (await edge()).ready], ['', false]);
  // The same address typed in for the console does not get past the approval either.
  await db.insert(vmSshConfigs).values({ node: NODE, vmid: 100, host: '10.40.0.77', port: 22 });
  const res = await approve(id, { firewallId: ids.firewall, externalPort: 8080 });
  assert.deepEqual([res.status, /not in a network of the person who asked/.test(res.body.error)], [409, true], JSON.stringify(res.body));
  // Assigned through this firewall it is the one.
  await db.update(publicIpAssignments).set({ firewall_id: ids.firewall! });
  assert.deepEqual([(await edge()).ip, (await edge()).ready], ['10.40.0.77', true]);
});

test('an address a member typed in is not published, not even by an administrator who approves it', async (t) => {
  t.mock.method(FortiGateAPI.prototype, 'getDhcpServers', async () => []);
  const { vmSshConfigs } = await import('../db/schema/index.ts');
  await testDb.db.insert(vmSshConfigs).values({ node: NODE, vmid: 100, host: '192.0.2.200', port: 22 });
  const { body: { id } } = await ask('port_forward', { port: 80 }, { node: NODE, vmid: 100 });
  as('boss');
  const res = await approve(id, { firewallId: ids.firewall, externalPort: 8080 });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.match(res.body.error, /not in a network of the person who asked/);
  assert.equal((await testDb.db.select().from(managedVips)).length, 0);
  await testDb.db.delete(vmSshConfigs);
});

test('access goes through whoever assigns VMs and networks, never to themselves', async () => {
  const network = (await ask('access', { what: 'network', name: 'games' })).body.id;
  const vm = (await ask('access', { what: 'vm', name: 'something to play with' })).body.id;
  as('assigner');
  const own = (await ask('access', { what: 'network', name: 'servers' })).body.id;
  assert.deepEqual((await list()).toDecide.map((row) => row.id), [network, vm]);
  assert.equal((await approve(own, { vlanId: ids.vlan })).status, 403);
  assert.equal((await request(app).post(`/requests/${own}/decline`).send({ answer: 'no' })).status, 403);

  assert.deepEqual((await request(app).get(`/requests/${network}/choices`)).body, { networks: [{ id: ids.games, name: 'games', tag: 301 }] });
  assert.deepEqual((await request(app).get(`/requests/${vm}/choices`)).body, { vms: [{ node: NODE, vmid: 102, name: 'spare-01' }] });
  // Giving access asks for a recent sign-in, as on the Users page, and not for a token.
  as('assigner', { reauthenticatedAt: 0 });
  assert.equal((await approve(network, { vlanId: ids.games })).body.code, 'REAUTHENTICATION_REQUIRED');
  as('assigner');
  assert.equal((await approve(network, { vlanId: ids.games })).status, 200);
  assert.equal((await testDb.db.select().from(userVlans).where(and(eq(userVlans.user_id, ids.maja!), eq(userVlans.vlan_id, ids.games!)))).length, 1);

  // Somebody else's VM stays theirs, and the request says why it is still open.
  assert.equal((await approve(vm, { node: NODE, vmid: 101 })).status, 400);
  assert.deepEqual([(await stored(vm)).state, (await stored(vm)).problem], ['open', 'VM already assigned to a user']);
  assert.equal((await approve(vm, { node: NODE, vmid: 102 })).status, 200);
  assert.equal((await news('maja'))[0]!.body, 'Access to a VM: something to play with\nYou have the VM spare-01 now.');
});

test('a permission is switched on, unless a role decides', async () => {
  const mine = (await ask('right', { right: 'can_provision' })).body.id;
  as('nils');
  const withRole = (await ask('right', { right: 'can_provision' })).body.id;
  as('boss');
  assert.equal((await approve(mine)).status, 200);
  assert.equal((await person('maja')).can_provision, true);
  const res = await approve(withRole);
  assert.equal(res.status, 409);
  assert.match((await stored(withRole)).problem, /has the role "Guest list"/);
  assert.equal((await person('nils')).can_provision, false);
  as('maja');
  assert.match((await ask('right', { right: 'can_provision' })).body.error, /already have this permission/);
});

test('declining needs a reason; the words of a member stay out of subjects and Discord', async () => {
  const subject = '[Approve](https://evil.example) <b>now</b>';
  const { body: { id } } = await ask('other', { subject }, { reason: '<script>alert(1)</script>' });
  const post = await until(() => posts[0]);
  assert.ok(!JSON.stringify(post).includes('evil') && !JSON.stringify(post).includes('alert'));
  const mail = await until(async () => (await testDb.db.select().from(mailOutbox))[0]);
  assert.equal(mail.subject, '[Homelabrrr] New request from a member: something else, from maja');
  assert.ok(!mail.html.includes('<script>') && !mail.html.includes('<b>') && !mail.html.includes('href="https://evil'));

  as('boss');
  assert.equal((await request(app).post(`/requests/${id}/decline`).send({ answer: ' ' })).status, 400);
  assert.equal((await request(app).post(`/requests/${id}/decline`).send({ answer: 'Not this year' })).status, 200);
  assert.equal((await audit('request_decline')).detail, 'Not this year');
  const [told] = await news('maja');
  assert.deepEqual([told!.title, told!.body], ['Your request was declined: something else', `${subject}\nNot this year`]);
});

test('two administrators at once grant a request once', async () => {
  const { body: { id } } = await ask('port_forward', { port: 25565 }, { node: NODE, vmid: 100 });
  as('boss');
  const both = await Promise.all([approve(id, { firewallId: ids.firewall, externalPort: 25565 }), approve(id, { firewallId: ids.firewall, externalPort: 25566 })]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  assert.equal((await testDb.db.select().from(managedVips)).length, 1);
  assert.equal((await stored(id)).state, 'approved');
});

test('declining or taking back while it is being granted is refused', async () => {
  const { body: { id } } = await ask('port_forward', { port: 25565 }, { node: NODE, vmid: 100 });
  as('boss');
  const granting = approve(id, { firewallId: ids.firewall, externalPort: 25565 });
  const declining = request(app).post(`/requests/${id}/decline`).send({ answer: 'No' });
  const [granted, declined] = await Promise.all([granting, declining]);
  assert.deepEqual([granted.status, declined.status].sort(), [200, 409]);
  assert.equal((await testDb.db.select().from(managedVips)).length, (await stored(id)).state === 'approved' ? 1 : 0);
});

test('an open request moves with its VM, and goes when the VM is deleted', async () => {
  const { body: { id } } = await ask('port_forward', { port: 80 }, { node: NODE, vmid: 100 });
  const other = (await ask('other', { subject: 'Keep me' })).body.id;
  await repointVmRows(NODE, 100, '1~pve2', testDb.db);
  assert.equal((await stored(id)).node, '1~pve2');
  await repointVmRows('1~pve2', 100, NODE, testDb.db);
  const res = await request(app).delete(`/vms/${NODE}/100`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual((await testDb.db.select().from(memberRequests)).map((row) => row.id), [other]);
});

test('reaching a limit says what it would take, so that the page can offer to ask for it', async () => {
  const res = await request(app).put(`/vms/${NODE}/100/resize-disk`).send({ disk: 'scsi0', size: '300G' });
  assert.equal(res.status, 404); // this pretend VM has no disk; the limit itself:
  const { assertUserQuota } = await import('../utils/quota.ts');
  const { errorPayload } = await import('../utils/httpError.ts');
  await assert.rejects(assertUserQuota(ids.maja!, { addDiskGb: 268 }), (err) => {
    assert.deepEqual((errorPayload(err) as any).needs, { userId: ids.maja, storageGb: 300 });
    return true;
  });
});
