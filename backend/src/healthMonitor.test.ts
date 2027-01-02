// What needs attention, end to end: a pretend Proxmox, and who gets to see what.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from './testUtils/pgTestDb.ts';
import { backupTasks, provisionedVms, pveHosts, storageVisibility, users, vmAssignments, vmBackupWaivers, vmLeases, vmReboots, vmSchedules } from './db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let health: typeof import('./healthMonitor.ts');
let app: express.Express;
let setPortalBackups: (on: boolean) => Promise<void>;
let session: { userId: number; isAdmin: boolean };
const ids: Record<string, number> = {};

const NODE = '1~pve1';
const DAY = 86_400;
let vms: any[];
let disks: any[] | null;
let storages: any[];
let configured: any[]; // /storage, where a storage that is switched off says so
let archives: any[];
let configs: Record<number, any>;
let asked: string[] = [];
let clock = 0;
let slow: Promise<void> | null; // what the guest of VM 101 waits for
const nowSeconds = () => Math.floor(Date.now() / 1000);

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  ({ closeDb } = await import('./db/client.ts'));
  health = await import('./healthMonitor.ts');
  const { encryptSecret } = await import('./utils/secrets.ts');
  const { default: routes } = await import('./routes/vms.ts');
  ({ setPortalBackups } = await import('./utils/portalBackups.ts'));
  await setPortalBackups(true);
  await testDb.db.insert(pveHosts).values({ id: 1, name: 'pve', host: 'pve.invalid', token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true });
  for (const [name, extra] of [['owner', {}], ['other', {}], ['viewer', { see_all_vms: true }], ['admin', { is_admin: true }]] as const) {
    const [row] = await testDb.db.insert(users).values({ username: `he-${name}`, password: 'x', ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
  }
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { ...session, username: 'x' } as any; next(); });
  app.use('/vms', routes);
});
after(async () => { await health.stopHealthMonitor(); await closeDb(); await testDb.drop(); });

const as = (name: string) => { session = { userId: ids[name]!, isAdmin: name === 'admin' }; };

beforeEach(async (t) => {
  vms = [
    { vmid: 100, node: 'pve1', type: 'qemu', name: 'web-01', status: 'running', uptime: 5 * DAY },
    { vmid: 101, node: 'pve1', type: 'qemu', name: 'db-01', status: 'running', uptime: 5 * DAY },
  ];
  disks = [{ mountpoint: '/', name: 'sda1', type: 'ext4', 'used-bytes': 91, 'total-bytes': 100 }, { mountpoint: '/snap/core', name: 'loop0', type: 'squashfs', 'used-bytes': 1, 'total-bytes': 1 }];
  storages = [{ storage: 'nas', content: 'backup', active: 1, enabled: 1, shared: 1 }, { storage: 'local-lvm', content: 'images', active: 1, enabled: 1 }];
  configured = storages.map(({ storage, content }) => ({ storage, content }));
  archives = [];
  configs = {};
  asked = [];
  slow = null;
  as('owner');
  const { db } = testDb;
  for (const table of [vmAssignments, vmBackupWaivers, vmLeases, vmReboots, vmSchedules, backupTasks, provisionedVms, storageVisibility]) await db.delete(table);
  await db.insert(vmAssignments).values([{ user_id: ids.owner!, node: NODE, vmid: 100 }, { user_id: ids.other!, node: NODE, vmid: 101 }]);
  clock += 60_000; // the list of VMs is cached for 5 seconds
  const realNow = Date.now;
  (t as any).mock.method(Date, 'now', () => realNow() + clock);
  (t as any).mock.method(https, 'request', (url: URL, _options: unknown, callback: (res: any) => void) => {
    const req = new EventEmitter() as any;
    Object.assign(req, { setTimeout() {}, write() {}, destroy(err: Error) { req.emit('error', err); } });
    req.end = () => setImmediate(async () => {
      const res = new EventEmitter() as any;
      const path = url.pathname.replace('/api2/json', '');
      let data: unknown = null;
      asked.push(path);
      res.statusCode = 200;
      const vmid = Number(/\/(?:qemu|lxc)\/(\d+)\//.exec(path)?.[1]);
      if (slow && vmid === 101 && path.endsWith('/agent/get-fsinfo')) await slow;
      if (path === '/cluster/resources') data = vms;
      else if (path === '/nodes') data = [{ node: 'pve1', status: 'online' }];
      else if (path === '/nodes/pve1/storage') data = storages;
      else if (path === '/storage') data = configured;
      else if (path.endsWith('/content')) data = archives.filter((a) => a.volid.startsWith(`${path.split('/')[4]}:`));
      else if (path.endsWith('/agent/get-fsinfo')) { if (disks && vmid === 100) data = { result: disks }; else res.statusCode = 500; }
      else if (path.endsWith('/agent/info')) data = { result: { version: '8.2.2' } };
      else if (path.endsWith('/pending')) data = Object.entries(configs[vmid] ?? {}).map(([key, value]) => ({ key, value }));
      else if (path.endsWith('/config')) data = configs[vmid] ?? {};
      else if (path.endsWith('/status/current')) data = { vmid, status: vms.find((vm) => vm.vmid === vmid)?.status };
      callback(res);
      res.emit('data', JSON.stringify({ data }));
      res.emit('end');
    });
    return req;
  });
});

const look = async () => { clock += 60_000; await health.runHealthCheck(); };
const list = async () => (await request(app).get('/vms/attention')).body;
const lines = async () => (await list()).items.map((item: any) => `${item.name} ${item.kind}${item.urgent ? '!' : ''}`);
const backedUp = (vmid: number, daysAgo: number, extra = {}) => ({ volid: `nas:backup/vzdump-qemu-${vmid}-2027.vma.zst`, vmid, ctime: nowSeconds() - daysAgo * DAY, ...extra });

test('a full disk and a missing backup are listed without any setup, and viewing asks Proxmox nothing', async () => {
  assert.deepEqual(await list(), { checkedAt: null, items: [] });
  await look();
  asked = [];
  const { checkedAt, items } = await list();
  assert.ok(Math.abs(Date.now() - checkedAt) < 60_000);
  assert.deepEqual(items, [
    { nodeRef: NODE, vmid: 100, name: 'web-01', kind: 'disk', urgent: false, percent: 91, where: '/' },
    { nodeRef: NODE, vmid: 100, name: 'web-01', kind: 'backup', urgent: false, at: null },
  ]);
  assert.deepEqual(asked, []);

  // Without an answer from the guest there is nothing to say about its disks.
  disks = null;
  archives = [backedUp(100, 3)];
  await look();
  assert.deepEqual(await lines(), []);
  archives = [backedUp(100, 20), backedUp(101, 1)];
  await look();
  assert.deepEqual(await lines(), ['web-01 backup']);
});

test('room that was made shows at the next look at the full disks, without asking about the others', async () => {
  archives = [backedUp(100, 1), backedUp(101, 1)];
  await look();
  assert.deepEqual(await lines(), ['web-01 disk']);
  asked = [];
  disks![0]['used-bytes'] = 60;
  const answer = disks;
  disks = null; // the guest does not answer: what is known stays
  clock += 60_000;
  await health.recheckFullDisks();
  assert.deepEqual(await lines(), ['web-01 disk']);
  disks = answer;
  clock += 60_000;
  await health.recheckFullDisks();
  assert.deepEqual(await lines(), []);
  assert.deepEqual([...new Set(asked)], ['/cluster/resources', '/nodes/pve1/qemu/100/agent/get-fsinfo']);
  asked = [];
  await health.recheckFullDisks(); // nothing is full any more
  assert.deepEqual(asked, []);
});

test('what the page of a VM reads from the guest counts at once', async () => {
  archives = [backedUp(100, 1), backedUp(101, 1)];
  await look();
  configs[100] = { agent: '1' };
  const ofVm = async () => (await request(app).get(`/vms/${NODE}/100/attention`)).body;
  const { checkedAt, problems } = await ofVm();
  assert.equal(problems[0].percent, 91);
  disks![0]['used-bytes'] = 70;
  clock += 10 * 60_000;
  const agent = await request(app).get(`/vms/${NODE}/100/guest-agent`);
  assert.deepEqual([agent.body.state, agent.body.guest?.filesystems[0].usedBytes], ['running', 70], JSON.stringify(agent.body));
  const now = await ofVm();
  assert.deepEqual(now.problems, []);
  assert.ok(now.checkedAt - checkedAt >= 10 * 60_000);
  assert.deepEqual(await lines(), []);
});

test('a look that waits for a slow guest does not bring back what was read before', async () => {
  archives = [backedUp(100, 1), backedUp(101, 1)];
  await look();
  let go!: () => void;
  slow = new Promise((resolve) => { go = resolve; });
  asked = [];
  const looking = look();
  const waiting = () => ['100', '101'].every((vmid) => asked.some((path) => path.includes(`/${vmid}/agent/get-fsinfo`)));
  while (!waiting()) await new Promise((resolve) => { setTimeout(resolve, 5); });
  await new Promise((resolve) => { setTimeout(resolve, 50); }); // VM 100 has answered
  clock += 5000;
  health.noteDisks(NODE, 100, [{ mountpoint: '/', usedBytes: 60, totalBytes: 100 }]);
  go();
  await looking;
  assert.deepEqual(await lines(), []);
});

test('members see their own VMs, administrators all, the most urgent first', async () => {
  disks![0]['used-bytes'] = 97;
  await look();
  assert.deepEqual(await lines(), ['web-01 disk!', 'web-01 backup']);
  as('viewer'); // may look at every VM, but none is theirs to care for
  assert.deepEqual(await lines(), []);
  assert.ok((await request(app).get('/vms')).body.every((vm: any) => !vm.problems));
  as('admin');
  assert.deepEqual(await lines(), ['web-01 disk!', 'db-01 backup', 'web-01 backup']);
  const all = (await request(app).get('/vms')).body;
  assert.deepEqual(all.map((vm: any) => [vm.name, vm.problems.map((p: any) => p.kind)]), [['web-01', ['disk', 'backup']], ['db-01', ['backup']]]);
  as('owner');
  const [mine] = (await request(app).get('/vms')).body;
  assert.deepEqual([mine.vmid, mine.problems.length], [100, 2]);
});

test('a backup is only asked for where one can be made and is known to be missing', async () => {
  disks = null;
  const silent = async () => { await look(); return lines(); };
  const nas = storages[0];
  // No storage for backups at all.
  storages = [storages[1]];
  assert.deepEqual(await silent(), []);
  // One that does not answer may hold backups.
  storages = [nas, { storage: 'pbs', content: 'backup', active: 0, enabled: 1 }];
  assert.deepEqual(await silent(), []);
  storages = [nas];
  // A VM from today.
  vms[0].uptime = 3600;
  assert.deepEqual(await silent(), []); // does not say how old it is
  const { db } = testDb;
  const [job] = await db.insert(provisionedVms).values({ user_id: ids.owner!, node: NODE, vmid: 100, name: 'web-01', status: 'ready' }).returning();
  assert.deepEqual(await silent(), []);
  await db.update(provisionedVms).set({ created_at: new Date(Date.now() - 2 * DAY * 1000) });
  assert.deepEqual(await silent(), ['web-01 backup']);
  assert.ok(job);
  // Made outside the portal: its configuration knows.
  await db.delete(provisionedVms);
  vms[0].vmid = 100;
  vms.push({ vmid: 102, node: 'pve1', type: 'qemu', name: 'api-01', status: 'running', uptime: 60 }, { vmid: 103, node: 'pve1', type: 'qemu', name: 'new-01', status: 'running', uptime: 60 }, { vmid: 104, node: 'pve1', type: 'qemu', name: 'tpl', status: 'stopped', uptime: 9 * DAY, template: 1 });
  configs = { 102: { meta: `creation-qemu=9.0.2,ctime=${nowSeconds() - 30 * DAY}` }, 103: { meta: `creation-qemu=9.0.2,ctime=${nowSeconds() - 600}` } };
  as('admin');
  assert.deepEqual(await silent(), ['api-01 backup', 'db-01 backup']);
  // A member without a storage to choose cannot do anything about it.
  vms[0].uptime = 5 * DAY;
  await db.insert(storageVisibility).values({ pve_host_id: 1, storage: 'nas', exposed: false });
  assert.ok((await silent()).includes('web-01 backup'));
  as('owner');
  assert.deepEqual(await lines(), []);
});

test('without the portal looking after backups, their lists are not read and nobody is reminded', async (t) => {
  t.after(() => setPortalBackups(true));
  await look();
  assert.ok((await lines()).includes('web-01 backup'));
  await setPortalBackups(false);
  // At once, not only after the next look.
  assert.deepEqual(await lines(), ['web-01 disk']);
  asked = [];
  await look();
  assert.deepEqual(asked.filter((path) => /storage/.test(path)), []);
  assert.deepEqual(await lines(), ['web-01 disk']);
  assert.equal((await request(app).get(`/vms/${NODE}/100/attention`)).body.portalBackups, false);
});

test('backups may be on a storage that is switched off, so none is missed', async () => {
  disks = null;
  configured.push({ storage: 'old-nas', content: 'iso,backup', disable: 1 });
  await look();
  assert.deepEqual(await lines(), []);
  configured.at(-1).content = 'iso';
  await look();
  assert.deepEqual(await lines(), ['web-01 backup']);
});

test('a backup that just finished counts before the next look', async () => {
  disks = null;
  await look();
  assert.deepEqual(await lines(), ['web-01 backup']);
  await testDb.db.insert(backupTasks).values({ node: NODE, vmid: 100, upid: 'x', storage: 'nas', status: 'ok', finished_at: new Date(Date.now()) });
  assert.deepEqual(await lines(), []);
});

test('a backup that was made and deleted again does not count', async () => {
  disks = null;
  archives = [backedUp(100, 0)];
  await testDb.db.insert(backupTasks).values({ node: NODE, vmid: 100, upid: 'x', storage: 'nas', status: 'ok', finished_at: new Date(Date.now()) });
  await look();
  assert.deepEqual(await lines(), []);
  archives = [];
  await look();
  assert.deepEqual(await lines(), ['web-01 backup']);
});

test('the owner or an administrator can say that a VM needs no backup, and take it back', async () => {
  disks = null;
  await look();
  const url = `/vms/${NODE}/100`;
  const page = async () => (await request(app).get(`${url}/attention`)).body;
  assert.deepEqual([(await page()).backupReminder, (await page()).canChange, (await page()).problems.length], [true, true, 1]);
  assert.equal((await request(app).put(`${url}/backup-reminder`).send({ enabled: 'no' })).status, 400);
  assert.equal((await request(app).put(`${url}/backup-reminder`).send({ enabled: false })).status, 200);
  assert.equal((await request(app).put(`${url}/backup-reminder`).send({ enabled: false })).status, 200);
  assert.deepEqual(await lines(), []);
  assert.deepEqual([(await page()).backupReminder, (await page()).problems.length], [false, 0]);

  as('viewer');
  assert.equal((await page()).canChange, false);
  assert.equal((await request(app).put(`${url}/backup-reminder`).send({ enabled: true })).status, 403);
  as('other');
  assert.equal((await request(app).get(`${url}/attention`)).status, 403);
  assert.equal((await request(app).put(`${url}/backup-reminder`).send({ enabled: true })).status, 403);
  as('admin');
  assert.equal((await request(app).put(`${url}/backup-reminder`).send({ enabled: true })).status, 200);
  as('owner');
  assert.deepEqual(await lines(), ['web-01 backup']);
});

test('a lease that ends soon or has ended is listed', async () => {
  disks = null;
  archives = [backedUp(100, 1)];
  await look();
  await testDb.db.insert(vmLeases).values({ node: NODE, vmid: 100, lease_days: 30, expires_at: new Date(Date.now() + 2.5 * DAY * 1000) });
  assert.deepEqual(await lines(), ['web-01 lease']);
  await testDb.db.update(vmLeases).set({ expires_at: new Date(Date.now() - 3600_000), expired: true });
  assert.deepEqual((await list()).items.map((i: any) => [i.kind, i.ended, i.urgent]), [['lease', true, true]]);
  await testDb.db.update(vmLeases).set({ exempt: true });
  assert.deepEqual(await lines(), []);
});

test('a VM that is off is only a problem when the portal tried to start it', async () => {
  disks = null;
  archives = [backedUp(100, 1)];
  vms[0].status = 'stopped';
  await look();
  assert.deepEqual(await lines(), []); // somebody may have switched it off
  const at = Date.now();
  await testDb.db.insert(vmSchedules).values({ node: NODE, vmid: 100, stop_time: '23:00', start_time: '08:00', last_off: 0, last_action: 'start_failed', last_action_at: at });
  assert.deepEqual((await list()).items.map((i: any) => [i.kind, i.after, i.at]), [['stopped', 'off_hours', at]]);
  // Started by hand meanwhile.
  vms[0].status = 'running';
  clock += 10_000;
  assert.deepEqual(await lines(), []);
  // And switched off again, which is nobody's fault.
  await look();
  vms[0].status = 'stopped';
  await look();
  assert.deepEqual(await lines(), []);

  await testDb.db.delete(vmSchedules);
  await testDb.db.insert(vmReboots).values({ node: NODE, vmid: 100, last_result: 'failed', last_run_at: new Date(Date.now()) });
  assert.deepEqual((await list()).items.map((i: any) => [i.kind, i.after]), [['stopped', 'reboot']]);
  await testDb.db.update(vmReboots).set({ last_run_at: new Date(Date.now() - 2 * DAY * 1000) });
  assert.deepEqual(await lines(), []);
});
