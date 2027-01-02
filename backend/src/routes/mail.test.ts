// Mail from settings to mailbox: who may set it up, whose address is trusted,
// who gets which message, and what happens when the server does not cooperate.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { startSmtpServer } from '../testUtils/smtpServer.ts';
import { mailConfig, mailOutbox, pveHosts, userEmails, users, vmAssignments } from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let mail: typeof import('../utils/mail.ts');
let notify: typeof import('../utils/notify.ts').notify;
let enterMaintenance: typeof import('../utils/nodeMaintenance.ts').enterMaintenance;
let smtp: Awaited<ReturnType<typeof startSmtpServer>>;
let app: express.Express;
let session: { userId: number; isAdmin: boolean };
let apiToken: object | undefined;
const ids: Record<string, number> = {};

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  process.env.ALLOW_INSECURE_UPSTREAM_TLS = 'true'; // the test certificate is self-signed
  process.env.PORTAL_BASE_URL = 'https://portal.example.com';
  ({ closeDb } = await import('../db/client.ts'));
  mail = await import('../utils/mail.ts');
  ({ notify } = await import('../utils/notify.ts'));
  ({ enterMaintenance } = await import('../utils/nodeMaintenance.ts'));
  const { default: notifications } = await import('./notifications.ts');
  smtp = await startSmtpServer();
  app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.session = { ...session, username: 'x' }; req.apiToken = apiToken; next(); });
  app.use('/notifications', notifications);
  app.use('/portal', (await import('./portal.ts')).default);
});
after(async () => { await mail.stopMailDelivery(); await smtp.close(); await closeDb(); await testDb.drop(); });

async function person(name: string, { admin = false, topics = {}, address = `${name}@example.com` as string | null } = {}) {
  const [row] = await testDb.db.insert(users).values({ username: name, password: 'x', is_admin: admin }).returning({ id: users.id });
  ids[name] = row!.id;
  if (address) await testDb.db.insert(userEmails).values({ user_id: row!.id, address, verified_at: new Date(), topics });
}
const as = (name: string, isAdmin = false) => { session = { userId: ids[name]!, isAdmin }; };
const settings = (extra = {}) => ({ enabled: true, host: '127.0.0.1', port: smtp.port, security: 'starttls', username: 'relay@example.com', password: 'secret', fromAddress: 'portal@example.com', ...extra });

beforeEach(async () => {
  await testDb.db.delete(mailOutbox);
  await testDb.db.delete(users);
  smtp.mails.length = 0;
  smtp.state.refuse = '';
  apiToken = undefined;
  await testDb.db.delete(mailConfig);
  await mail.saveMailConfig(settings());
  await person('admin', { admin: true });
  await person('owner');
  await person('all', { topics: { announcements: true, activity: true } });
  await person('none', { topics: { maintenance: false, critical: false } });
  await person('unconfirmed', { address: null });
});
const delivered = async () => { await mail.deliverMail(); return smtp.mails.map((m) => m.to[0]!.split('@')[0]!).sort(); };

test('maintenance reaches everyone who did not switch it off; other news only those who asked', async () => {
  await notify('notice.published', { domain: 'Network work <tonight>', status: 'maintenance', detail: 'From 22:00.\nExpect short breaks.', url: 'https://portal.example.com/welcome' });
  assert.deepEqual(await delivered(), ['admin', 'all', 'owner']);
  const [first] = smtp.mails;
  assert.equal(first!.encrypted, true);
  assert.equal(first!.login, 'relay@example.com');
  assert.match(first!.raw, /^From: Homelabrrr <portal@example\.com>\r$/m);
  assert.match(first!.raw, /^Auto-Submitted: auto-generated\r$/m);
  assert.match(first!.text, /Subject: \[Homelabrrr\] Network work <tonight>/);
  assert.match(first!.text, /Expect short breaks\./);
  assert.match(first!.text, /Network work &#60;tonight&#62;<\/h1>/);
  assert.match(first!.text, /"Maintenance" is on.*https:\/\/portal\.example\.com\/account\/notifications/s);
  smtp.mails.length = 0;
  await notify('notice.published', { domain: 'New templates', status: 'info' });
  assert.deepEqual(await delivered(), ['all']);
});

test('preview and delivery use the same portal and email formatting, only publishing sends', async () => {
  const title = '**VM news** <today>';
  const body = `### ⚡ Power management

Open the **Power** tab to configure your VM.

- Start with the host
- Schedule a reboot

[Notification settings](https://example.com/account/notifications)`;
  const draft = { title, body, level: 'info' };
  const path = '/portal/notices';
  as('owner');
  await request(app).post(path + '/preview').send(draft).expect(403);
  as('admin', true);
  const { body: preview } = await request(app).post(path + '/preview').send(draft).expect(200);
  assert.equal(preview.title, title);
  assert.equal(preview.mail.subject, `[Homelabrrr] ${title}`);
  assert.match(preview.mail.html, /\*\*VM news\*\* &#60;today&#62;<\/h1>/);
  assert.match(preview.bodyHtml, /<h3>⚡ Power management<\/h3>/);
  assert.match(preview.bodyHtml, /Open the <strong>Power<\/strong> tab/);
  assert.match(preview.bodyHtml, /<ul>\s*<li>Start with the host<\/li>\s*<li>Schedule a reboot<\/li>/);
  assert.ok(preview.bodyHtml.includes('<a href="https://example.com/account/notifications">Notification settings</a>'));
  // Email has inline styles for clients that strip stylesheets.
  assert.ok(preview.mail.html.replaceAll(/ style="[^"]*"/g, '').includes(preview.bodyHtml));
  assert.ok(preview.mail.text.includes(`⚡ Power management

Open the Power tab to configure your VM.

• Start with the host
• Schedule a reboot

Notification settings (https://example.com/account/notifications)`));
  assert.deepEqual((await request(app).get(path).expect(200)).body, []);
  assert.deepEqual(await delivered(), []);

  const { body: notice } = await request(app).post(path).send(draft).expect(200);
  assert.deepEqual(await delivered(), ['all']);
  const message = smtp.mails[0]!.text.replaceAll('\r\n', '\n');
  assert.ok(message.includes(preview.mail.text));
  assert.ok(message.includes(preview.mail.html));
  as('owner');
  const [published] = (await request(app).get(path).expect(200)).body;
  assert.equal(published.body, body);
  assert.equal(published.bodyHtml, preview.bodyHtml);

  as('admin', true);
  smtp.mails.length = 0;
  await request(app).put(`${path}/${notice.id}`).send({ body: 'Now **updated**' }).expect(200);
  assert.match((await request(app).get(path).expect(200)).body[0].bodyHtml, /<strong>updated<\/strong>/);
  assert.deepEqual(await delivered(), []);
  assert.equal((await testDb.db.select().from(mailOutbox)).length, 1);
});

test('unsafe markup is inert in the portal, preview and delivered email', async () => {
  as('admin', true);
  const draft = {
    title: 'Links',
    body: '<img src=x onerror=alert(1)> [script](JaVaScRiPt:alert(1)) [data](data:text/html,test) [file](file:///a)',
  };
  const { body: preview } = await request(app).post('/portal/notices/preview').send(draft).expect(200);
  for (const html of [preview.bodyHtml, preview.mail.html]) {
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; script data file/);
    assert.doesNotMatch(html, /<img|javascript:|data:text|file:/i);
  }
  assert.doesNotMatch(preview.mail.text, /javascript:|data:text|file:/i);
  await request(app).post('/portal/notices').send(draft).expect(200);
  assert.deepEqual(await delivered(), ['all']);
  assert.ok(smtp.mails[0]!.text.replaceAll('\r\n', '\n').includes(preview.mail.html));
});

test('transactional mail keeps Markdown as ordinary text', () => {
  const body = '**123456**\n[confirm](https://example.com)';
  const message = mail.render({ title: 'Code', body, reason: 'You requested a code.', settings: false });
  assert.ok(message.text.includes(body));
  assert.ok(message.html.includes(body.replace('\n', '<br>')));
});

test('putting a node in maintenance sends one mail, correcting it none', async () => {
  await enterMaintenance({ node: '1~pve1', reason: 'New disks' });
  await enterMaintenance({ node: '1~pve1', reason: 'New disks and memory' });
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.deepEqual(await delivered(), ['admin', 'all', 'owner']);
  assert.match(smtp.mails[0]!.text, /Node maintenance — pve1/);
});

test('what happens to a VM is told to its owner only, and good news only on request', async () => {
  await notify('backup.failed', { vm: 'web-01', ownerUserId: ids.owner, status: 'failed', detail: 'disk full' });
  assert.deepEqual(await delivered(), ['owner']);
  smtp.mails.length = 0;
  await notify('backup.created', { vm: 'web-01', ownerUserId: ids.owner });
  await notify('backup.created', { vm: 'web-02', ownerUserId: ids.all });
  assert.deepEqual(await delivered(), ['all']);
  smtp.mails.length = 0;
  // The portal's own backup has no owner: administrators.
  await notify('backup.failed', { domain: 'Portal database', url: 'https://portal.example.com/admin/operations' });
  assert.deepEqual(await delivered(), ['admin']);
});

test('a host that is down concerns those with a VM on it', async () => {
  await testDb.db.insert(vmAssignments).values([{ user_id: ids.owner!, node: '7~pve1', vmid: 100 }, { user_id: ids.all!, node: '71~pve1', vmid: 101 }]);
  await notify('node.unreachable', { domain: 'pve', hostId: 7 });
  assert.deepEqual(await delivered(), ['admin', 'owner']);
  // One node of a cluster only concerns the people on that node.
  smtp.mails.length = 0;
  await notify('node.unreachable', { domain: 'pve / pve2', hostId: 7, nodeName: 'pve2' });
  assert.deepEqual(await delivered(), ['admin']);
  smtp.mails.length = 0;
  await notify('node.recovered', { domain: 'pve / pve1', hostId: 7, nodeName: 'pve1' });
  assert.deepEqual(await delivered(), ['admin', 'owner']);
});

test('assignments from before hosts had numbers count too', async () => {
  const host = (id: number) => ({ id, name: `h${id}`, host: `h${id}.invalid`, token_id: 't', token_secret: 's' });
  await testDb.db.insert(vmAssignments).values([{ user_id: ids.owner!, node: 'pve1', vmid: 100 }, { user_id: ids.all!, node: 'pve9', vmid: 101 }]);
  await testDb.db.insert(pveHosts).values(host(7));
  try {
    // With one host there is no doubt where they are.
    await notify('node.unreachable', { domain: 'pve', hostId: 7 });
    assert.deepEqual(await delivered(), ['admin', 'all', 'owner']);
    // With more, the names of the host's nodes decide.
    smtp.mails.length = 0;
    await testDb.db.insert(pveHosts).values(host(8));
    await notify('node.unreachable', { domain: 'pve', hostId: 7, hostNodes: ['pve1', 'pve2'] });
    assert.deepEqual(await delivered(), ['admin', 'owner']);
  } finally { await testDb.db.delete(pveHosts); }
});

test('switching something off also stops mail about it that is still waiting', async () => {
  smtp.state.refuse = 'busy';
  await notify('backup.failed', { vm: 'web-01', ownerUserId: ids.owner });
  await notify('notice.published', { domain: 'Work', status: 'maintenance' });
  await mail.deliverMail();
  smtp.state.refuse = '';
  as('owner');
  await request(app).put('/notifications/preferences').send({ topics: { critical: false } });
  await testDb.db.update(mailOutbox).set({ next_attempt_at: new Date() });
  await mail.deliverMail();
  assert.deepEqual(smtp.mails.filter((m) => m.to[0] === 'owner@example.com').map((m) => m.text.match(/Subject: (.*)\r/)![1]), ['[Homelabrrr] Work']);
  assert.equal((await testDb.db.select().from(mailOutbox).where(eq(mailOutbox.status, 'queued'))).length, 0);
});

test('a lockout is told to the account and administrators, without admin links or invented names', async () => {
  await notify('security.lockout', { domain: 'owner', accountUserId: ids.owner, status: 'locked out', url: 'https://portal.example.com/admin/audit-log' });
  assert.deepEqual(await delivered(), ['admin', 'owner']);
  const of = (name: string) => smtp.mails.find((m) => m.to[0] === `${name}@example.com`)!.text;
  assert.match(of('admin'), /admin\/audit-log/);
  assert.doesNotMatch(of('owner'), /admin\/audit-log/);
  smtp.mails.length = 0;
  await notify('security.lockout', { domain: 'nobody', status: 'locked out' });
  assert.deepEqual(await delivered(), []);
});

test('mail waits for a server that is busy, and gives up on an address that is refused', async () => {
  smtp.state.refuse = 'busy';
  await notify('backup.failed', { vm: 'web-01', ownerUserId: ids.owner });
  await mail.deliverMail();
  let [row] = await testDb.db.select().from(mailOutbox);
  assert.deepEqual([row!.status, row!.attempts], ['queued', 1]);
  assert.match(row!.last_error, /451/);
  smtp.state.refuse = '';
  assert.deepEqual(await delivered(), []); // not before its next turn
  await testDb.db.update(mailOutbox).set({ next_attempt_at: new Date() });
  assert.deepEqual(await delivered(), ['owner']);
  [row] = await testDb.db.select().from(mailOutbox);
  assert.deepEqual([row!.status, row!.text], ['sent', '']);

  smtp.state.refuse = 'rcpt';
  await testDb.db.delete(mailOutbox);
  await notify('backup.failed', { vm: 'web-01', ownerUserId: ids.owner });
  await mail.deliverMail();
  [row] = await testDb.db.select().from(mailOutbox);
  assert.equal(row!.status, 'failed');
});

test('one noisy thing is limited without silencing another', async () => {
  for (let i = 0; i < 25; i += 1) await notify('backup.failed', { vm: `vm-${i}`, ownerUserId: ids.owner });
  await notify('node.unreachable', { domain: 'pve', hostId: 7 });
  await testDb.db.insert(vmAssignments).values({ user_id: ids.owner!, node: '7~pve1', vmid: 100 });
  await notify('node.unreachable', { domain: 'pve', hostId: 7 });
  const rows = await testDb.db.select().from(mailOutbox).where(eq(mailOutbox.user_id, ids.owner!));
  assert.equal(rows.filter((r) => r.kind === 'backup.failed').length, 20);
  assert.equal(rows.filter((r) => r.kind === 'node.unreachable').length, 1);
});

test('nothing is queued while mail is off, and no password crosses an unencrypted line', async (t) => {
  await mail.saveMailConfig({ enabled: false });
  await notify('backup.failed', { vm: 'web-01', ownerUserId: ids.owner });
  assert.equal((await testDb.db.select().from(mailOutbox)).length, 0);

  const plain = await startSmtpServer({ mode: 'plain' });
  t.after(() => plain.close());
  as('admin', true);
  await mail.saveMailConfig(settings({ port: plain.port }));
  const refused = await request(app).post('/notifications/mail/test').send({ to: 'me@example.com' });
  assert.equal(refused.status, 502);
  assert.equal(plain.mails.length, 0);

  const direct = await startSmtpServer({ mode: 'tls' });
  t.after(() => direct.close());
  await mail.saveMailConfig(settings({ port: direct.port, security: 'tls' }));
  assert.equal((await request(app).post('/notifications/mail/test').send({ to: 'me@example.com' })).status, 200);
  assert.deepEqual(direct.mails[0]!.to, ['me@example.com']);
  // Without the exception for self-signed certificates, this server is not trusted.
  process.env.ALLOW_INSECURE_UPSTREAM_TLS = 'false';
  assert.equal((await request(app).post('/notifications/mail/test').send({ to: 'me@example.com' })).status, 502);
  process.env.ALLOW_INSECURE_UPSTREAM_TLS = 'true';
});

test('the server settings are for administrators, and the password never comes back or leaves for another server', async () => {
  as('owner');
  for (const res of [await request(app).get('/notifications/mail'), await request(app).put('/notifications/mail').send({}), await request(app).post('/notifications/mail/test').send({})]) assert.equal(res.status, 403);
  as('admin', true);
  const shown = await request(app).get('/notifications/mail');
  assert.equal(shown.body.hasPassword, true);
  assert.doesNotMatch(JSON.stringify(shown.body), /secret|enc:v2/);
  const [stored] = await testDb.db.select().from(mailConfig);
  assert.match(stored!.password, /^enc:v2:/);

  assert.equal((await request(app).put('/notifications/mail').send({ fromName: 'Lab' })).status, 200);
  const moved = await request(app).put('/notifications/mail').send({ host: 'evil.example.com' });
  assert.equal(moved.status, 400);
  assert.match(moved.body.error, /password again/);
  for (const [bad, message] of [[{ port: 0 }, /port/], [{ security: 'none' }, /STARTTLS/], [{ fromAddress: 'x' }, /sender/], [{ host: 'a b' }, /server name/], [{ fromName: 'a\r\nBcc: b' }, /sender name/]] as const) {
    const res = await request(app).put('/notifications/mail').send(bad);
    assert.equal(res.status, 400);
    assert.match(res.body.error, message);
  }
  apiToken = { id: 1, scopes: new Set(['admin']) };
  assert.equal((await request(app).put('/notifications/mail').send({ enabled: false })).status, 403);
});

test('an address counts only after its code was typed in', async () => {
  as('unconfirmed');
  const post = (path: string, body: object) => request(app).post(`/notifications/mail/address${path}`).send(body);
  for (const address of ['nope', 'a@b', 'a@example.com, b@example.com', 'a@example.com\r\nBcc: b@example.com', 'Me <a@example.com>']) {
    assert.equal((await post('', { address })).status, 400, address);
  }
});

test('confirming, changing and removing an address', async () => {
  await person('newcomer', { address: null });
  as('newcomer');
  const post = (path: string, body: object) => request(app).post(`/notifications/mail/address${path}`).send(body);
  const code = () => smtp.mails.at(-1)!.text.match(/Subject: \[Homelabrrr\] (\d{6}) is your code/)![1]!;
  const sent = await post('', { address: 'new@example.com' });
  assert.deepEqual([sent.body.mail.address, sent.body.mail.pending], [null, 'new@example.com']);
  const right = code();
  assert.match(smtp.mails.at(-1)!.text, />Homelabrrr<\/td>/);
  assert.doesNotMatch(smtp.mails.at(-1)!.text, /notification settings/);
  // Until it is confirmed, the code is all it gets.
  await notify('notice.published', { domain: 'Work', status: 'maintenance' });
  await mail.deliverMail();
  assert.equal(smtp.mails.filter((m) => m.to[0] === 'new@example.com').length, 1);

  const wrong = right === '000000' ? '000001' : '000000';
  assert.match((await post('/confirm', { code: wrong })).body.error, /Try again/);
  const done = await post('/confirm', { code: ` ${right.slice(0, 3)} ${right.slice(3)} ` });
  assert.deepEqual([done.status, done.body.mail.address, done.body.mail.pending], [200, 'new@example.com', null]);
  assert.equal((await post('/confirm', { code: right })).status, 400); // works once

  // Guessing ends after five tries, even with the right code; the old address stays.
  await post('', { address: 'other@example.com' });
  const second = code();
  for (let i = 0; i < 5; i += 1) assert.equal((await post('/confirm', { code: second === '000000' ? '000001' : '000000' })).status, 400);
  assert.match((await post('/confirm', { code: second })).body.error, /expired/);
  assert.equal((await request(app).get('/notifications/preferences')).body.mail.address, 'new@example.com');

  const choices = await request(app).put('/notifications/preferences').send({ topics: { activity: true, critical: false, bogus: true, maintenance: 'no' } });
  assert.deepEqual(choices.body.mail.topics, { maintenance: true, critical: false, alarms: true, requests: true, announcements: false, activity: true });
  assert.equal(choices.body.optOut, false);
  const removed = await request(app).delete('/notifications/mail/address');
  assert.deepEqual([removed.body.mail.address, removed.body.mail.topics.activity], [null, true]);

  apiToken = { id: 1, scopes: new Set(['admin']) };
  assert.equal((await post('', { address: 'token@example.com' })).status, 403);
});

test('codes are not a way to flood somebody', async () => {
  await person('flooder', { address: null });
  as('flooder');
  const results = [];
  for (let i = 0; i < 7; i += 1) results.push((await request(app).post('/notifications/mail/address').send({ address: 'victim@example.com' })).status);
  assert.deepEqual(results, [200, 200, 200, 200, 200, 429, 429]);
});
