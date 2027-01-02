import { sql } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.ts';
import { pveHosts } from '../db/schema/index.ts';
import { eq } from 'drizzle-orm';

const NODE_DEPENDENCIES = [
  ['VM assignments', 'vm_assignments', 'node'],
  ['SSH configurations', 'vm_ssh_configs', 'node'],
  ['per-user SSH configurations', 'vm_ssh_user_configs', 'node'],
  ['templates', 'vm_templates', 'node'],
  ['cloud images', 'cloud_images', 'node'],
  ['ISO images', 'isos', 'node'],
  ['provisioning jobs', 'provisioned_vms', 'node'],
  ['backup jobs', 'backup_tasks', 'node'],
  ['VM leases', 'vm_leases', 'node'],
  ['power schedules', 'vm_schedules', 'node'],
  ['scheduled reboots', 'vm_reboots', 'node'],
  ['VM alarms', 'vm_alarms', 'node'],
  ['backup schedules', 'vm_backup_schedules', 'node'],
  ['VMs without backup reminders', 'vm_backup_waivers', 'node'],
  ['open requests', 'member_requests', 'node'],
] as const;

const HOST_ID_DEPENDENCIES = [
  ['storage visibility rules', 'storage_visibility', 'pve_host_id'],
  ['maintenance windows', 'node_maintenance', 'pve_host_id'],
  ['public IP assignments', 'public_ip_assignments', 'proxmox_host_id'],
] as const;

export const hostDependencyTables = new Set<string>([...NODE_DEPENDENCIES, ...HOST_ID_DEPENDENCIES].map(([, table]) => table));

// Table/column names here are compile-time constants (the whitelist), so they
// are safe to emit through sql.identifier. to_regclass returns NULL for a table
// that does not exist — the PostgreSQL equivalent of the old sqlite_master probe.
async function tableExists(database: DbOrTx, name: string): Promise<boolean> {
  const result = await database.execute(sql`SELECT to_regclass(${`public.${name}`}) IS NOT NULL AS present`);
  return Boolean((result.rows[0] as { present: boolean }).present);
}

async function countWhere(database: DbOrTx, fragment: ReturnType<typeof sql>): Promise<number> {
  const result = await database.execute(fragment);
  return Number((result.rows[0] as { count: number | string }).count);
}

export async function pveHostDependencies(hostId: number | string) {
  return pveHostDependenciesTx(db, hostId);
}

async function pveHostDependenciesTx(database: DbOrTx, hostId: number | string) {
  const parsedId = Number.parseInt(String(hostId), 10);
  if (!Number.isInteger(parsedId) || parsedId <= 0) throw new Error('Invalid Proxmox host id');
  // Every node value belonging to this host is prefixed '<hostId>~' (utils/nodeRef.ts),
  // so a LIKE prefix scan finds all of them.
  const prefix = `${parsedId}~%`;
  const dependencies: { label: string; table: string; count: number }[] = [];

  for (const [label, table, column] of NODE_DEPENDENCIES) {
    if (!(await tableExists(database, table))) continue;
    const c = await countWhere(
      database,
      sql`SELECT COUNT(*) AS count FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} LIKE ${prefix}`,
    );
    if (c) dependencies.push({ label, table, count: c });
  }
  if (await tableExists(database, 'vm_migrations')) {
    const c = await countWhere(
      database,
      sql`SELECT COUNT(*) AS count FROM vm_migrations WHERE source_node LIKE ${prefix} OR target_node LIKE ${prefix}`,
    );
    if (c) dependencies.push({ label: 'VM migrations', table: 'vm_migrations', count: c });
  }
  for (const [label, table, column] of HOST_ID_DEPENDENCIES) {
    if (!(await tableExists(database, table))) continue;
    const c = await countWhere(
      database,
      sql`SELECT COUNT(*) AS count FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ${parsedId}`,
    );
    if (c) dependencies.push({ label, table, count: c });
  }

  // Only an *active* iLO binding blocks deletion. Decommissioned connections
  // are archival (credential already wiped, no jobs) and are detached by the
  // FK's ON DELETE SET NULL, keeping their identity and energy history.
  if (await tableExists(database, 'hardware_connections')) {
    const c = await countWhere(
      database,
      sql`SELECT COUNT(*) AS count FROM hardware_connections WHERE pve_host_id = ${parsedId} AND lifecycle_state = 'active'`,
    );
    if (c) dependencies.push({ label: 'active hardware connections', table: 'hardware_connections', count: c });
  }

  return { hostId: parsedId, total: dependencies.reduce((sum, item) => sum + item.count, 0), dependencies };
}

export async function deletePveHost(hostId: number | string) {
  return db.transaction(async (tx) => {
    // Lock every host row before counting: two concurrent deletes must not
    // both observe N >= 2 and remove the last host between them. The count
    // and the delete below run in the same transaction on the locked rows.
    const rows = await tx.select({ id: pveHosts.id }).from(pveHosts).for('update');
    if (rows.length <= 1) {
      const err = new Error('Cannot delete the last host') as Error & { code?: string; status?: number };
      err.code = 'PVE_LAST_HOST';
      err.status = 400;
      throw err;
    }
    const report = await pveHostDependenciesTx(tx, hostId);
    if (report.total > 0) {
      const err = new Error('Host still has portal resources and cannot be deleted') as Error & {
        code?: string;
        report?: unknown;
      };
      err.code = 'PVE_HOST_HAS_DEPENDENCIES';
      err.report = report;
      throw err;
    }
    const result = await tx.delete(pveHosts).where(eq(pveHosts.id, report.hostId));
    return result.rowCount ?? 0;
  });
}
