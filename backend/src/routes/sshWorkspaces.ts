import { Router } from 'express';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { isUniqueViolation } from '../db/errors.ts';
import { sshWorkspaces, users, vmSshConfigs } from '../db/schema/index.ts';
import { getAllVMs } from '../proxmox.ts';
import { httpError, sendError } from '../utils/httpError.ts';
import { nodeLookupCandidates } from '../utils/nodeRef.ts';
import { userHasPermission } from '../utils/permissions.ts';
import { assignedVmNodes } from '../utils/vmAccess.ts';
import { canPerformVmOp } from '../utils/vmOps.ts';
import { workspaceId, workspaceLayout, workspaceName } from '../utils/sshWorkspace.ts';

// Mounted after requireAuth in ssh.ts. Saved layouts never authorize a connection.
const router = Router();
router.use((req, res, next) => {
  if (req.apiToken) return res.status(403).json({ error: 'Sign in to use SSH workspaces' });
  next();
});

type Guest = { nodeRef: string; vmid: number; name?: string; status: string; hostName?: string; template?: boolean };
type Config = Pick<typeof vmSshConfigs.$inferSelect, 'id' | 'node' | 'vmid' | 'host' | 'host_fingerprint'>;

// Apply the same operation tier in bulk. A fleet viewer without operate
// permission can only open assigned guests. Resolve legacy assignments first.
export function serverDirectory(vms: Guest[], configs: Config[], assignments: { node: string; vmid: number }[], permissions: { isAdmin?: boolean; operateAllVms?: boolean; seeAllVms?: boolean }) {
  const key = (node, vmid) => node + '/' + vmid;
  const owned = new Set(assignments.map((a) => key(a.node, a.vmid)));
  const byGuest = new Map(configs.map((row) => [key(row.node, row.vmid), row]));
  // Never pick the first cluster when a bare legacy reference is ambiguous.
  const counts = new Map<string, number>();
  for (const vm of vms) {
    for (const node of nodeLookupCandidates(vm.nodeRef)) {
      const k = key(node, vm.vmid);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return vms.flatMap(({ nodeRef, vmid, name, status, hostName, template }) => {
    const keys = nodeLookupCandidates(nodeRef).map((node) => key(node, vmid)).filter((k) => counts.get(k) === 1);
    const isAssigned = keys.some((k) => owned.has(k));
    if (template || !canPerformVmOp('vm.ssh.connect', { ...permissions, isAssigned })) return [];
    const config = keys.map((k) => byGuest.get(k)).find(Boolean);
    const id = config?.host && config.host_fingerprint ? config.id : null;
    return [{ id, nodeRef, vmid, name: name || 'VM ' + vmid, status, hostName }];
  });
}

router.get('/servers', async (req, res) => {
  const userId = req.session.userId!;
  const { isAdmin } = req.session;
  const operateAllVms = !!isAdmin || await userHasPermission(userId, 'can_operate_all_vms');
  const [vms, configs, assignments] = await Promise.all([
    getAllVMs(), db.select({
      id: vmSshConfigs.id, node: vmSshConfigs.node, vmid: vmSshConfigs.vmid,
      host: vmSshConfigs.host, host_fingerprint: vmSshConfigs.host_fingerprint,
    }).from(vmSshConfigs), operateAllVms ? [] : assignedVmNodes(userId),
  ]);
  res.json(serverDirectory(vms, configs, assignments, { isAdmin, operateAllVms }));
});

const owner = (req) => eq(sshWorkspaces.user_id, req.session.userId);
router.get('/', async (req, res) => {
  res.json(await db.select().from(sshWorkspaces).where(owner(req)).orderBy(desc(sshWorkspaces.updated_at)));
});

function writeError(res, error) {
  if (isUniqueViolation(error)) return res.status(409).json({ error: 'Choose a different workspace name' });
  return sendError(res, error);
}

router.post('/', async (req, res) => {
  try {
    const name = workspaceName(req.body?.name);
    const layout = workspaceLayout(req.body.layout);
    const user_id = req.session.userId!;
    const created = await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, user_id)).for('update');
      const [row] = await tx.select({ total: count() }).from(sshWorkspaces).where(owner(req));
      if (row.total >= 32) throw httpError(400, 'You can save up to 32 workspaces');
      const [result] = await tx.insert(sshWorkspaces).values({ user_id, name, layout }).returning();
      return result;
    });
    res.status(201).json(created);
  } catch (error) { writeError(res, error); }
});

function current(req) {
  return and(owner(req), eq(sshWorkspaces.id, workspaceId(Number(req.params.id))),
    eq(sshWorkspaces.revision, workspaceId(req.body?.revision)));
}
const conflict = (res) => res.status(409).json({ error: 'This workspace changed elsewhere. Reload before saving again.' });

router.put('/:id', async (req, res) => {
  try {
    const where = current(req);
    const layout = workspaceLayout(req.body.layout);
    const [saved] = await db.update(sshWorkspaces).set({
      layout, updated_at: new Date(), revision: sql`${sshWorkspaces.revision} + 1`,
      ...(req.body.savePreset === true ? { preset: layout } : {}),
    }).where(where).returning();
    if (!saved) return conflict(res);
    res.json(saved);
  } catch (error) { writeError(res, error); }
});

router.delete('/:id', async (req, res) => {
  try {
    const result = await db.delete(sshWorkspaces).where(current(req));
    if (!result.rowCount) return conflict(res);
    res.sendStatus(204);
  } catch (error) { writeError(res, error); }
});

export default router;
