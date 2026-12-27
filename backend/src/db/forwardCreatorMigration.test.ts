import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTestDatabase } from '../testUtils/pgTestDb.ts';
import { runMigrations } from './migrate.ts';

test('0026 revokes ambiguous 0025 creator grants without rewriting direct creator records', async () => {
  const database = await createTestDatabase();
  const { pool } = database;
  try {
    // Replay the actual 0025 backfill in a private database. Two firewalls have
    // identical forwards but only one audit event survived retention.
    await pool.query(`
      ALTER TABLE managed_vips DROP COLUMN created_by_user_id;
      DELETE FROM schema_migrations WHERE version = 26;
      UPDATE schema_migrations SET applied_at = '2026-03-01' WHERE version = 25;
      INSERT INTO firewalls (id, name, host, api_key, external_ip) VALUES
        (1, 'one', 'fw1.invalid', 'x', '203.0.113.1'), (2, 'two', 'fw2.invalid', 'x', '203.0.113.1');
      INSERT INTO public_ip_pools (id, firewall_id, name, external_interface) VALUES (1, 1, 'pool', 'wan');
      INSERT INTO public_ips (id, pool_id, firewall_id, address) VALUES (11, 1, 1, '203.0.113.11');
      INSERT INTO workflow_runs (id, firewall_id, trigger, subject_type, subject_id, status, request_id)
      SELECT id, fw, 'port_forward_create', 'port_forward', name, 'success', req
      FROM (VALUES (1, 1, 'www', 'web-one'), (2, 2, 'www', 'web-two'), (3, 1, 'dedicated', 'ip-one'),
                   (4, 1, 'prefix', 'prefix-one'), (5, 1, 'address', 'wan-changed'),
                   (6, 1, 'shared', 'repeated'), (7, 2, 'shared', 'repeated')) AS v(id, fw, name, req);
      INSERT INTO managed_vips (id, firewall_id, vip_name, ext_port, mapped_ip, mapped_port,
                                dst_interface, vlan_interface, workflow_run_id, public_ip_id, created_at)
      SELECT id, firewall_id, subject_id, 8080, '10.20.1.50', 80, 'lab', 'vlan30', id,
             CASE WHEN id = 3 THEN 11 END, '2026-02-01' FROM workflow_runs;
      INSERT INTO audit_log (user_id, username, action, target, request_id, created_at, detail)
      SELECT 99, 'member', 'admin_create_port_forward', subject_id, request_id, '2026-02-01',
             'tcp/203.0.113.' || CASE id WHEN 3 THEN '11' WHEN 5 THEN '9' ELSE '1' END ||
             ':8080 → 10.20.1.50:80 via lab/vlan30' || CASE WHEN id = 4 THEN '0' ELSE '' END
      FROM workflow_runs WHERE id NOT IN (2, 7);
    `);
    await pool.query(await readFile(new URL('../../drizzle/0025_port_forward_creator.sql', import.meta.url), 'utf8'));
    const creators = async () => (await pool.query('SELECT created_by_user_id FROM managed_vips ORDER BY id'))
      .rows.map((row) => row.created_by_user_id);
    assert.deepEqual(await creators(), [99, 99, 99, 99, 99, 99, 99]);
    await pool.query(`
      INSERT INTO managed_vips (id, firewall_id, vip_name, ext_port, mapped_ip, mapped_port, created_at, created_by_user_id)
      VALUES (8, 1, 'direct', 9000, '10.20.1.51', 80, '2026-04-01', 42);
    `);
    assert.equal(await runMigrations(pool), 1);
    assert.deepEqual(await creators(), [99, null, 99, null, null, null, null, 42]);
    assert.equal(await runMigrations(pool), 0);
  } finally {
    await database.drop();
  }
});
