// People are told when somebody else changes what they have.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { mailConfig, mailOutbox, pveHosts, rolePermissions, roles, userEmails, userNews, users, userVlans, vlans, vmAssignments } from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let tell: () => Promise<void>;
let app: express.Express;
const ids: Record<string, number> = {};
const NODE = '1~pve1';

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  ({ closeDb } = await import('../db/client.ts'));
  ({ tellAccessChanges: tell } = await import('../services/accessNews.ts'));
  const { encryptSecret } = await import('../utils/secrets.ts');
  const { default: admin } = await import('./admin.ts');
  const { db } = testDb;
  for (const [id, name] of [[1, 'pve'], [2, 'attic']] as const) {
    await db.insert(pveHosts).values({ id, name, host: `${name}.invalid`, token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true });
  }
  await db.insert(mailConfig).values({ enabled: true, host: '127.0.0.1', port: 1, from_address: 'portal@example.com' });
  const long = new Date(Date.now() - 24 * 60 * 60_000);
  for (const [name, extra] of [['boss', { is_admin: true }], ['maja', { max_storage_gb: 100 }], ['nils', {}]] as const) {
    const [row] = await db.insert(users).values({ username: name, password: 'x', created_at: long, ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
    await db.insert(userEmails).values({ user_id: row!.id, address: `${name}@example.com`, verified_at: long, topics: name === 'nils' ? { requests: false } : {} });
  }
  ids.vlan = (await db.insert(vlans).values({ name: 'games', tag: 301 }).returning({ id: vlans.id }))[0]!.id;
  ids.role = (await db.insert(roles).values({ name: 'Member', max_cores: 8 }).returning({ id: roles.id }))[0]!.id;
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: ids.boss, username: 'boss', isAdmin: true, reauthenticatedAt: Date.now() } as any; next(); });
  app.use('/admin', admin);
});
after(async () => {
  await (await import('../utils/mail.ts')).stopMailDelivery();
  await closeDb();
  await testDb.drop();
});
beforeEach(async (t) => {
  for (const table of [userNews, mailOutbox, vmAssignments, userVlans]) await testDb.db.delete(table);
  t.mock.method(https, 'request', (url: URL, _options: unknown, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      write() {}, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          outgoing.emit('socket', Object.assign(new EventEmitter(), { encrypted: true, connecting: false, authorized: true }));
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(incoming);
          const data = url.pathname.endsWith('/cluster/resources') ? [{ vmid: 100, node: 'pve1', type: 'qemu', name: url.hostname === 'attic.invalid' ? 'nas' : 'web-01' }] : url.pathname.endsWith('/nodes') ? [{ node: 'pve1' }] : {};
          incoming.emit('data', JSON.stringify({ data }));
          incoming.emit('end');
        });
      },
    });
  });
});

const newsOf = async (name: string) => (await testDb.db.select().from(userNews).where(eq(userNews.user_id, ids[name]!))).map((row) => [row.title, row.body, row.path]);

test('everything saved together is one message, on the overview and by mail', async () => {
  const res = await request(app).patch(`/admin/users/${ids.maja}`).send({ quotas: { maxStorageGb: 200 }, permissions: { can_provision: true }, vms: { add: [{ node: NODE, vmid: 100 }] }, vlans: { add: [ids.vlan] } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  await tell();
  assert.deepEqual(await newsOf('maja'), [['Your access has changed', [
    'You may now: create VMs from images and templates.', 'Your limit is now 200 GB storage.', 'web-01 is your VM now.', 'You can now use the network games.',
  ].join('\n'), '/dashboard']]);
  const mails = await testDb.db.select().from(mailOutbox);
  assert.deepEqual(mails.map((mail) => [mail.user_id, mail.topic, mail.subject]), [[ids.maja, 'requests', '[Homelabrrr] Your access has changed']]);
});

test('two hosts with the same number are two VMs, and a move within one is no news', async () => {
  await testDb.db.insert(vmAssignments).values({ user_id: ids.maja!, node: NODE, vmid: 100 });
  await request(app).post('/admin/assignments').send({ userId: ids.maja, node: '2~pve1', vmid: 100 });
  await testDb.db.update(vmAssignments).set({ node: '1~pve3' }).where(eq(vmAssignments.node, NODE));
  await tell();
  assert.deepEqual((await newsOf('maja')).map(([, body]) => body), ['nas is your VM now.']);
});

test('also when a VM, a network or a role goes from its own page, and not when nothing remains changed', async () => {
  const added = await request(app).post('/admin/assignments').send({ userId: ids.nils, node: NODE, vmid: 100 });
  await tell();
  await request(app).delete(`/admin/assignments/${added.body.id}`);
  await request(app).post(`/admin/users/${ids.nils}/vlans`).send({ vlanId: ids.vlan });
  await request(app).delete(`/admin/users/${ids.nils}/vlans/${ids.vlan}`);
  await request(app).put(`/admin/users/${ids.nils}/role`).send({ roleId: ids.role });
  await tell();
  assert.deepEqual((await newsOf('nils')).map(([, body]) => body), ['web-01 is your VM now.', 'Your role is now "Member".\nYour limit is now 8 cores.\nweb-01 is no longer your VM.']);
  // What a role allows changes for everybody who has it.
  await testDb.db.delete(userNews);
  await request(app).put(`/admin/roles/${ids.role}`).send({ name: 'Friends', permissions: ['see_all_vms'] });
  await tell();
  assert.deepEqual((await newsOf('nils')).map(([, body]) => body), ['You may now: see all VMs.']);
  await testDb.db.delete(rolePermissions);
  // Switched the mail off, so there is none.
  assert.equal((await testDb.db.select().from(mailOutbox)).length, 0);
});

test('nothing about one\'s own changes, a refused change, or an account that has just been made', async () => {
  await request(app).put(`/admin/users/${ids.boss}/quotas`).send({ maxCores: 4 });
  assert.equal((await request(app).post('/admin/assignments').send({ userId: ids.maja, node: NODE, vmid: 'x' })).status, 400);
  const [fresh] = await testDb.db.insert(users).values({ username: 'fresh', password: 'x' }).returning({ id: users.id });
  await request(app).put(`/admin/users/${fresh!.id}/role`).send({ roleId: ids.role });
  await tell();
  assert.equal((await testDb.db.select().from(userNews)).length, 0);
});
