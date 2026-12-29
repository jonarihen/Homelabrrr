// Scheduled reboots and start-with-host, against a pretend Proxmox.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from './testUtils/pgTestDb.ts';
import { pveHosts, users, vmAssignments, vmLeases, vmMigrations, vmReboots } from './db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let runRebootTick: () => Promise<void>;
let rebootsSettled: () => Promise<void>;
let runLeaseSweep: () => Promise<any>;
let app: express.Express;
let session: { userId: number; isAdmin: boolean };
let ids: Record<string, number>;

const NODE = '1~pve1';
let guest: { type: 'qemu' | 'lxc'; status: string; onboot?: number };
let taskResult = 'OK';
let lostTask = false;
let configFails = false;
let onConfigRead: (() => Promise<void>) | null = null;
let posts: { path: string; body: string }[] = [];

function answer(method: string, url: URL, body: string): unknown {
  const path = url.pathname.replace('/api2/json', '');
  if (path === '/cluster/resources') return [{ vmid: 100, node: 'pve1', type: guest.type, status: guest.status }];
  if (path === '/nodes') return [{ node: 'pve1' }];
  if (path.includes('/tasks/')) {
    if (lostTask) throw new Error('unreachable');
    return { status: 'stopped', exitstatus: taskResult };
  }
  if (!path.startsWith(`/nodes/pve1/${guest.type}/100/`)) throw new Error('no such guest');
  if (method !== 'GET') posts.push({ path: path.split('/100/')[1]!, body });
  if (path.endsWith('/config')) {
    if (configFails) throw new Error('unreachable');
    if (method === 'PUT') { guest.onboot = Number(new URLSearchParams(body).get('onboot') ?? JSON.parse(body).onboot); return null; }
    return guest.onboot === undefined ? {} : { onboot: guest.onboot };
  }
  if (path.endsWith('/status/current')) return { status: guest.status };
  return 'UPID:pve1:reboot';
}

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  ({ closeDb } = await import('./db/client.ts'));
  ({ runRebootTick, rebootsSettled } = await import('./rebootScheduler.ts'));
  ({ runLeaseSweep } = await import('./utils/leases.ts'));
  const { encryptSecret } = await import('./utils/secrets.ts');
  const { default: vms } = await import('./routes/vms.ts');
  await testDb.db.insert(pveHosts).values({ id: 1, name: 'pve', host: 'pve.invalid', token_id: 'root@pam!t', token_secret: encryptSecret('s'), verify_tls: true });
  const rows = await testDb.db.insert(users).values([
    { username: 'rb-owner', password: 'x' }, { username: 'rb-operator', password: 'x', can_operate_all_vms: true }, { username: 'rb-viewer', password: 'x', see_all_vms: true },
  ]).returning({ id: users.id });
  ids = { owner: rows[0]!.id, operator: rows[1]!.id, viewer: rows[2]!.id };
  await testDb.db.insert(vmAssignments).values({ user_id: ids.owner!, node: NODE, vmid: 100 });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { ...session, username: 'x' } as any; next(); });
  app.use('/vms', vms);
});
after(async () => { await closeDb(); await testDb.drop(); });

beforeEach(async (t) => {
  guest = { type: 'qemu', status: 'running' };
  taskResult = 'OK';
  lostTask = false;
  configFails = false;
  onConfigRead = null;
  posts = [];
  session = { userId: ids.owner!, isAdmin: false };
  await testDb.db.delete(vmReboots);
  await testDb.db.delete(vmLeases);
  await testDb.db.delete(vmMigrations);
  (t as any).mock.method(https, 'request', (url: URL, options: https.RequestOptions, callback: (res: any) => void) => {
    const req = new EventEmitter() as any;
    let body = '';
    req.setTimeout = () => {};
    req.destroy = (err: Error) => req.emit('error', err);
    req.write = (chunk: string) => { body += chunk; };
    req.end = () => setImmediate(async () => {
      if (onConfigRead && options.method === 'GET' && url.pathname.endsWith('/config')) {
        const pause = onConfigRead;
        onConfigRead = null;
        await pause();
      }
      const res = new EventEmitter() as any;
      let data: unknown = null;
      res.statusCode = 200;
      try { data = answer(options.method || 'GET', url, body); }
      catch { res.statusCode = 500; }
      callback(res);
      res.emit('data', JSON.stringify({ data }));
      res.emit('end');
    });
    return req;
  });
});

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
async function schedule(values: Partial<typeof vmReboots.$inferInsert> = {}) {
  const [row] = await testDb.db.insert(vmReboots).values({ node: NODE, vmid: 100, next_run_at: ago(1), ...values }).returning();
  return row!.id;
}
const read = async (id: number) => (await testDb.db.select().from(vmReboots).where(eq(vmReboots.id, id)))[0]!;
const tick = async () => { await runRebootTick(); await rebootsSettled(); };

test('a due reboot runs once, and a repeating one moves on to its next time', async () => {
  const once = await schedule();
  await tick();
  assert.deepEqual(posts.map((p) => p.path), ['status/reboot']);
  assert.match(posts[0]!.body, /timeout\W+300/);
  let row = await read(once);
  assert.equal(row.next_run_at, null);
  assert.equal(row.last_result, 'ok');
  await tick();
  assert.equal(posts.length, 1);

  const weekly = await schedule({ time: '03:00', days: 127, timezone: 'Europe/Copenhagen' });
  await tick();
  row = await read(weekly);
  assert.equal(posts.length, 2);
  assert.ok(row.next_run_at!.getTime() > Date.now() && row.next_run_at!.getTime() <= Date.now() + 25 * 3_600_000);
});

test('nothing happens before the time, and an old one is skipped instead of coming as a surprise', async () => {
  const early = await schedule({ next_run_at: ago(-5) });
  const old = await schedule({ next_run_at: ago(120) });
  await tick();
  assert.deepEqual(posts, []);
  assert.equal((await read(early)).last_result, '');
  assert.equal((await read(old)).last_result, 'missed');
});

test('a stopped VM stays off, and an expired lease is respected', async () => {
  guest.status = 'stopped';
  const stopped = await schedule();
  await tick();
  assert.equal((await read(stopped)).last_result, 'not_running');
  guest.status = 'running';
  await testDb.db.insert(vmLeases).values({ node: NODE, vmid: 100, lease_days: 1, expired: true });
  const expired = await schedule();
  await tick();
  assert.equal((await read(expired)).last_result, 'lease_expired');
  assert.deepEqual(posts, []);
});

test('a guest that does not shut down is only reset when that was asked for', async () => {
  taskResult = 'VM quit/powerdown failed - got timeout';
  const polite = await schedule();
  await tick();
  assert.deepEqual(posts.map((p) => p.path), ['status/reboot']);
  assert.equal((await read(polite)).last_result, 'failed');
  assert.match((await read(polite)).last_error, /powerdown failed/);
  const forced = await schedule({ force: true });
  await tick();
  assert.deepEqual(posts.map((p) => p.path), ['status/reboot', 'status/reboot', 'status/reset']);
  assert.equal((await read(forced)).last_result, 'forced');
  // Containers have no reset button.
  guest.type = 'lxc';
  const container = await schedule({ force: true });
  await tick();
  assert.equal((await read(container)).last_result, 'failed');
});

test('a reboot waits while the VM is being migrated', async () => {
  await testDb.db.insert(vmMigrations).values({ vmid: 100, source_node: NODE, target_node: '2~pve2', status: 'running' } as any);
  const id = await schedule();
  await tick();
  assert.deepEqual(posts, []);
  assert.notEqual((await read(id)).next_run_at, null);
  await testDb.db.delete(vmMigrations);
  await tick();
  assert.equal((await read(id)).last_result, 'ok');
});

test('owners plan and remove reboots; others may at most look', async () => {
  const url = `/vms/${NODE}/100/reboots`;
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const once = await request(app).post(url).send({ at, force: true });
  assert.equal(once.status, 201);
  assert.equal(once.body.reboot.nextRunAt, at);
  const weekly = await request(app).post(url).send({ time: '03:30', days: 64, timezone: 'Europe/Copenhagen' });
  assert.equal(new Date(weekly.body.reboot.nextRunAt).getUTCDay(), 6);

  for (const [body, message] of [
    [{ at: ago(5).toISOString() }, /future/], [{ at: 'soon' }, /date and time/], [{ at: new Date(Date.now() + 400 * 86_400_000).toISOString() }, /next year/],
    [{ time: '25:00', days: 1, timezone: 'UTC' }, /HH:MM/], [{ time: '05:00', days: 0, timezone: 'UTC' }, /day/], [{ time: '05:00', days: 1, timezone: 'Mars' }, /timezone/], [{}, /HH:MM/],
  ] as const) {
    const res = await request(app).post(url).send(body);
    assert.equal(res.status, 400);
    assert.match(res.body.error, message);
  }

  for (const who of ['operator', 'viewer']) {
    session = { userId: ids[who]!, isAdmin: false };
    const seen = await request(app).get(url);
    assert.deepEqual([seen.body.reboots.length, seen.body.canEdit], [2, false]);
    assert.equal((await request(app).post(url).send({ at })).status, 403);
    assert.equal((await request(app).delete(`${url}/${once.body.reboot.id}`)).status, 403);
  }
  session = { userId: ids.owner!, isAdmin: false };
  assert.equal((await request(app).delete(`${url}/${once.body.reboot.id}`)).status, 200);
  assert.equal((await request(app).delete(`${url}/${once.body.reboot.id}`)).status, 404);
  const list = await request(app).get(url);
  assert.deepEqual([list.body.reboots.map((r: any) => r.id), list.body.canEdit], [[weekly.body.reboot.id], true]);
  // The id of another VM's reboot is not enough to remove it.
  const foreign = await schedule({ vmid: 200 });
  assert.equal((await request(app).delete(`${url}/${foreign}`)).status, 404);
});

test('start with host is written once, refused for viewers, and ends with the lease', async () => {
  const url = `/vms/${NODE}/100/autostart`;
  assert.equal((await request(app).put(url).send({ enabled: true })).status, 200);
  assert.equal((await request(app).put(url).send({ enabled: true })).status, 200);
  assert.equal(guest.onboot, 1);
  assert.equal(posts.length, 1);
  assert.equal((await request(app).put(url).send({ enabled: 'yes' })).status, 400);
  session = { userId: ids.viewer!, isAdmin: false };
  assert.equal((await request(app).put(url).send({ enabled: false })).status, 403);

  await testDb.db.insert(vmLeases).values({ node: NODE, vmid: 100, lease_days: 1, expires_at: ago(5) });
  await runLeaseSweep();
  assert.equal(guest.onboot, 0);
  session = { userId: ids.owner!, isAdmin: false };
  const blocked = await request(app).put(url).send({ enabled: true });
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /lease has expired/);
  assert.equal((await request(app).put(url).send({ enabled: false })).status, 200);
});

test('a reset needs proof that the guest did not shut down', async (t) => {
  // Another failure, such as a backup holding the VM, is no reason to cut the power.
  taskResult = "can't lock file '/var/lock/qemu-server/lock-100.conf' - got timeout";
  const locked = await schedule({ force: true });
  await tick();
  assert.equal((await read(locked)).last_result, 'failed');

  // Losing sight of the task says nothing about the VM; it may well be up again.
  lostTask = true;
  const realNow = Date.now;
  let polls = 0;
  // Only the 4 seconds between two looks at the task pass at once.
  const realTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', ((fn: () => void, ms: number, ...rest: any[]) => {
    if (ms !== 4000) return realTimeout(fn, ms, ...rest);
    polls += 1;
    return realTimeout(fn, 0);
  }) as any);
  t.mock.method(Date, 'now', () => realNow() + polls * 60_000);
  const lost = await schedule({ force: true, next_run_at: new Date(realNow() - 60_000) });
  await tick();
  assert.equal((await read(lost)).last_result, 'unknown');
  assert.deepEqual(posts.map((p) => p.path), ['status/reboot', 'status/reboot']);
});

test('a reboot that worked is never followed by a reset, whatever the database does', async (t) => {
  const { db } = await import('./db/client.ts');
  const id = await schedule({ force: true });
  const update = db.update.bind(db);
  // The claim runs on its own connection, so this only breaks writing the result.
  t.mock.method(db, 'update', ((table: any) => { if (table === vmReboots) throw new Error('database gone'); return update(table); }) as any);
  await tick();
  assert.deepEqual(posts.map((p) => p.path), ['status/reboot']);
  assert.equal((await read(id)).last_result, 'running');
});

test('reboots that have to wait do not hold up the others', async () => {
  await testDb.db.insert(vmMigrations).values({ vmid: 300, source_node: NODE, target_node: '2~pve2', status: 'running' } as any);
  await testDb.db.insert(vmReboots).values(Array.from({ length: 60 }, () => ({ node: NODE, vmid: 300, next_run_at: ago(2) })));
  const id = await schedule({ next_run_at: ago(1) });
  await tick();
  assert.equal((await read(id)).last_result, 'ok');
});

test('switching off start with host is tried again until Proxmox has done it', async () => {
  guest.onboot = 1;
  configFails = true;
  await testDb.db.insert(vmLeases).values({ node: NODE, vmid: 100, lease_days: 1, expires_at: ago(5) });
  await runLeaseSweep();
  const lease = async () => (await testDb.db.select().from(vmLeases))[0]!;
  assert.equal((await lease()).expired, true);
  assert.equal(guest.onboot, 1);
  await runLeaseSweep();
  configFails = false;
  await runLeaseSweep();
  assert.equal(guest.onboot, 0);

  // Done once: what an administrator sets afterwards stays.
  guest.onboot = 1;
  await runLeaseSweep();
  assert.equal(guest.onboot, 1);
});

test('start with host cannot slip in while the lease expires', async () => {
  await testDb.db.insert(vmLeases).values({ node: NODE, vmid: 100, lease_days: 1, expires_at: ago(5) });
  let sweep: Promise<unknown> | undefined;
  // The request has checked the lease and read the setting; now the sweep comes.
  onConfigRead = async () => {
    sweep = runLeaseSweep();
    await new Promise((resolve) => { setTimeout(resolve, 150); });
  };
  await request(app).put(`/vms/${NODE}/100/autostart`).send({ enabled: true });
  await sweep;
  assert.equal((await testDb.db.select().from(vmLeases))[0]!.expired, true);
  assert.equal(guest.onboot ?? 0, 0);
});
