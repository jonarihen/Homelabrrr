// Per-VM SSH config lookups shared by the SSH and SFTP routes. Both try every
// nodeLookupCandidates() form, since legacy rows may store the bare node name.
import { and, eq, inArray } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/client.ts';
import { vmSshConfigs, vmSshUserConfigs } from '../db/schema/index.ts';
import { nodeLookupCandidates } from './nodeRef.ts';

export async function getGlobalSshConfig(node, vmid, database: DbOrTx = db) {
  const parsedVmid = parseInt(vmid, 10);
  const candidates = nodeLookupCandidates(node);
  if (candidates.length === 0) return null;
  // Legacy rows may store the bare node name — match any candidate in one query,
  // then honour the candidate order (full ref preferred over bare name).
  const rows = await database
    .select({
      id: vmSshConfigs.id,
      node: vmSshConfigs.node,
      host: vmSshConfigs.host,
      port: vmSshConfigs.port,
      host_fingerprint: vmSshConfigs.host_fingerprint,
    })
    .from(vmSshConfigs)
    .where(and(inArray(vmSshConfigs.node, candidates), eq(vmSshConfigs.vmid, parsedVmid)));
  for (const candidate of candidates) {
    const row = rows.find((r) => r.node === candidate);
    if (row) return row;
  }
  return null;
}

export async function getUserSshConfig(userId, node, vmid) {
  const parsedVmid = parseInt(vmid, 10);
  const candidates = nodeLookupCandidates(node);
  if (candidates.length === 0) return null;
  const rows = await db
    .select({
      id: vmSshUserConfigs.id, node: vmSshUserConfigs.node, username: vmSshUserConfigs.username, key_id: vmSshUserConfigs.key_id,
    })
    .from(vmSshUserConfigs)
    .where(and(
      eq(vmSshUserConfigs.user_id, userId),
      inArray(vmSshUserConfigs.node, candidates),
      eq(vmSshUserConfigs.vmid, parsedVmid),
    ));
  for (const candidate of candidates) {
    const row = rows.find((r) => r.node === candidate);
    if (row) return row;
  }
  return null;
}
