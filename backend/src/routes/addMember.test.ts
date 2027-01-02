// Adding a member in one step, with a password or with a link.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { fakeHttps } from '../testUtils/fakeHttps.ts';
import { auditLog, firewalls, invites, pveHosts, roles, userVlans, users, vlans, vmAssignments } from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let app: express.Express;
let who: { userId: number; username: string; isAdmin: boolean };
let fleet: any[];
let attic: any[] | null; // a second cluster; null while it cannot be reached
const ids: Record<string, number> = {};
const password = 'Strong-member-password-1';
const vm = (vmid: number, name: string, extra = {}) => ({ type: 'qemu', node: 'pve', vmid, name, status: 'running', ...extra });

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '66'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const { encryptSecret } = await import('../utils/secrets.ts');
  const { db } = testDb;
  for (const [id, name] of [[1, 'lab'], [2, 'attic']] as const) {
    await db.insert(pveHosts).values({ id, name, host: `${name}.invalid`, token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true });
  }
  for (const [name, extra] of [['admin', { is_admin: true }], ['maja', {}], ['people', { can_manage_users: true }], ['both', { can_manage_users: true, can_manage_vlans: true }], ['fallen', { is_admin: true }]] as const) {
    const [row] = await db.insert(users).values({ username: name, password: 'x', ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
  }
  const [role] = await db.insert(roles).values({ name: 'Member', max_cores: 8 }).returning({ id: roles.id });
  ids.role = role!.id;
  const [shared] = await db.insert(vlans).values({ name: 'shared', tag: 1001 }).returning({ id: vlans.id });
  ids.shared = shared!.id;
  await db.insert(firewalls).values({ name: 'fw', host: '192.0.2.1', api_key: 'k', vlan_range_start: 1001, vlan_range_end: 1100 } as any);
  app = express();
  app.use(express.json());
  app.use('/admin', (req, _res, next) => { req.session = { ...who, reauthenticatedAt: Date.now() } as any; next(); }, (await import('./admin.ts')).default);
  app.use('/auth', session({ secret: 'add-member-test-secret', resave: false, saveUninitialized: false }), (await import('./auth.ts')).default);
});
after(async () => { await closeDb(); await testDb.drop(); });

let clock = 0;
beforeEach(async (t) => {
  as('admin');
  fleet = [vm(101, 'api-01'), vm(102, 'web-01'), vm(103, 'db-01'), vm(900, 'debian', { template: 1 })];
  attic = [];
  clock += 10_000; // past the five seconds the VM list is kept
  const now = Date.now;
  (t as any).mock.method(Date, 'now', () => now() + clock);
  fakeHttps(t as any, (url) => {
    if (url.hostname === 'attic.invalid' && !attic) throw new Error('connect ETIMEDOUT');
    if (url.pathname.endsWith('/cluster/resources')) return url.hostname === 'attic.invalid' ? attic : fleet;
    return url.pathname.endsWith('/config') ? {} : [];
  });
  await testDb.db.delete(vmAssignments);
  await testDb.db.insert(vmAssignments).values({ user_id: ids.maja!, node: '1~pve', vmid: 103 });
});
const as = (name: string) => { who = { userId: ids[name]!, username: name, isAdmin: name === 'admin' || name === 'fallen' }; };
const add = (body: object) => request(app).post('/admin/users').send({ password, ...body });
const invite = (body: object) => request(app).post('/admin/invites').send({ expiresInDays: 7, ...body });
const account = async (username: string) => (await testDb.db.select().from(users).where(eq(users.username, username)))[0];
const vmsOf = async (userId: number) => (await testDb.db.select().from(vmAssignments).where(eq(vmAssignments.user_id, userId))).map((row) => `${row.node}/${row.vmid}`).sort();
const networksOf = async (userId: number) => (await testDb.db.select({ name: vlans.name }).from(userVlans).innerJoin(vlans, eq(vlans.id, userVlans.vlan_id)).where(eq(userVlans.user_id, userId)).orderBy(vlans.tag)).map((row) => row.name);
const networkNames = async () => (await testDb.db.select({ name: vlans.name }).from(vlans)).map((row) => row.name);

test('an account gets its role, limits, networks, VMs and the 2FA rule in one step', async () => {
  const { status, body } = await add({
    username: 'tobias', roleId: ids.role, maxCores: 4, vlanIds: [ids.shared], newNetwork: { name: 'tobias-lab', tag: 1020 },
    vms: [{ node: '1~pve', vmid: 101 }, { node: 'pve', vmid: 102 }], require2fa: true,
  });
  assert.equal(status, 200, JSON.stringify(body));
  const user = await account('tobias');
  assert.deepEqual([user!.role_id, user!.max_cores, user!.max_memory_gb, user!.require_2fa, user!.is_admin], [ids.role, 4, null, true, false]);
  assert.deepEqual(await networksOf(user!.id), ['shared', 'tobias-lab']);
  assert.deepEqual(await vmsOf(user!.id), ['1~pve/101', '1~pve/102']);
  // What the page needs to say what was given.
  assert.deepEqual([body.preset.role.name, body.preset.vlans.map((network: any) => network.name), body.preset.vms.map((entry: any) => `${entry.node}/${entry.vmid} ${entry.name}`), body.newNetwork.tag], ['Member', ['shared', 'tobias-lab'], ['1~pve/101 api-01', '1~pve/102 web-01'], 1020]);
  const log = await testDb.db.select().from(auditLog).where(eq(auditLog.username, 'admin')).orderBy(auditLog.id);
  assert.deepEqual(log.map((row) => row.action), ['admin_create_user', 'admin_create_vlan', 'admin_assign_vlan', 'admin_assign_vlan', 'admin_assign_vm', 'admin_assign_vm']);
});

test('if one part cannot be done, nothing is, and the answer says which', async () => {
  const before = await networkNames();
  const refused = async (body: object, expected: RegExp, status = 409) => {
    const res = await add({ username: 'nobody', newNetwork: { name: 'left-over' }, ...body });
    assert.match(res.body.error, expected);
    assert.equal(res.status, status);
    assert.equal(await account('nobody'), undefined);
    assert.deepEqual(await networkNames(), before);
  };
  await refused({ vms: [{ node: '1~pve', vmid: 101 }, { node: '1~pve', vmid: 103 }] }, /^db-01 belongs to maja now\. Nothing was created/);
  await refused({ vms: [{ node: '1~pve', vmid: 900 }] }, /^debian is a template/, 400);
  await refused({ vms: [{ node: '1~pve', vmid: 555 }] }, /^VM 555 was not found/);
  await refused({ newNetwork: { name: 'left-over', tag: 1001 } }, /^Tag 1001 belongs to another network/);
  await refused({ newNetwork: { name: 'left-over', tag: 5000 } }, /tag of the network/, 400);
  await refused({ vlanIds: [9999] }, /no longer exists/, 400);
  assert.match((await add({ username: 'maja', newNetwork: { name: 'left-over' } })).body.error, /Username already exists/);
  assert.deepEqual(await networkNames(), before);
});

test('a network without a tag gets the first free one', async () => {
  const { body } = await add({ username: 'freya', newNetwork: { name: 'freya-lab' } });
  assert.equal(body.newNetwork.tag, 1002);
});

test('a user manager gives no more than before: VMs and networks, but no role, permission or limit', async () => {
  as('people');
  for (const extra of [{ roleId: ids.role }, { permissions: { see_all_vms: true } }, { maxCores: 64 }, { isAdmin: true }]) {
    const res = await add({ username: 'delegated', ...extra });
    assert.equal(res.status, 403, JSON.stringify(extra));
  }
  assert.equal((await add({ username: 'delegated', newNetwork: { name: 'mine' } })).status, 403);
  const ok = await add({ username: 'delegated', vlanIds: [ids.shared], vms: [{ node: '1~pve', vmid: 101 }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(await vmsOf((await account('delegated'))!.id), ['1~pve/101']);

  // With the right to manage networks a new one is theirs as well, and its tag is the portal's choice.
  as('both');
  const withNetwork = await add({ username: 'delegated-2', newNetwork: { name: 'joint', tag: 1090 } });
  assert.notEqual(withNetwork.body.newNetwork.tag, 1090);
  assert.deepEqual(await networksOf(ids.both!), ['joint']);
  assert.deepEqual(await networksOf((await account('delegated-2'))!.id), ['joint']);
});

const open = (token: string, username: string) => request(app).post(`/auth/invite/${token}`).send({ username, password });

test('a link carries the same things, and says so before it is used', async () => {
  const { status, body } = await invite({ username: 'linked', roleId: ids.role, newNetwork: { name: 'linked-lab' }, vms: [{ node: '1~pve', vmid: 101 }] });
  assert.equal(status, 200, JSON.stringify(body));
  const { preset } = (await request(app).get(`/auth/invite/${body.token}`)).body;
  assert.deepEqual([preset.username, preset.role.name, preset.vlans[0].name, preset.vms], ['linked', 'Member', 'linked-lab', [{ vmid: 101, name: 'api-01' }]]);
  assert.equal((await open(body.token, 'linked')).status, 200);
  const user = await account('linked');
  assert.deepEqual([user!.role_id, await networksOf(user!.id), await vmsOf(user!.id)], [ids.role, ['linked-lab'], ['1~pve/101']]);
});

test('what is gone by then is left out and listed, and the account is made all the same', async () => {
  const { body } = await invite({ vms: [101, 102].map((vmid) => ({ node: '1~pve', vmid })) });
  const second = await invite({ vlanIds: [(await networkRow('linked-lab')).id], vms: [{ node: '1~pve', vmid: 102 }] });
  // One goes to somebody else, and the network of the second link is deleted.
  await testDb.db.insert(vmAssignments).values({ user_id: ids.maja!, node: '1~pve', vmid: 101 });
  await testDb.db.delete(vlans).where(eq(vlans.name, 'linked-lab'));
  assert.equal((await open(body.token, 'late')).status, 200);
  assert.deepEqual(await vmsOf((await account('late'))!.id), ['1~pve/102']);
  const list = (await request(app).get('/admin/invites')).body;
  assert.deepEqual(list.find((row: any) => row.id === body.id).preset.notGiven, [{ vmid: 101, name: 'api-01' }]);
  assert.equal((await open(second.body.token, 'later')).status, 200);
  assert.deepEqual([await vmsOf((await account('later'))!.id), await networksOf((await account('later'))!.id)], [[], []]);
});
const networkRow = async (name: string) => (await testDb.db.select().from(vlans).where(eq(vlans.name, name)))[0]!;

test('a link never hands over another VM with the same number, but follows one that moved', async () => {
  const { body } = await invite({ vms: [101, 102].map((vmid) => ({ node: '1~pve', vmid })) });
  fleet = [vm(101, 'payroll'), vm(102, 'web-01', { node: 'pve2' })];
  clock += 10_000;
  assert.equal((await open(body.token, 'mover')).status, 200);
  assert.deepEqual(await vmsOf((await account('mover'))!.id), ['1~pve2/102']);
});

test('a link tells clusters apart, also when both have a VM with the same number and name', async () => {
  attic = [vm(101, 'api-01')];
  const { body } = await invite({ vms: [{ node: '2~pve', vmid: 101 }] });
  const gone = await invite({ vms: [{ node: '2~pve', vmid: 101 }] });
  clock += 10_000;
  assert.equal((await open(body.token, 'upstairs')).status, 200);
  assert.deepEqual(await vmsOf((await account('upstairs'))!.id), ['2~pve/101']);
  // Deleted there, it is not replaced by the one of the same name here.
  attic = [];
  clock += 10_000;
  assert.equal((await open(gone.body.token, 'downstairs')).status, 200);
  assert.deepEqual(await vmsOf((await account('downstairs'))!.id), []);
  assert.equal((await add({ username: 'vague', vms: [{ node: 'pve', vmid: 101 }] })).status, 200);

  attic = [vm(102, 'web-01')];
  clock += 10_000;
  assert.equal((await add({ username: 'vaguer', vms: [{ node: 'pve', vmid: 102 }] })).status, 409);
});

test('a link waits while the host of its VM cannot be reached', async () => {
  attic = [vm(201, 'nas')];
  const { body } = await invite({ vms: [{ node: '2~pve', vmid: 201 }] });
  attic = null;
  clock += 10_000;
  const early = await open(body.token, 'patient');
  assert.equal(early.status, 503);
  assert.match(early.body.error, /the link still works/);
  assert.equal(await account('patient'), undefined);
  attic = [vm(201, 'nas')];
  clock += 10_000;
  assert.equal((await open(body.token, 'patient')).status, 200);
  assert.deepEqual(await vmsOf((await account('patient'))!.id), ['2~pve/201']);
});

test('only an administrator puts VMs or networks in a link, and it ends with their rights', async () => {
  as('both');
  for (const extra of [{ vms: [{ node: '1~pve', vmid: 101 }] }, { newNetwork: { name: 'x' } }, { vlanIds: [ids.shared] }]) {
    const res = await invite(extra);
    assert.ok(res.status === 403 || res.status === 400, JSON.stringify(extra));
    assert.match(res.body.error, /^Only admins/);
  }
  assert.equal((await invite({ username: 'bare' })).status, 200);
  as('fallen');
  const { body } = await invite({ vms: [{ node: '1~pve', vmid: 101 }] });
  await testDb.db.update(users).set({ is_admin: false, can_manage_users: true }).where(eq(users.id, ids.fallen!));
  assert.equal((await open(body.token, 'too-late')).status, 410);
  assert.equal(await account('too-late'), undefined);
  assert.equal((await testDb.db.select().from(invites).where(eq(invites.id, body.id)))[0]!.used_at, null);
});

test('a name that is taken or a VM that belongs to somebody is refused when the link is made', async () => {
  assert.match((await invite({ username: 'maja' })).body.error, /already exists/);
  assert.match((await invite({ vms: [{ node: '1~pve', vmid: 103 }] })).body.error, /^db-01 belongs to maja now/);
});
