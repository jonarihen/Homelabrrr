import { sql } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.ts';
import { getSetting, setSetting } from '../db/settings.ts';
import {
  backupTasks, memberRequests, vmAssignments, vmAlarms, vmBackupSchedules, vmBackupWaivers, vmLeases, vmReboots, vmSchedules, vmSshConfigs, vmSshUserConfigs, vmTemplates,
} from '../db/schema/index.ts';

// Which VM ids must not be handed to a new guest even though Proxmox reports
// them free. Portal rows (assignments, SSH settings, leases, schedules,
// templates) are keyed by (node, vmid) and backup archives by vmid alone, so
// reusing an id that still has either would give the new guest, or its owner,
// whatever belonged to the old one: ownership, a saved SSH target, another
// tenant's backup archives.
const RETIRED_KEY = 'retired_vmids';

// Ids whose guest was deleted while some of its backup archives could not be
// (stored as a JSON array in settings; unreadable content counts as empty).
export async function retiredVmids(database: DbOrTx = db): Promise<number[]> {
  const raw = await getSetting(RETIRED_KEY, database);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => Number.isInteger(id) && id > 0) : [];
  } catch {
    return [];
  }
}

export async function retireVmid(vmid: number, database: DbOrTx = db): Promise<void> {
  await database.transaction(async (tx) => {
    // Serialises concurrent read-modify-write of the one list.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(211, 0)`);
    const ids = new Set(await retiredVmids(tx));
    ids.add(vmid);
    await setSetting(RETIRED_KEY, JSON.stringify([...ids].sort((a, b) => a - b)), tx);
  });
}

export async function reservedByPortalRecords(database: DbOrTx = db): Promise<Set<number>> {
  const ids = new Set<number>(await retiredVmids(database));
  // Deletions before migration-aware retirement can leave only a backup task
  // on the source host. Treat it as evidence of a possible surviving archive.
  for (const table of [vmAssignments, vmSshConfigs, vmSshUserConfigs, vmLeases, vmSchedules, vmReboots, vmAlarms, vmBackupSchedules, vmBackupWaivers, memberRequests, vmTemplates, backupTasks]) {
    const rows = await database.selectDistinct({ vmid: table.vmid }).from(table);
    // A request need not be about a VM.
    for (const row of rows) if (row.vmid !== null) ids.add(row.vmid);
  }
  return ids;
}
