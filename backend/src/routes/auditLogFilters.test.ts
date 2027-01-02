// GET /api/admin/audit-log filters, the distinct action list and the CSV export (#282).
// Run with:  node --test src/routes/auditLogFilters.test.ts   (from backend/)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users, auditLog } from '../db/schema/index.ts';

let testDb: TestDatabase;
let closeDb: (() => Promise<void>) | undefined;
let app: express.Express;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= '55'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  const [admin] = await testDb.db.insert(users).values({ username: 'audit-admin', password: 'x', is_admin: true }).returning({ id: users.id });
  await testDb.db.insert(auditLog).values([
    { username: 'alice', action: 'login', target: '', created_at: new Date('2026-10-01T08:00:00Z') },
    { username: 'alice', action: 'vm_action', target: '1~pve/100', created_at: new Date('2026-10-02T23:59:00Z') },
    { username: 'bob', action: 'login_failed', target: '', detail: '=HYPERLINK("x")', created_at: new Date('2026-10-03T00:00:00Z') },
  ]);
  const adminRouter = (await import('./admin.ts')).default;
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { userId: admin.id, username: 'audit-admin', isAdmin: true, reauthenticatedAt: Date.now() } as never;
    next();
  });
  app.use('/', adminRouter);
});

after(async () => {
  await closeDb?.();
  await testDb.drop();
});

const actionsOf = (res) => res.body.rows.map((r) => r.action).sort();

test('user and date filters combine; `to` includes its whole day', async () => {
  assert.deepEqual(actionsOf(await request(app).get('/audit-log').query({ user: 'alice' })), ['login', 'vm_action']);
  assert.deepEqual(actionsOf(await request(app).get('/audit-log').query({ from: '2026-10-02', to: '2026-10-02' })), ['vm_action']);
  assert.deepEqual(actionsOf(await request(app).get('/audit-log').query({ from: '2026-10-02' })), ['login_failed', 'vm_action']);
  assert.deepEqual(actionsOf(await request(app).get('/audit-log').query({ user: 'alice', to: '2026-10-01' })), ['login']);
});

test('malformed dates are rejected', async () => {
  for (const bad of ['yesterday', '2026-13-45', '2026-02-30', '2026-04-31', '2025-02-29', '2026-10-1', "2026-10-01' OR 1=1"]) {
    const res = await request(app).get('/audit-log').query({ from: bad });
    assert.equal(res.status, 400, bad);
  }
});

test('the action list comes from the recorded actions', async () => {
  const res = await request(app).get('/audit-log/actions');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, ['login', 'login_failed', 'vm_action']);
});

test('CSV export applies the filters, neutralises formulas and is itself audited', async () => {
  const res = await request(app).get('/audit-log.csv').query({ user: 'bob' });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/csv/);
  const lines = res.text.trim().split('\r\n');
  assert.equal(lines[0], 'time,user,action,target,detail,ip,outcome,request_id');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^2026-10-03T00:00:00\.000Z,bob,login_failed,,"'=HYPERLINK\(""x""\)",/);
  const [exportRow] = await testDb.db.select().from(auditLog).where(eq(auditLog.action, 'admin_export_audit_log'));
  assert.equal(exportRow.detail, '1 row(s)');
});

test('technical rows are left out only when asked, in the list and in the export', async () => {
  await testDb.db.insert(auditLog).values([
    { username: 'Maja', action: 'vm_hardware_change', target: '1~pve/104', detail: 'cores=2', created_at: new Date('2026-09-01T10:00:00Z') },
    { username: 'Maja', action: 'api_mutation', target: '/api/vms/1~pve/104/hardware', detail: 'method=PUT; status=200', created_at: new Date('2026-09-01T10:00:01Z') },
    { username: 'maja (token: backup)', action: 'vm_action', target: '1~pve/1041', detail: 'start', created_at: new Date('2026-09-02T10:00:00Z') },
    { username: 'maja_x', action: 'vm_ip_record_changed', target: '1~pve104/200/net0', detail: '', created_at: new Date('2026-09-02T22:30:00Z') },
    { username: 'owner', action: 'admin_assign_vm', target: 'maja', detail: '1~pve/104', created_at: new Date('2026-09-03T10:00:00Z') },
    { username: 'owner', action: 'vm_set_ip_reservation', target: '1~pve/104/net0', detail: 'edge-fw:192.0.2.10', created_at: new Date('2026-09-04T10:00:00Z') },
  ]);
  const actions = async (query) => actionsOf(await request(app).get('/audit-log').query({ to: '2026-09-30', ...query }));
  const all = ['admin_assign_vm', 'api_mutation', 'vm_action', 'vm_hardware_change', 'vm_ip_record_changed', 'vm_set_ip_reservation'];
  assert.deepEqual(await actions({}), all, 'a script that does not ask still gets everything');
  assert.deepEqual(await actions({ technical: 'false' }), all.filter((a) => a !== 'api_mutation'));
  assert.deepEqual(await actions({ technical: 'false', action: 'api_mutation' }), ['api_mutation'], 'choosing the action shows it');

  const csv = async (query) => (await request(app).get('/audit-log.csv').query({ to: '2026-09-30', ...query })).text;
  assert.match(await csv({}), /api_mutation/);
  assert.doesNotMatch(await csv({ technical: 'false' }), /api_mutation/);
  assert.equal((await csv({ technical: 'false', about: '104', user: 'MAJA' })).trim().split('\r\n').length, 2);
});

test('the user filter ignores case and includes that person\'s API tokens', async () => {
  const actions = async (user) => actionsOf(await request(app).get('/audit-log').query({ to: '2026-09-30', technical: 'false', user }));
  assert.deepEqual(await actions('maja'), ['vm_action', 'vm_hardware_change']);
  assert.deepEqual(await actions(' MAJA '), ['vm_action', 'vm_hardware_change']);
  assert.deepEqual(await actions('maj'), []);
  assert.deepEqual(await actions('maja_'), [], '_ is not a wildcard');
});

test('the target filter finds a VM by its number and other targets by part of their text', async () => {
  const actions = async (about) => actionsOf(await request(app).get('/audit-log').query({ to: '2026-09-30', technical: 'false', about }));
  assert.deepEqual(await actions('104'), ['admin_assign_vm', 'vm_hardware_change', 'vm_set_ip_reservation']);
  assert.deepEqual(await actions('1041'), ['vm_action']);
  assert.deepEqual(await actions('EDGE-fw'), ['vm_set_ip_reservation']);
  assert.deepEqual(await actions('Maja'), ['admin_assign_vm']);
  assert.deepEqual(await actions('%'), []);
});

test('from and to may be instants, so a reader\'s own day can be asked for', async () => {
  const actions = async (query) => actionsOf(await request(app).get('/audit-log').query({ technical: 'false', ...query }));
  // 3 September in Copenhagen, two hours ahead of UTC.
  assert.deepEqual(await actions({ from: '2026-09-02T22:00:00.000Z', to: '2026-09-03T22:00:00.000Z' }), ['admin_assign_vm', 'vm_ip_record_changed']);
  for (const bad of ['2026-02-30T00:00:00.000Z', '2026-09-02T25:00:00.000Z', '2026-09-02T22:00:00']) {
    assert.equal((await request(app).get('/audit-log').query({ from: bad })).status, 400, bad);
  }
});

test('the export is marked truncated only when more rows than the cap match', async () => {
  const insert = (n: number) => testDb.db.execute(sql`
    INSERT INTO audit_log (username, action, target, created_at)
    SELECT 'bulk', 'bulk_action', '', now() FROM generate_series(1, ${n})`);
  const lastExport = async () => (await testDb.db.select().from(auditLog)
    .where(eq(auditLog.action, 'admin_export_audit_log')).orderBy(sql`id DESC`).limit(1))[0].detail;
  await insert(50_000);
  const exact = await request(app).get('/audit-log.csv').query({ user: 'bulk' });
  assert.equal(exact.text.trim().split('\r\n').length, 50_001);
  assert.equal(await lastExport(), '50000 row(s)');
  await insert(1);
  const over = await request(app).get('/audit-log.csv').query({ user: 'bulk' });
  assert.equal(over.text.trim().split('\r\n').length, 50_001);
  assert.equal(await lastExport(), '50000 row(s) (truncated)');
});
