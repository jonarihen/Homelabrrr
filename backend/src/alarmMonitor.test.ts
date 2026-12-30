// VM alarms end to end: a pretend Proxmox, a pretend Discord, and the mail queue.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from './testUtils/pgTestDb.ts';
import { mailConfig, mailOutbox, notificationWebhooks, pveHosts, userEmails, users, vmAlarms, vmAssignments, vmReboots } from './db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let monitor: typeof import('./alarmMonitor.ts');
let rebootTick: () => Promise<void>;
let rebootsSettled: () => Promise<void>;
let app: express.Express;
let discord: http.Server;
let session: { userId: number; isAdmin: boolean };
const ids: Record<string, number> = {};
const posts: any[] = [];

const NODE = '1~pve1';
const base = `/vms/${NODE}/100/alarms`;
let vm: Record<string, any>;
let disks: any[] | null;
let agentAsked = 0;
let clock = 0;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  process.env.PORTAL_BASE_URL = 'https://portal.example.com';
  ({ closeDb } = await import('./db/client.ts'));
  monitor = await import('./alarmMonitor.ts');
  ({ runRebootTick: rebootTick, rebootsSettled } = await import('./rebootScheduler.ts'));
  const { encryptSecret } = await import('./utils/secrets.ts');
  const { default: vms } = await import('./routes/vms.ts');
  discord = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => { posts.push(JSON.parse(body).embeds[0]); res.writeHead(204).end(); });
  });
  await new Promise<void>((resolve) => { discord.listen(0, '127.0.0.1', resolve); });
  const { db } = testDb;
  await db.insert(pveHosts).values({ id: 1, name: 'pve', host: 'pve.invalid', token_id: 'root@pam!t', token_secret: encryptSecret('s') as string, verify_tls: true });
  await db.insert(notificationWebhooks).values([
    { name: '#alarms', url: encryptSecret(`http://127.0.0.1:${(discord.address() as AddressInfo).port}/x`) as string, event_types: ['vm.alarm'], enabled: true },
    { name: '#other', url: encryptSecret('http://127.0.0.1:1/x') as string, event_types: ['backup.failed'], enabled: true },
  ]);
  // Port 1 refuses, so mail stays in the queue where the test can read it.
  await db.insert(mailConfig).values({ enabled: true, host: '127.0.0.1', port: 1, from_address: 'portal@example.com' });
  for (const [name, extra] of [['owner', {}], ['other', { is_admin: true }], ['viewer', { see_all_vms: true }], ['operator', { can_operate_all_vms: true }]] as const) {
    const [row] = await db.insert(users).values({ username: `al-${name}`, password: 'x', ...extra }).returning({ id: users.id });
    ids[name] = row!.id;
    await db.insert(userEmails).values({ user_id: row!.id, address: `${name}@example.com`, verified_at: new Date() });
  }
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { ...session, username: 'x' } as any; next(); });
  app.use('/vms', vms);
});
after(async () => {
  await monitor.stopAlarmMonitor();
  await (await import('./utils/mail.ts')).stopMailDelivery();
  discord.close();
  await closeDb();
  await testDb.drop();
});

beforeEach(async (t) => {
  vm = { vmid: 100, node: 'pve1', type: 'qemu', name: 'web-01', status: 'running', uptime: 5000, cpu: 0.1, mem: 1, maxmem: 10 };
  disks = [{ mountpoint: '/', name: 'sda1', type: 'ext4', 'used-bytes': 20, 'total-bytes': 100 }, { mountpoint: '/srv', name: 'sdb1', type: 'ext4', 'used-bytes': 50, 'total-bytes': 100 }];
  agentAsked = 0;
  posts.length = 0;
  session = { userId: ids.owner!, isAdmin: false };
  const { db } = testDb;
  for (const table of [vmAlarms, mailOutbox, vmAssignments, vmReboots]) await db.delete(table);
  await db.insert(vmAssignments).values({ user_id: ids.owner!, node: NODE, vmid: 100 });
  await db.update(users).set({ notify_opt_out: false });
  await db.update(userEmails).set({ topics: {} });
  clock += 24 * 3_600_000;
  const realNow = Date.now;
  (t as any).mock.method(Date, 'now', () => realNow() + clock);
  (t as any).mock.method(https, 'request', (url: URL, options: https.RequestOptions, callback: (res: any) => void) => {
    const req = new EventEmitter() as any;
    Object.assign(req, { setTimeout() {}, write() {}, destroy(err: Error) { req.emit('error', err); } });
    req.end = () => setImmediate(() => {
      const res = new EventEmitter() as any;
      let data: unknown = null;
      res.statusCode = 200;
      if (url.pathname.endsWith('/cluster/resources')) data = [vm];
      else if (url.pathname.endsWith('/agent/get-fsinfo')) { agentAsked += 1; if (disks) data = { result: disks }; else res.statusCode = 500; }
      else if (url.pathname.endsWith('/status/current')) data = { status: vm.status };
      else if (url.pathname.includes('/tasks/')) data = { status: 'stopped', exitstatus: 'VM quit/powerdown failed' };
      else if (options.method === 'POST') data = 'UPID:pve1:x';
      callback(res);
      res.emit('data', JSON.stringify({ data }));
      res.emit('end');
    });
    return req;
  });
});

const set = async (body: object) => {
  const res = await request(app).post(base).send({ byMail: true, ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.alarm;
};
/** Some minutes pass, then the monitor looks. */
const look = async (minutes = 1) => { clock += minutes * 60_000; await monitor.runAlarmTick(); };
const mails = async (user = 'owner') => (await testDb.db.select().from(mailOutbox).where(eq(mailOutbox.user_id, ids[user]!)).orderBy(mailOutbox.id)).map((row) => row.subject.replace('[Homelabrrr] ', ''));
const discordTitles = async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); return posts.map((post) => post.title); };
const list = async () => (await request(app).get(base)).body;

test('a disk that fills up is told once by mail, and again when there is room', async () => {
  await set({ kind: 'disk', threshold: 85 });
  await look();
  assert.deepEqual(await mails(), []);
  assert.deepEqual((await list()).alarms[0], { ...(await list()).alarms[0], percent: 50, firing: false, note: '' });
  disks![1]['used-bytes'] = 91;
  await look(2); // disks are asked for every five minutes
  assert.equal(agentAsked, 1);
  await look(4);
  await look(6);
  assert.deepEqual(await mails(), ['web-01: Disk /srv is at 91%']);
  assert.equal((await list()).alarms[0].firing, true);
  disks![1]['used-bytes'] = 60;
  await look(6);
  assert.deepEqual(await mails(), ['web-01: Disk /srv is at 91%', 'web-01: Disk /srv is back to 60%']);
  assert.deepEqual(await discordTitles(), []); // only where it was asked for
  const [first] = await testDb.db.select().from(mailOutbox);
  assert.match(first!.text, /The limit you set is 85%/);
  assert.match(first!.text, /https:\/\/portal\.example\.com\/vm\/1~pve1\/100\/alarms/);
});

test('Discord gets the VM and what happened, but not whose it is, and respects the opt-out', async () => {
  await set({ kind: 'stopped', byMail: false, byDiscord: true });
  await look();
  Object.assign(vm, { status: 'stopped', uptime: 0 });
  await look();
  await look();
  assert.deepEqual(await discordTitles(), ['web-01 was stopped']);
  assert.doesNotMatch(JSON.stringify(posts), /al-owner|owner@/);
  assert.deepEqual(await mails(), []);

  await testDb.db.update(users).set({ notify_opt_out: true }).where(eq(users.id, ids.owner!));
  Object.assign(vm, { status: 'running', uptime: 5 });
  await look();
  Object.assign(vm, { status: 'stopped', uptime: 0 });
  await look();
  await look();
  assert.equal((await discordTitles()).length, 1);
  assert.equal((await list()).channels.discord.optedOut, true);
});

test('each power alarm hears only its own event', async () => {
  for (const kind of ['stopped', 'started', 'rebooted']) await set({ kind });
  await look();
  vm.uptime = 20; // restarted between two looks
  await look();
  Object.assign(vm, { status: 'stopped', uptime: 0 });
  await look();
  await look();
  Object.assign(vm, { status: 'running', uptime: 10 });
  await look();
  assert.deepEqual(await mails(), ['web-01 was rebooted', 'web-01 was stopped', 'web-01 was started']);
});

test('memory and processor need time above the limit, and a stop starts over', async () => {
  await set({ kind: 'cpu', threshold: 90, minutes: 5 });
  await set({ kind: 'memory', threshold: 80, minutes: 1 });
  Object.assign(vm, { cpu: 0.95, mem: 9 });
  await look();
  await look(2);
  assert.deepEqual(await mails(), ['web-01: Memory is at 90%']);
  vm.status = 'stopped';
  await look();
  vm.status = 'running';
  await look(3);
  assert.equal((await mails()).length, 1);
  await look(6);
  assert.ok((await mails()).includes('web-01: Processor is at 95%'));
});

test('why a disk is not watched is shown, and it recovers by itself', async () => {
  await set({ kind: 'disk', threshold: 85, mountpoint: '/data' });
  await look();
  assert.equal((await list()).alarms[0].note, 'missing');
  disks = null;
  await look(6);
  assert.equal((await list()).alarms[0].note, 'agent');
  disks = [{ mountpoint: '/data', name: 'sdc', type: 'xfs', 'used-bytes': 99, 'total-bytes': 100 }];
  await look(6);
  assert.deepEqual([(await list()).alarms[0].note, await mails()], ['', ['web-01: Disk /data is at 99%']]);
  // A container has no agent; the host knows its disk.
  Object.assign(vm, { type: 'lxc', disk: 10, maxdisk: 100 });
  await set({ kind: 'disk', threshold: 5 });
  await look(6);
  assert.ok((await mails()).includes('web-01: Disk / is at 10%'));
});

test('alarms are personal, need the VM, and stop with the assignment', async () => {
  const alarm = await set({ kind: 'cpu', threshold: 50, minutes: 1 });
  // Not even an administrator sees or changes somebody else's.
  session = { userId: ids.other!, isAdmin: true };
  assert.deepEqual((await list()).alarms, []);
  assert.equal((await request(app).put(`${base}/${alarm.id}`).send({ kind: 'stopped', byMail: true })).status, 404);
  assert.equal((await request(app).delete(`${base}/${alarm.id}`)).status, 404);
  assert.equal((await request(app).post(`${base}/${alarm.id}/test`)).status, 404);
  for (const who of ['viewer', 'operator']) {
    session = { userId: ids[who]!, isAdmin: false };
    assert.equal((await list()).canEdit, false);
    assert.equal((await request(app).post(base).send({ kind: 'stopped', byMail: true })).status, 403);
  }
  vm.cpu = 0.9;
  await testDb.db.delete(vmAssignments).where(eq(vmAssignments.user_id, ids.owner!));
  await look();
  await look(5);
  assert.deepEqual(await mails(), []);
  // The settings can still be removed.
  session.userId = ids.owner!;
  assert.equal((await request(app).delete(`${base}/${alarm.id}`)).status, 200);
});

test('changing an alarm starts it afresh, and a test reaches the chosen channels', async () => {
  const alarm = await set({ kind: 'cpu', threshold: 50, minutes: 1 });
  vm.cpu = 0.9;
  await look();
  await look(2);
  assert.equal((await list()).alarms[0].firing, true);
  const changed = await request(app).put(`${base}/${alarm.id}`).send({ kind: 'cpu', threshold: 95, minutes: 1, byMail: true, byDiscord: true });
  assert.deepEqual([changed.body.alarm.firing, changed.body.alarm.threshold], [false, 95]);
  assert.equal((await request(app).post(`${base}/${alarm.id}/test`).send({ name: 'pwned' })).status, 200);
  assert.deepEqual(await discordTitles(), ['Test of an alarm on web-01']);
  assert.equal((await mails()).at(-1), 'Test of an alarm on web-01');
  assert.equal((await request(app).post(base).send({ kind: 'cpu', threshold: 500, byMail: true })).status, 400);
});

test('the page learns whether a channel works at all', async () => {
  assert.deepEqual((await list()).channels, { mail: 'ready', discord: { names: ['#alarms'], optedOut: false } });
  await testDb.db.update(userEmails).set({ topics: { alarms: false } }).where(eq(userEmails.user_id, ids.owner!));
  assert.equal((await list()).channels.mail, 'off');
  await set({ kind: 'started' });
  await look();
  Object.assign(vm, { status: 'stopped' });
  await look(); await look();
  vm.status = 'running';
  await look();
  assert.deepEqual(await mails(), []);
});

test('a planned reboot that failed or was skipped is told to those who watch reboots', async () => {
  await set({ kind: 'rebooted' });
  await testDb.db.insert(vmReboots).values([
    { node: NODE, vmid: 100, next_run_at: new Date(Date.now() - 60_000) }, { node: NODE, vmid: 100, next_run_at: new Date(Date.now() - 3_600_000) },
  ]);
  await rebootTick();
  await rebootsSettled();
  assert.deepEqual((await mails()).sort(), ['web-01: the planned reboot failed', 'web-01: the planned reboot was skipped']);
});
