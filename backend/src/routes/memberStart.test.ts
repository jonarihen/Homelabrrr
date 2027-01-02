// What a new member is told before anything is theirs: the lease of a VM they
// are about to create, and which notice belongs to which node.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users } from '../db/schema/index.ts';

let testDb: TestDatabase;
let app: express.Express;
let closeDb: () => Promise<void>;
let leases: typeof import('../utils/leases.ts');
let maintenance: typeof import('../utils/nodeMaintenance.ts');

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '66'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  leases = await import('../utils/leases.ts');
  maintenance = await import('../utils/nodeMaintenance.ts');
  const [member] = await testDb.db.insert(users).values({ username: 'maja', password: 'x', can_provision: true }).returning({ id: users.id });
  app = express();
  app.use((req, _res, next) => {
    req.session = { userId: member.id, username: 'maja', isAdmin: false } as never;
    next();
  });
  app.use('/provision', (await import('./provision.ts')).default);
  app.use('/portal', (await import('./portal.ts')).default);
});
after(async () => { await closeDb(); await testDb.drop(); });

test('the quota comes with the lease a new VM gets', async () => {
  assert.deepEqual((await request(app).get('/provision/quota')).body.lease, { defaultDays: 30, graceDays: 7 });
  await leases.setLeaseSettings({ defaultDays: 0 });
  assert.equal((await request(app).get('/provision/quota')).body.lease.defaultDays, 0);
});

test('a node in maintenance names its notice', async () => {
  await maintenance.enterMaintenance({ node: '1~pve1', reason: 'New memory.' });
  const [notice] = (await request(app).get('/portal/notices')).body;
  const [entry] = (await request(app).get('/portal/status')).body.maintenance;
  assert.equal(entry.nodeRef, '1~pve1');
  assert.equal(entry.noticeId, notice.id);
});
