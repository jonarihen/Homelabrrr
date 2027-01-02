// Scheduled backups end to end: a pretend Proxmox with a backup storage, and the mail queue.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from './testUtils/pgTestDb.ts';
import {
  backupTasks, mailConfig, mailOutbox, pveHosts, storageVisibility, userEmails, users, vmAssignments, vmBackupSchedules, vmMigrations,
} from './db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let scheduler: typeof import('./vmBackupScheduler.ts');
let app: express.Express;
let session: { userId: number; isAdmin: boolean };
const ids: Record<string, number> = {};

const NODE = '1~pve1';
const url = `/vms/${NODE}/100/backup-schedule`;
const plan = { time: '03:00', days: 127, timezone: 'Europe/Copenhagen', storage: 'nas', keep: 2 };
const HOUR = 3_600_000;

let vms: any[];
let lock: string | undefined;
let archives: { volid: string; ctime: number; protected?: number }[];
let tasks: Map<string, { vmid: number; result: string | null; archive: string }>;
let sent: any[];
let deleted: string[];
let hostAway = false;
let refuse = '';
let refuseDelete = false;
let clock = 0;
// Keeps the answers to some requests back, to do something meanwhile.
let hold: { path: RegExp; reached: () => void; until: Promise<void> } | null = null;
function holdBack(path: RegExp) {
  let reached!: () => void;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { reached = resolve; });
  hold = { path, reached, until: new Promise<void>((resolve) => { release = () => { hold = null; resolve(); }; }) };
  return { waiting, release };
}

function answer(method: string, path: string, body: string): unknown {
  if (hostAway) throw new Error('connect ETIMEDOUT');
  const seconds = Math.floor(Date.now() / 1000);
  if (path === '/cluster/resources') return vms;
  if (/^\/nodes\/pve[12]\/storage$/.test(path)) return [{ storage: 'nas', content: 'backup', active: 1, enabled: 1 }, { storage: 'pbs', content: 'backup', active: 1, enabled: 1 }, { storage: 'disks', content: 'images', active: 1, enabled: 1 }];
  if (path === '/storage') return [];
  if (path === '/nodes/pve1/vzdump') {
    if (refuse) throw new Error(refuse);
    const job = JSON.parse(body);
    sent.push(job);
    const archive = `vzdump-qemu-${job.vmid}-${seconds}.vma.zst`;
    const upid = `UPID:pve1:0001:0002:${seconds.toString(16)}:vzdump:${job.vmid}:root@pam:`;
    tasks.set(upid, { vmid: job.vmid, result: null, archive });
    archives.push({ volid: `${job.storage}:backup/${archive}`, ctime: seconds });
    return upid;
  }
  const task = /\/tasks\/([^/]+)\/(status|log)/.exec(path);
  if (task) {
    if (!path.startsWith('/nodes/pve1/')) throw new Error('no such task'); // only where it ran
    const found = tasks.get(decodeURIComponent(task[1]!))!;
    if (task[2] === 'log') return [{ n: 1, t: `INFO: starting new backup job` }, { n: 2, t: `INFO: creating vzdump archive '/mnt/pve/nas/dump/${found.archive}'` }];
    return found.result === null ? { status: 'running' } : { status: 'stopped', exitstatus: found.result };
  }
  const content = /\/storage\/([^/]+)\/content(?:\/(.+))?$/.exec(path);
  if (content && method === 'DELETE') {
    const volid = decodeURIComponent(content[2]!);
    if (refuseDelete) throw new Error('permission denied');
    deleted.push(volid);
    archives = archives.filter((a) => a.volid !== volid);
    return 'UPID:pve1:imgdel';
  }
  if (content) return archives.filter((a) => a.volid.startsWith(`${content[1]}:`));
  if (path.endsWith('/status/current')) return { status: 'running', lock };
  return null;
}

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  process.env.PORTAL_BASE_URL = 'https://portal.example.com';
  ({ closeDb } = await import('./db/client.ts'));
  scheduler = await import('./vmBackupScheduler.ts');
  const { encryptSecret } = await import('./utils/secrets.ts');
  const { setSetting } = await import('./db/settings.ts');
  const { default: routes } = await import('./routes/vms.ts');
  const { default: adminSettings } = await import('./routes/admin/settings.ts');
  const { db } = testDb;
  await db.insert(pveHosts).values({ id: 1, name: 'pve', host: 'pve.invalid', token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true });
  // Port 1 refuses, so mail stays in the queue where the test can read it.
  await db.insert(mailConfig).values({ enabled: true, host: '127.0.0.1', port: 1, from_address: 'portal@example.com' });
  for (const [name, extra] of [['owner', {}], ['other', {}], ['operator', { can_operate_all_vms: true }], ['viewer', { see_all_vms: true }], ['admin', { is_admin: true }]] as const) {
    const [row] = await db.insert(users).values({ username: `bs-${name}`, password: 'x', ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
    await db.insert(userEmails).values({ user_id: row!.id, address: `${name}@example.com`, verified_at: new Date(), topics: { activity: true } });
  }
  await setSetting('portal_vm_backups', 'true');
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { ...session, username: 'x' } as any; next(); });
  app.use('/vms', routes);
  app.use('/admin', adminSettings);
});
after(async () => {
  await scheduler.stopVmBackupScheduler();
  await (await import('./healthMonitor.ts')).stopHealthMonitor(); // switching on starts a look
  await (await import('./utils/mail.ts')).stopMailDelivery();
  await closeDb();
  await testDb.drop();
});

const as = (name: string) => { session = { userId: ids[name]!, isAdmin: name === 'admin' }; };

beforeEach(async (t) => {
  vms = [100, 101, 102, 103].map((vmid) => ({ vmid, node: 'pve1', type: 'qemu', name: vmid === 100 ? 'web-01' : `app-${vmid}`, status: 'running' }));
  lock = undefined;
  archives = [];
  tasks = new Map();
  sent = [];
  deleted = [];
  hostAway = false;
  refuse = '';
  refuseDelete = false;
  as('owner');
  const { db } = testDb;
  for (const table of [vmBackupSchedules, backupTasks, mailOutbox, vmAssignments, vmMigrations, storageVisibility]) await db.delete(table);
  await db.insert(vmAssignments).values({ user_id: ids.owner!, node: NODE, vmid: 100 });
  clock += HOUR;
  const realNow = Date.now;
  (t as any).mock.method(Date, 'now', () => realNow() + clock);
  (t as any).mock.method(https, 'request', (target: URL, options: https.RequestOptions, callback: (res: any) => void) => {
    const req = new EventEmitter() as any;
    let body = '';
    Object.assign(req, { setTimeout() {}, write(chunk: string) { body += chunk; }, destroy(err: Error) { req.emit('error', err); } });
    req.end = () => setImmediate(async () => {
      if (hold?.path.test(target.pathname)) { hold.reached(); await hold.until; }
      const res = new EventEmitter() as any;
      let text: string;
      res.statusCode = 200;
      try { text = JSON.stringify({ data: answer(options.method || 'GET', target.pathname.replace('/api2/json', ''), body) }); }
      catch (err: any) {
        if (hostAway) { req.emit('error', err); return; }
        res.statusCode = 500;
        text = err.message;
      }
      callback(res);
      res.emit('data', text);
      res.emit('end');
    });
    return req;
  });
});

async function due(values: Partial<typeof vmBackupSchedules.$inferInsert> = {}) {
  const [row] = await testDb.db.insert(vmBackupSchedules).values({ node: NODE, vmid: 100, user_id: ids.owner!, ...plan, next_run_at: new Date(Date.now() - 60_000), ...values }).returning();
  return row!.id;
}
const read = async (id: number) => (await testDb.db.select().from(vmBackupSchedules).where(eq(vmBackupSchedules.id, id)))[0]!;
const again = (id: number) => testDb.db.update(vmBackupSchedules).set({ next_run_at: new Date(Date.now() - 60_000) }).where(eq(vmBackupSchedules.id, id));
const tick = async (minutes = 1) => { clock += minutes * 60_000; await scheduler.runVmBackupTick(); };
const end = (result = 'OK') => { for (const task of tasks.values()) task.result ??= result; };
const mails = async () => (await testDb.db.select({ to: userEmails.address, subject: mailOutbox.subject, text: mailOutbox.text }).from(mailOutbox)
  .innerJoin(userEmails, eq(userEmails.user_id, mailOutbox.user_id)).orderBy(mailOutbox.id));
const subjects = async () => (await mails()).map(({ to, subject }) => `${to!.split('@')[0]}: ${subject.replace('[Homelabrrr] ', '')}`);

test('a due backup runs once, is followed to its end and shown beside the manual ones', async () => {
  const id = await due();
  await tick();
  assert.deepEqual(sent.map((job) => [job.vmid, job.storage, job['notes-template'], job.remove]), [[100, 'nas', 'Scheduled backup', 0]]);
  let row = await read(id);
  assert.equal(row.last_result, 'running');
  assert.ok(row.next_run_at!.getTime() > Date.now() && row.next_run_at!.getTime() <= Date.now() + 25 * HOUR);
  await tick();
  assert.equal(sent.length, 1);
  const listedTasks = async () => (await request(app).get(`/vms/${NODE}/100/backup-tasks`)).body;
  assert.deepEqual((await listedTasks()).map((task: any) => [task.status, task.storage]), [['running', 'nas']]);

  end();
  await tick();
  row = await read(id);
  assert.deepEqual([row.last_result, row.last_error, row.made.map((m) => [m.hostId, m.storage, m.volid])], ['ok', '', [[1, 'nas', archives[0]!.volid]]]);
  assert.deepEqual((await listedTasks()).map((task: any) => task.status), ['ok']);
  assert.deepEqual(await subjects(), []); // good news every night is noise
});

test('only the newest ones it made stay; backups by hand are never touched', async () => {
  const byHand = { volid: 'nas:backup/vzdump-qemu-100-1.vma.zst', ctime: 1 };
  archives.push(byHand);
  const id = await due();
  const run = async () => { await again(id); await tick(60); end(); await tick(); };
  await run();
  await run();
  assert.deepEqual(deleted, []);
  const [, first] = archives;
  await run();
  assert.deepEqual(deleted, [first!.volid]);
  assert.equal(archives.length, 3);
  assert.ok(archives.includes(byHand));
  assert.equal((await read(id)).last_error, '');

  // A deletion that is refused is mentioned and tried again after the next run.
  const [, second] = archives;
  refuseDelete = true;
  await run();
  assert.equal((await read(id)).last_error, 'An older backup could not be deleted');
  refuseDelete = false;
  await run();
  assert.ok(deleted.includes(second!.volid));
  assert.equal(archives.length, 3);
});

test('a VM that moved to another node right after its backup loses neither the run nor the clean-up', async () => {
  const id = await due();
  const run = async () => { await again(id); await tick(60); end(); await tick(); };
  await run();
  await run();
  const [first] = archives;
  await again(id);
  await tick(60);
  end();
  vms[0]!.node = 'pve2';
  await testDb.db.update(vmBackupSchedules).set({ node: '1~pve2' });
  await testDb.db.update(vmAssignments).set({ node: '1~pve2' });
  await tick();
  const row = await read(id);
  assert.deepEqual([row.last_result, row.last_error, row.made.length], ['ok', '', 3]);
  assert.deepEqual(deleted, [first!.volid]);
});

test('switched off, nothing is started, deleted or set up, and nothing counts as missed afterwards', async () => {
  const id = await due({ next_run_at: new Date(Date.now() - 7 * HOUR) });
  const turn = (enabled: boolean) => request(app).put('/admin/vm-backups').send({ enabled });
  assert.equal((await turn(false)).status, 403);
  as('admin');
  assert.equal((await turn(false)).status, 200);
  as('owner');
  await tick();
  assert.deepEqual([sent, deleted], [[], []]);
  assert.equal((await request(app).get(url)).body.enabled, false);
  assert.equal((await request(app).put(url).send(plan)).status, 409);
  // A backup somebody starts by hand is still followed.
  assert.equal((await request(app).post(`/vms/${NODE}/100/backup`).send({ storage: 'nas' })).status, 200);
  end();
  await tick();
  assert.deepEqual((await request(app).get(`/vms/${NODE}/100/backup-tasks`)).body.map((task: any) => task.status), ['ok']);
  sent = [];

  as('admin');
  assert.equal((await turn(true)).status, 200);
  assert.deepEqual((await request(app).get('/admin/vm-backups')).body, { enabled: true, schedules: 1 });
  await tick();
  assert.deepEqual(sent, []);
  const row = await read(id);
  assert.equal(row.last_result, '');
  assert.ok(row.next_run_at!.getTime() > Date.now());
  assert.ok(!(await subjects()).some((subject) => /missed|scheduled/.test(subject)));
});

test('switched off in the middle of a round, it starts and deletes nothing more', async () => {
  const id = await due();
  const run = async () => { await again(id); await tick(2); end(); await tick(); };
  await run();
  await run();
  await again(id);
  await tick(2);
  end();
  sent = [];
  as('admin');
  const turn = (enabled: boolean) => request(app).put('/admin/vm-backups').send({ enabled }).then(({ status }) => status);

  // It reads the list of backups to find out which one has to go.
  const listing = holdBack(/\/content$/);
  const round = tick();
  await listing.waiting;
  let answered = false;
  const off = turn(false).then((status) => { answered = true; return status; });
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(answered, false); // "off" is only said when it is true
  listing.release();
  assert.equal(await off, 200);
  await round;
  assert.deepEqual(deleted, []);

  // It asks the VM how it is, to start the next one.
  assert.equal(await turn(true), 200);
  await again(id);
  const asking = holdBack(/\/status\/current$/);
  const next = tick();
  await asking.waiting;
  const offAgain = turn(false);
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  asking.release();
  assert.equal(await offAgain, 200);
  await next;
  assert.deepEqual(sent, []);
  assert.equal(await turn(true), 200);
  // What had to go goes after the next run.
  await run();
  assert.equal(deleted.length, 2);
});

test('a failed run deletes nothing and tells the owner once, whoever set it up', async () => {
  const made = [1, 2, 3].map((at) => ({ hostId: 1, storage: 'nas', volid: `nas:backup/vzdump-qemu-100-${at}.vma.zst`, at }));
  archives.push(...made.map(({ volid, at }) => ({ volid, ctime: at })));
  const id = await due({ user_id: ids.operator!, made });
  await tick();
  end('job errors');
  await tick();
  await tick();
  const row = await read(id);
  assert.deepEqual([row.last_result, row.last_error, row.made.length], ['failed', 'job errors', 3]);
  assert.deepEqual(deleted, []);
  assert.deepEqual(await subjects(), ['owner: web-01: the scheduled backup failed']);
  assert.match((await mails())[0]!.text, /\/vm\/1~pve1\/100\/backups/);
});

test('a run that Proxmox refuses is a failure too, in the portal\'s own words', async () => {
  refuse = 'storage \'nas\' is not online';
  const id = await due();
  await tick();
  const row = await read(id);
  assert.equal(row.last_result, 'failed');
  assert.equal(row.last_error, 'Storage "nas" is not available on this node.');
  assert.deepEqual(await subjects(), ['owner: web-01: the scheduled backup failed']);
  await tick();
  assert.equal((await mails()).length, 1);
});

test('a run that was slept through is made up for once, and given up after six hours', async () => {
  const id = await due({ next_run_at: new Date(Date.now() - 4 * 24 * HOUR) });
  await tick();
  assert.deepEqual(sent, []);
  assert.equal((await read(id)).last_result, 'missed');
  assert.deepEqual(await subjects(), ['owner: web-01: a scheduled backup was missed']);

  await testDb.db.update(vmBackupSchedules).set({ next_run_at: new Date(Date.now() - 3 * HOUR) });
  hostAway = true;
  await tick();
  assert.equal((await read(id)).last_result, 'missed'); // still due
  hostAway = false;
  await tick();
  await tick();
  assert.equal(sent.length, 1);
});

test('a restart neither repeats a run nor loses sight of it', async () => {
  const id = await due();
  await tick();
  await scheduler.stopVmBackupScheduler();
  scheduler.startVmBackupScheduler();
  end();
  await tick();
  assert.equal(sent.length, 1);
  assert.equal((await read(id)).last_result, 'ok');
  // Stopped right between the claim and the answer of the host.
  await testDb.db.update(vmBackupSchedules).set({ last_result: 'running', task_id: null });
  await tick();
  assert.equal((await read(id)).last_result, 'unknown');
  assert.equal(sent.length, 1);
});

test('it is skipped while another backup of the VM runs, and waits while the VM is busy otherwise', async () => {
  const id = await due();
  await testDb.db.insert(backupTasks).values({ node: NODE, vmid: 100, upid: 'UPID:by:hand', storage: 'nas' });
  tasks.set('UPID:by:hand', { vmid: 100, result: null, archive: 'x' });
  await tick();
  assert.equal((await read(id)).last_result, 'skipped');
  end();
  await again(id);
  lock = 'backup'; // started in Proxmox itself
  await tick();
  assert.equal((await read(id)).last_result, 'skipped');
  assert.ok((await read(id)).next_run_at!.getTime() > Date.now());

  await again(id);
  lock = 'snapshot';
  await tick();
  assert.ok((await read(id)).next_run_at!.getTime() < Date.now());
  lock = undefined;
  await testDb.db.insert(vmMigrations).values({ vmid: 100, source_node: NODE, target_node: '2~pve2', status: 'running' } as any);
  await tick();
  assert.deepEqual(sent, []);
  await testDb.db.delete(vmMigrations);
  await tick();
  assert.equal(sent.length, 1);
  assert.deepEqual((await subjects()).filter((line) => /scheduled/.test(line)), []);
});

test('a run that takes longer than the time to the next one is not lost', async () => {
  const id = await due();
  await tick();
  await again(id);
  await tick();
  assert.equal(sent.length, 1);
  assert.equal((await read(id)).last_result, 'running');
  assert.ok((await read(id)).next_run_at!.getTime() > Date.now());
  end();
  await tick();
  assert.deepEqual([(await read(id)).last_result, (await read(id)).made.length], ['ok', 1]);
});

test('only two run at the same time on a node; the others take their turn', async () => {
  for (const vmid of [100, 101, 102, 103]) await due({ vmid, user_id: ids.admin! });
  await tick();
  assert.deepEqual(sent.map(({ vmid }) => vmid), [100, 101]);
  await tick();
  assert.equal(sent.length, 2);
  end();
  await tick();
  assert.deepEqual(sent.map(({ vmid }) => vmid), [100, 101, 102, 103]);
});

test('it stops and says why when its maker lost the VM or the storage was closed', async () => {
  const id = await due();
  await testDb.db.update(vmAssignments).set({ user_id: ids.other! });
  await tick();
  let row = await read(id);
  assert.deepEqual([row.next_run_at, row.stopped, sent.length], [null, 'access', 0]);
  assert.deepEqual(await subjects(), ['other: web-01: scheduled backups have stopped']);
  assert.match((await mails())[0]!.text, /can no longer use this VM/);

  // The new owner takes it over by saving it.
  as('other');
  assert.equal((await request(app).get(url)).body.schedule.stopped, 'access');
  assert.equal((await request(app).put(url).send(plan)).status, 200);
  row = await read(id);
  assert.deepEqual([row.user_id, row.stopped, row.next_run_at !== null], [ids.other, '', true]);

  await testDb.db.insert(storageVisibility).values({ pve_host_id: 1, storage: 'nas', exposed: false });
  await again(id);
  await tick();
  row = await read(id);
  assert.deepEqual([row.next_run_at, row.stopped], [null, 'storage']);
  assert.match((await mails())[1]!.text, /closed the backup storage/);
  assert.equal((await request(app).put(url).send(plan)).status, 400);
  assert.equal((await request(app).put(url).send({ ...plan, storage: 'pbs' })).status, 200);
  // Administrators may use every storage.
  as('admin');
  assert.equal((await request(app).put(url).send(plan)).status, 200);
  await again(id);
  await tick();
  assert.equal(sent.length, 1);
});

test('whoever may make and delete backups may schedule them; the rest may look', async () => {
  assert.deepEqual((await request(app).get(url)).body, { schedule: null, enabled: true, canEdit: true });
  const saved = await request(app).put(url).send(plan);
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.body.schedule.time, saved.body.schedule.keep, saved.body.schedule.storage], ['03:00', 2, 'nas']);
  assert.ok(Date.parse(saved.body.schedule.nextRunAt) > Date.now());
  assert.equal((await request(app).put(url).send({ ...plan, storage: 'disks' })).status, 400);
  assert.equal((await request(app).put(url).send({ ...plan, keep: 99 })).status, 400);
  // Changing it keeps what is known about earlier runs.
  await testDb.db.update(vmBackupSchedules).set({ made: [{ hostId: 1, storage: 'nas', volid: 'nas:backup/x', at: 1 }] });
  assert.equal((await request(app).put(url).send({ ...plan, keep: 5 })).status, 200);
  const rows = await testDb.db.select().from(vmBackupSchedules);
  assert.deepEqual([rows.length, rows[0]!.keep, rows[0]!.made.length], [1, 5, 1]);

  as('viewer');
  assert.deepEqual([(await request(app).get(url)).body.canEdit, (await request(app).put(url).send(plan)).status, (await request(app).delete(url)).status], [false, 403, 403]);
  as('other');
  assert.deepEqual([(await request(app).get(url)).status, (await request(app).put(url).send(plan)).status, (await request(app).delete(url)).status], [403, 403, 403]);
  as('operator');
  assert.equal((await request(app).put(url).send(plan)).status, 200);
  as('owner');
  assert.equal((await request(app).delete(url)).status, 200);
  assert.equal((await request(app).delete(url)).status, 404);
});
