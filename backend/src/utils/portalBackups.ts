// Whether the portal looks after the backups of VMs: schedules on the Backups tab
// (src/vmBackupScheduler.ts) and reminders of missing ones (src/healthMonitor.ts).
// Off until an administrator switches it on. Where Proxmox jobs or a Proxmox
// Backup Server already do this, more backups would count towards their retention,
// and reading every list of backups now and then would only keep the disks awake.
// Backups made by hand do not depend on it.
import { eq, isNotNull } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.ts';
import { vmBackupSchedules } from '../db/schema/index.ts';
import { getSetting, setSetting } from '../db/settings.ts';
import { nextRun } from './schedule.ts';

const KEY = 'portal_vm_backups';

export const portalBackupsOn = async (database: DbOrTx = db) => await getSetting(KEY, database) === 'true';

export async function setPortalBackups(on: boolean) {
  await db.transaction(async (tx) => {
    await setSetting(KEY, String(on), tx);
    if (!on) return;
    // What would have run meanwhile was not missed: it goes on with the next time.
    const now = Date.now();
    for (const row of await tx.select().from(vmBackupSchedules).where(isNotNull(vmBackupSchedules.next_run_at)).for('update')) {
      await tx.update(vmBackupSchedules).set({ next_run_at: new Date(nextRun(now, row)) }).where(eq(vmBackupSchedules.id, row.id));
    }
  });
}
