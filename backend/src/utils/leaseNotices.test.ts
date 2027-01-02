// What owners hear about the lease of their VM: a pretend Proxmox and the mail queue.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import test, { after, before, beforeEach } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { mailConfig, mailOutbox, pveHosts, userEmails, users, vmAssignments, vmLeases } from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let leases: typeof import('./leases.ts');
const ids: Record<string, number> = {};

const NODE = '1~pve1';
let guest: { status: string } | null;
let hostAway = false;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  process.env.PORTAL_BASE_URL = 'https://portal.example.com';
  ({ closeDb } = await import('../db/client.ts'));
  leases = await import('./leases.ts');
  const { encryptSecret } = await import('./secrets.ts');
  const { db } = testDb;
  await db.insert(pveHosts).values({ id: 1, name: 'pve', host: 'pve.invalid', token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true });
  // Port 1 refuses, so mail stays in the queue where the test can read it.
  await db.insert(mailConfig).values({ enabled: true, host: '127.0.0.1', port: 1, from_address: 'portal@example.com' });
  for (const [name, is_admin] of [['maja', false], ['other', false], ['admin', true]] as const) {
    const [row] = await db.insert(users).values({ username: name, password: 'x', is_admin }).returning({ id: users.id });
    ids[name] = row!.id;
    await db.insert(userEmails).values({ user_id: row!.id, address: `${name}@example.com`, verified_at: new Date() });
  }
});
after(async () => {
  await (await import('./mail.ts')).stopMailDelivery();
  await closeDb();
  await testDb.drop();
});

let clock = 0;
beforeEach(async (t) => {
  guest = { status: 'running' };
  hostAway = false;
  const { db } = testDb;
  for (const table of [mailOutbox, vmLeases, vmAssignments]) await db.delete(table);
  await db.insert(vmAssignments).values({ user_id: ids.maja!, node: NODE, vmid: 100 });
  clock += 10_000; // the list of VMs is cached for 5 seconds
  const realNow = Date.now;
  (t as any).mock.method(Date, 'now', () => realNow() + clock);
  (t as any).mock.method(https, 'request', (url: URL, _options: unknown, callback: (res: any) => void) => {
    const req = new EventEmitter() as any;
    Object.assign(req, { setTimeout() {}, write() {}, destroy(err: Error) { req.emit('error', err); } });
    req.end = () => setImmediate(() => {
      if (hostAway) { req.emit('error', new Error('connect ETIMEDOUT')); return; }
      const res = new EventEmitter() as any;
      let data: unknown = null;
      res.statusCode = 200;
      if (url.pathname.endsWith('/cluster/resources')) data = guest ? [{ vmid: 100, node: 'pve1', type: 'qemu', name: 'web-01', ...guest }] : [];
      else if (url.pathname.endsWith('/status/current')) { if (guest) data = guest; else res.statusCode = 404; }
      else if (url.pathname.endsWith('/config')) data = {};
      else data = 'UPID:pve1:x';
      callback(res);
      res.emit('data', JSON.stringify({ data }));
      res.emit('end');
    });
    return req;
  });
});

const lease = (interval: string, extra = {}) => testDb.db.insert(vmLeases)
  .values({ node: NODE, vmid: 100, lease_days: 30, expires_at: sql`now() + ${interval}::interval` as any, ...extra });
const sweep = async () => { clock += 10_000; await leases.runLeaseSweep(); };
const mails = async () => (await testDb.db.select({ to: users.username, subject: mailOutbox.subject, text: mailOutbox.text }).from(mailOutbox)
  .innerJoin(users, eq(users.id, mailOutbox.user_id)).orderBy(mailOutbox.id)).map((row) => ({ ...row, subject: row.subject.replace('[Homelabrrr] ', '') }));
const subjects = async () => (await mails()).map(({ to, subject }) => `${to}: ${subject}`);

test('the owner is warned once when three days are left, and again only for a renewed lease', async () => {
  await lease('4 days');
  await sweep();
  assert.deepEqual(await subjects(), []);

  await testDb.db.update(vmLeases).set({ expires_at: sql`now() + interval '71 hours'` as any });
  await sweep();
  await sweep(); // remembered in the database, so a restart changes nothing
  assert.deepEqual(await subjects(), ['maja: web-01 has a lease that ends in 3 days']);
  const [mail] = await mails();
  assert.match(mail!.text, /The lease ends on .+ UTC\. The VM is then shut down\. Nothing is deleted/);
  assert.match(mail!.text, /https:\/\/portal\.example\.com\/vm\/1~pve1\/100/);

  await leases.renewLease(NODE, 100);
  await sweep();
  assert.equal((await mails()).length, 1);
  await testDb.db.update(vmLeases).set({ expires_at: sql`now() + interval '20 hours'` as any });
  await sweep();
  assert.deepEqual((await subjects()).slice(1), ['maja: web-01 has a lease that ends in 1 day']);
});

test('the owner hears once that the VM was shut down', async () => {
  await lease('-1 hour');
  await sweep();
  await sweep();
  assert.deepEqual(await subjects(), ['maja: web-01 was shut down because its lease ended']);
  assert.match((await mails())[0]!.text, /Nothing was deleted\. Renew the lease/);
});

test('a VM that was off already is not called shut down', async () => {
  guest = { status: 'stopped' };
  await lease('-1 hour');
  await sweep();
  assert.deepEqual(await subjects(), ['maja: web-01 cannot be started because its lease ended']);
});

test('nothing is said about exempt leases, VMs that are gone, or while the host is away', async () => {
  await lease('1 day', { exempt: true });
  await sweep();
  assert.deepEqual(await subjects(), []);

  await testDb.db.update(vmLeases).set({ exempt: false });
  hostAway = true;
  await sweep();
  assert.deepEqual(await subjects(), []);
  hostAway = false; // told as soon as it is back
  await sweep();
  assert.deepEqual(await subjects(), ['maja: web-01 has a lease that ends in 1 day']);

  guest = null;
  await testDb.db.update(vmLeases).set({ expires_at: sql`now() - interval '1 hour'` as any });
  await sweep();
  assert.equal((await mails()).length, 1);
  assert.equal((await testDb.db.select().from(vmLeases))[0]!.expired, true);
});

test('without an owner the administrators hear about it, and a switched-off topic is respected', async () => {
  await testDb.db.delete(vmAssignments);
  await lease('1 day');
  await sweep();
  assert.deepEqual(await subjects(), ['admin: web-01 has a lease that ends in 1 day']);

  await testDb.db.insert(vmAssignments).values({ user_id: ids.other!, node: NODE, vmid: 100 });
  await testDb.db.update(userEmails).set({ topics: { critical: false } }).where(eq(userEmails.user_id, ids.other!));
  await leases.renewLease(NODE, 100);
  await testDb.db.update(vmLeases).set({ expires_at: sql`now() + interval '1 day'` as any });
  await sweep();
  assert.equal((await mails()).length, 1);
});
