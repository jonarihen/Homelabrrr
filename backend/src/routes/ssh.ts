import { Router } from 'express';
import { createHash } from 'node:crypto';
import sshWorkspaces from './sshWorkspaces.ts';
import { v4 as uuidv4 } from 'uuid';
import { execFile } from 'child_process';
import { writeFile, readFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { and, asc, count, eq } from 'drizzle-orm';
import rateLimit from 'express-rate-limit';
import { assertSafePrivateKey, isPassphraseProtected } from '../utils/sshKeyGuard.ts';
import { db } from '../db/client.ts';
import { sshKeys, vmSshConfigs, vmSshUserConfigs } from '../db/schema/index.ts';
import { requireAuth, requireInteractiveSession, requireRecentReauthentication } from '../middleware/auth.ts';
import { userCanPerformVmOp, userOwnsVm } from '../utils/vmAccess.ts';
import { normalizeSshHostFingerprint, scanSshHostFingerprint } from '../utils/sshHostKey.ts';
import { decryptSecret, encryptSecret } from '../utils/secrets.ts';
import { createKeyPair, derivePublicKey } from '../utils/sshPublicKey.ts';
import { logAudit } from '../utils/audit.ts';
import { httpError, sendError } from '../utils/httpError.ts';
import { authorizeSshTarget, sshConnectionRateLimited } from '../services/sshTargetPolicy.ts';
import { sshClientError } from '../utils/sshError.ts';
import { canResume } from '../utils/consoleResume.ts';
import { log } from '../utils/logger.ts';
import { isAuthorizedKey } from '../utils/cloudInitCredentials.ts';
import { withVmPolicyWrite } from '../utils/vmMigrationLock.ts';
import { getVMConfig } from '../proxmox.ts';
import { getGlobalSshConfig, getUserSshConfig } from '../utils/sshConfigLookup.ts';
import { getConsoleSettings } from './preferences.ts';
import { validateHost } from '../utils/validation.ts';
import { validateVmRouteParams } from './vms/shared.ts';

// Convert a PPK key (any version) to OpenSSH PEM using puttygen.
// passphrase is the PPK decryption passphrase (empty string if unencrypted).
async function ppkToOpenSSH(ppkContent, passphrase = '') {
  const id = uuidv4();
  const inPath       = join(tmpdir(), `${id}.ppk`);
  const outPath      = join(tmpdir(), `${id}.pem`);
  const oldPassPath  = join(tmpdir(), `${id}.oldpass`);
  const newPassPath  = join(tmpdir(), `${id}.newpass`);
  try {
    await writeFile(inPath, ppkContent, { mode: 0o600 });
    await writeFile(oldPassPath, passphrase, { mode: 0o600 });
    await writeFile(newPassPath, '', { mode: 0o600 });
    await new Promise((resolve, reject) => {
      const args = [inPath, '-O', 'private-openssh', '-o', outPath,
        '--old-passphrase', oldPassPath,
        '--new-passphrase', newPassPath];
      execFile('puttygen', args, { timeout: PUTTYGEN_TIMEOUT_MS, killSignal: 'SIGKILL' }, (err, _stdout, stderr) => {
        if (err) reject(new Error(stderr?.trim() || err.message));
        else resolve();
      });
    });
    return await readFile(outPath, 'utf8');
  } finally {
    await unlink(inPath).catch(() => {});
    await unlink(outPath).catch(() => {});
    await unlink(oldPassPath).catch(() => {});
    await unlink(newPassPath).catch(() => {});
  }
}

const PUTTYGEN_TIMEOUT_MS = 20_000;
const MAX_KEYS_PER_USER = 50;

// Each upload parses (and for PuTTY keys converts) a member-supplied file, so it
// is limited per account.
const keyUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => `ssh-key:${req.session?.userId ?? 'anonymous'}`,
  message: { error: 'Too many key uploads, please try again later.' },
});

async function assertRoomForKey(userId: number) {
  const [{ c }] = await db.select({ c: count() }).from(sshKeys).where(eq(sshKeys.user_id, userId));
  if (c >= MAX_KEYS_PER_USER) throw httpError(400, `You can store at most ${MAX_KEYS_PER_USER} SSH keys. Delete one first.`);
}

const router = Router();
router.use(requireAuth);
router.use('/workspaces', sshWorkspaces);
router.use('/config/:node/:vmid', validateVmRouteParams);

function sendSshError(req, res, err) {
  if (err?.status && err.status < 500) return sendError(res, err);
  const payload = sshClientError(err);
  const status = payload.code === 'SSH_TIMEOUT' ? 504 : payload.code === 'SSH_CONNECTION_FAILED' ? 500 : 502;
  log('error', 'ssh_operation_failed', { requestId: req.requestId, code: payload.code, errorName: err?.name || 'Error' });
  return res.status(status).json({ ...payload, requestId: req.requestId });
}

// SSH session store (token → { host, port, username, privateKey, expires })
export const sshSessions = new Map();



// ─── SSH Keys ────────────────────────────────────────────────────────────────

router.get('/keys', async (req, res) => {
  const keys = await db
    .select({
      id: sshKeys.id,
      name: sshKeys.name,
      private_key: sshKeys.private_key,
      public_key: sshKeys.public_key,
      created_here: sshKeys.created_here,
      created_at: sshKeys.created_at,
    })
    .from(sshKeys)
    .where(eq(sshKeys.user_id, req.session.userId))
    .orderBy(sshKeys.name);
  // Don't send private key to client — just add encrypted flag
  const result = [];
  for (const k of keys) {
    const privateKey = decryptSecret(k.private_key);
    const encrypted = isPassphraseProtected(privateKey);
    // Backfill: keys stored before public-key derivation (or added without one)
    // can be recovered here for any unencrypted key, so they become usable for
    // cloud-init provisioning without the user re-adding them.
    let publicKey = k.public_key;
    if (!publicKey && !encrypted) {
      const derived = derivePublicKey(privateKey);
      if (derived) {
        await db.update(sshKeys).set({ public_key: derived }).where(eq(sshKeys.id, k.id));
        publicKey = derived;
      }
    }
    result.push({
      id: k.id,
      name: k.name,
      public_key: publicKey,
      created_here: k.created_here,
      created_at: k.created_at,
      encrypted,
    });
  }
  res.json(result);
});

router.post('/keys', keyUploadLimiter, async (req, res) => {
  const { name, privateKey, publicKey, passphrase = '' } = req.body;
  if (!name || !privateKey) {
    return res.status(400).json({ error: 'Name and private key required' });
  }
  // Size and KDF cost are checked before anything reads the key.
  try { assertSafePrivateKey(privateKey, passphrase); }
  catch (err: any) { return res.status(400).json({ error: err.message }); }
  if (!privateKey.includes('PRIVATE KEY') && !privateKey.includes('PuTTY-User-Key-File')) {
    return res.status(400).json({ error: 'Invalid key format (must be OpenSSH/PEM or PuTTY PPK)' });
  }
  try { await assertRoomForKey(req.session.userId!); }
  catch (err) { return sendError(res, err); }

  let finalKey = privateKey;
  // Convert PPK to OpenSSH so ssh2 can always use it
  if (privateKey.includes('PuTTY-User-Key-File')) {
    try {
      finalKey = await ppkToOpenSSH(privateKey, passphrase);
    } catch (err) {
      console.error('PPK conversion failed:', err);
      return res.status(400).json({ error: 'PPK conversion failed. Verify the key format and passphrase.' });
    }
  }

  // The public key is what cloud-init injects into provisioned VMs. When the
  // user doesn't paste one, derive it from the private key so the key is usable
  // for provisioning; warn if it can't be derived (e.g. an encrypted key with
  // no passphrase) so the user knows this key won't work for cloud-init.
  let finalPublicKey = (publicKey || '').trim();
  const derived = !finalPublicKey && derivePublicKey(finalKey, passphrase);
  if (derived) finalPublicKey = derived;

  try {
    const [inserted] = await db
      .insert(sshKeys)
      .values({
        user_id: req.session.userId,
        name,
        private_key: encryptSecret(finalKey),
        public_key: finalPublicKey,
      })
      .returning({ id: sshKeys.id });
    await logAudit(req, 'ssh_key_added', String(inserted.id), `name=${String(name).slice(0, 64)}`);
    res.json({
      id: inserted.id,
      name,
      publicKeyDerived: !!derived,
      hasPublicKey: !!finalPublicKey,
      warning: finalPublicKey ? null
        : 'This key has no public key, so it can’t be used to set up key-based login when deploying VMs. Add the matching public key (.pub), or if the private key is encrypted, re-add it with its passphrase.',
    });
  } catch (err) {
    sendSshError(req, res, err);
  }
});

// A key pair made here. The private half stays encrypted on the server, like an
// uploaded one, and the person never has to see it to use the console.
router.post('/keys/create', keyUploadLimiter, async (req, res) => {
  const userId = req.session.userId!;
  try {
    await assertRoomForKey(userId);
    const taken = new Set((await db.select({ name: sshKeys.name }).from(sshKeys).where(eq(sshKeys.user_id, userId))).map((key) => key.name));
    const base = `${req.session.username}@homelabrrr`;
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`;
    const { privateKey, publicKey } = createKeyPair(base);
    const [key] = await db.insert(sshKeys)
      .values({ user_id: userId, name, private_key: encryptSecret(privateKey), public_key: publicKey, created_here: true })
      .returning({ id: sshKeys.id, name: sshKeys.name, public_key: sshKeys.public_key, created_here: sshKeys.created_here, created_at: sshKeys.created_at });
    await logAudit(req, 'ssh_key_created', String(key.id), `name=${name}`);
    res.status(201).json({ ...key, encrypted: false });
  } catch (err) { sendError(res, err); }
});

// The only way a private key leaves the portal, and only for one it made itself.
router.post('/keys/:id/private-key', requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const keyId = Number(req.params.id);
  const [key] = Number.isInteger(keyId) ? await db.select({ name: sshKeys.name, private_key: sshKeys.private_key, created_here: sshKeys.created_here })
    .from(sshKeys).where(and(eq(sshKeys.id, keyId), eq(sshKeys.user_id, req.session.userId!))).limit(1) : [];
  if (!key) return res.status(404).json({ error: 'Key not found' });
  if (!key.created_here) return res.status(403).json({ error: 'Only keys made in the portal can be downloaded. You already have the file of this one.' });
  await logAudit(req, 'ssh_key_downloaded', String(keyId), `name=${key.name}`);
  res.set('Cache-Control', 'no-store').json({ privateKey: decryptSecret(key.private_key) });
});

router.delete('/keys/:id', async (req, res) => {
  const keyId = parseInt(req.params.id, 10);
  const [key] = await db
    .select({ id: sshKeys.id })
    .from(sshKeys)
    .where(and(eq(sshKeys.id, keyId), eq(sshKeys.user_id, req.session.userId)))
    .limit(1);
  if (!key) return res.status(404).json({ error: 'Key not found' });
  await db.delete(sshKeys).where(eq(sshKeys.id, keyId));
  await logAudit(req, 'ssh_key_deleted', String(req.params.id), '');
  res.json({ ok: true });
});

// ─── VM SSH Config ───────────────────────────────────────────────────────────

router.get('/config/:node/:vmid', async (req, res) => {
  const { node, vmid } = req.params;
  if (!await userCanPerformVmOp(req.session.userId, node, vmid, req.session.isAdmin, 'vm.sshConfig.read')) {
    return res.status(403).json({ error: 'Access denied' });
  }
  const global = await getGlobalSshConfig(node, vmid);
  const userRow = await getUserSshConfig(req.session.userId, node, vmid);
  // No saved login yet: suggest the cloud-init user the VM was deployed with,
  // since that is the account its SSH key went to (#288).
  // Best-effort and bounded: skipped once host+fingerprint are saved, and never waits on a slow Proxmox.
  const needCiuser = !userRow?.username && !(global?.host && global?.host_fingerprint);
  const cloudInit = needCiuser ? await Promise.race([
    getVMConfig(node, vmid).catch(() => null),
    new Promise<null>((resolve) => setTimeout(resolve, 2000, null)),
  ]) : null;
  const ciuser = String(cloudInit?.ciuser || '');
  // Then the user's own default, if they set one.
  const defaults = await getConsoleSettings(req.session.userId);
  const username = userRow?.username || ciuser || defaults.defaultUsername;
  // And the key it was deployed with. That need not be the default one: a key
  // without a public half cannot be put on a VM.
  let keyId = userRow?.key_id ?? null;
  if (!keyId && cloudInit?.sshkeys) {
    const own = await db.select({ id: sshKeys.id, public_key: sshKeys.public_key }).from(sshKeys).where(eq(sshKeys.user_id, req.session.userId)).orderBy(asc(sshKeys.id));
    const known = own.filter((key) => isAuthorizedKey(cloudInit.sshkeys, key.public_key));
    keyId = (known.find((key) => key.id === defaults.defaultKeyId) ?? known[0])?.id ?? null;
  }
  if (!global && !username) return res.json(null);
  res.json({
    host: global?.host || null,
    port: global?.port || 22,
    hostFingerprint: global?.host_fingerprint || '',
    username: username || 'root',
    // The key for this VM, last used or deployed, and whether everything a sign-in needs is
    // saved, so the console can connect without asking again.
    keyId,
    complete: !!(global?.host && global?.host_fingerprint && userRow?.username),
  });
});

router.put('/config/:node/:vmid', async (req, res) => {
  const { node, vmid } = req.params;
  const { host, port = 22, username = 'root', hostFingerprint = '' } = req.body;
  if (!await userCanPerformVmOp(req.session.userId, node, vmid, req.session.isAdmin, 'vm.sshConfig.write')) {
    return res.status(403).json({ error: 'Access denied' });
  }
  if (!host) return res.status(400).json({ error: 'Host/IP required' });
  const normalizedFingerprint = normalizeSshHostFingerprint(hostFingerprint);
  if (!normalizedFingerprint) {
    return res.status(400).json({ error: 'SSH host fingerprint is required' });
  }

  let target;
  try {
    target = await authorizeSshTarget({
      userId: req.session.userId, isAdmin: req.session.isAdmin, node, vmid, host, port,
    });
  } catch (err) { return sendError(res, err); }

  // The form always resubmits the shared settings along with the personal
  // username. Compare the configured hostname before DNS pinning. Never write
  // an unchanged target back over a newer one.
  const mayRepoint = req.session.isAdmin || await userOwnsVm(req.session.userId, node, vmid);
  const guestId = Number(vmid);
  try {
    await withVmPolicyWrite(node, guestId, async (tx, currentNode) => {
      const saved = await getGlobalSshConfig(currentNode, guestId, tx);
      const unchanged = saved && saved.host === validateHost(host) && Number(saved.port || 22) === target.port
        && normalizeSshHostFingerprint(saved.host_fingerprint) === normalizedFingerprint;
      if (!unchanged) {
        if (saved?.host && !mayRepoint) {
          throw httpError(403, "Only the VM's assigned user or an administrator can change its saved SSH target");
        }
        const settings = { host: target.host, port: target.port, host_fingerprint: normalizedFingerprint };
        // At first setup an operator may fill a blank legacy row, but must
        // never replace a target another request just initialized.
        const [updated] = await tx.insert(vmSshConfigs).values({ node: currentNode, vmid: guestId, ...settings, username: '' })
          .onConflictDoUpdate({
            target: [vmSshConfigs.node, vmSshConfigs.vmid],
            set: settings,
            setWhere: mayRepoint ? undefined : eq(vmSshConfigs.host, ''),
          }).returning({ id: vmSshConfigs.id });
        if (!updated) throw httpError(409, 'The SSH target was just configured. Reload before retrying.');
      }
      await tx.insert(vmSshUserConfigs).values({ user_id: req.session.userId, node: currentNode, vmid: guestId, username })
        .onConflictDoUpdate({ target: [vmSshUserConfigs.user_id, vmSshUserConfigs.node, vmSshUserConfigs.vmid], set: { username } });
    }, { userId: req.session.userId, op: mayRepoint ? undefined : 'vm.sshConfig.write' });
    await logAudit(req, 'ssh_config_updated', `${node}/${vmid}`, `targetType=${target.resolvedAddresses.length ? 'resolved' : 'configured'}; port=${target.port}${target.adminOverride ? '; admin override' : ''}`);
    res.json({ ok: true });
  } catch (err) { sendError(res, err); }
});

// The scan opens a TCP/SSH handshake to a user-supplied host/port, which could
// be abused as an internal port probe. Legit use is a handful of scans while
// configuring a VM — rate-limit per user and leave an audit trail.
const SCAN_MAX_PER_WINDOW = 10;

router.post('/config/:node/:vmid/scan-fingerprint', async (req, res) => {
  const { node, vmid } = req.params;
  const { host, port = 22 } = req.body;
  if (!await userCanPerformVmOp(req.session.userId, node, vmid, req.session.isAdmin, 'vm.sshConfig.scan')) {
    return res.status(403).json({ error: 'Access denied' });
  }
  if (!host) return res.status(400).json({ error: 'Host/IP required' });
  if (await sshConnectionRateLimited(req.session.userId, 'fingerprint', SCAN_MAX_PER_WINDOW)) {
    return res.status(429).json({ error: 'Too many fingerprint scans — try again in a minute' });
  }

  try {
    const target = await authorizeSshTarget({
      userId: req.session.userId, isAdmin: req.session.isAdmin, node, vmid, host, port,
    });
    await logAudit(req, 'ssh_fingerprint_scan', `${node}/${vmid}`, `port=${target.port}${target.adminOverride ? '; admin override' : ''}`);
    const hostFingerprint = await scanSshHostFingerprint(target.host, target.port);
    res.json({ hostFingerprint });
  } catch (err) {
    sendSshError(req, res, err);
  }
});

// ─── SSH Connect (create token) ──────────────────────────────────────────────

router.post('/connect', async (req, res) => {
  const { node, vmid, keyId, passphrase = '' } = req.body;
  if (!node || !vmid || !keyId) {
    return res.status(400).json({ error: 'node, vmid, and keyId are required' });
  }
  const op = req.body.workspaceServer === undefined ? 'vm.ssh.connect' : 'vm.ssh.workspace';
  if (!await userCanPerformVmOp(req.session.userId, node, vmid, req.session.isAdmin, op)) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const [key] = await db
    .select({ id: sshKeys.id, private_key: sshKeys.private_key })
    .from(sshKeys)
    .where(and(eq(sshKeys.id, parseInt(keyId, 10)), eq(sshKeys.user_id, req.session.userId)))
    .limit(1);
  if (!key) return res.status(404).json({ error: 'SSH key not found' });

  const global = await getGlobalSshConfig(node, vmid);
  const userRow = await getUserSshConfig(req.session.userId, node, vmid);

  if (req.body.workspaceServer !== undefined && req.body.workspaceServer !== global?.id) {
    return res.status(409).json({ error: 'The SSH configuration changed. Reload the workspace to check this server.' });
  }
  if (!global?.host) {
    return res.status(400).json({ error: 'SSH host is not configured for this VM' });
  }
  if (!global.host_fingerprint) {
    return res.status(400).json({ error: 'SSH host fingerprint is not configured for this VM' });
  }

  if (await sshConnectionRateLimited(req.session.userId, 'connect', 30)) {
    return res.status(429).json({ error: 'Too many SSH connection attempts — try again in a minute' });
  }

  let target;
  try {
    target = await authorizeSshTarget({
      userId: req.session.userId, isAdmin: req.session.isAdmin, node, vmid,
      host: global.host, port: global.port || 22,
    });
  } catch (err) { return sendError(res, err); }
  const host = target.host;
  const port = target.port;
  const username = userRow?.username || 'root';
  const hostFingerprint = normalizeSshHostFingerprint(global.host_fingerprint);

  // Purge expired
  for (const [k, v] of sshSessions) {
    if (v.expires < Date.now()) sshSessions.delete(k);
  }

  const login = { op, userId: req.session.userId, sessionId: req.sessionID, node, vmid, host, port, username, hostFingerprint };
  // Coming back to a console that lost its connection: every check above ran
  // again, and it has to be the same login to the same server.
  const { resume } = req.body;
  if (resume !== undefined && !canResume(resume, login)) {
    return res.status(410).json({ error: 'The shells on this connection have ended' });
  }

  const token = uuidv4();
  sshSessions.set(token, {
    ...login,
    resume,
    requestId: req.requestId || '',
    privateKey: decryptSecret(key.private_key),
    passphrase,
    expires: Date.now() + 120_000,
  });

  if (userRow && userRow.key_id !== key.id) {
    await db.update(vmSshUserConfigs).set({ key_id: key.id }).where(eq(vmSshUserConfigs.id, userRow.id));
  }
  await logAudit(req, resume === undefined ? 'ssh_session_created' : 'ssh_session_resumed', `${node}/${vmid}`, `port=${port}${target.adminOverride ? '; admin override' : ''}`);
  // A tmux name only has meaning for one account on one verified host.
  const identity = createHash('sha256').update(JSON.stringify([hostFingerprint, username])).digest('hex');
  res.json({ token, identity });
});

export default router;
