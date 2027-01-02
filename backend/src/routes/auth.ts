import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { generateTotpSecret, totpKeyUri, verifyTotp } from '../utils/totp.ts';
import QRCode from 'qrcode';
import crypto from 'node:crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { and, count, desc, eq, gt, isNull, lt, max, sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import {
  apiTokens, invites, loginAttempts, recoveryCodes, sessions, twoFactorAttempts,
  users, vmAssignments, webauthnCredentials,
} from '../db/schema/index.ts';
import { isUniqueViolation } from '../db/errors.ts';
import { requireAuth, requireInteractiveSession, requireRecentReauthentication } from '../middleware/auth.ts';
import { warnIfProxyMismatch } from '../middleware/trustProxyCheck.ts';
import { logAudit } from '../utils/audit.ts';
import { notify, portalLink } from '../utils/notify.ts';
import { decryptSecret, encryptSecret } from '../utils/secrets.ts';
import { syncVmTagsSafe } from '../utils/vmTags.ts';
import { generateApiToken, hashApiToken } from '../utils/apiTokens.ts';
import { effectivePermissions } from '../utils/permissions.ts';
import { hashInviteToken, inviteStatus, summarizeInvitePreset } from '../utils/invites.ts';
import type { MemberVm, StoredInvitePreset } from '../utils/invites.ts';
import { createMember, MemberError, stillTheSameVms, tagMemberVms } from '../services/members.ts';
import { apiTokenGuide } from '../utils/apiTokenCalls.ts';
import { API_TOKEN_SCOPES } from '../utils/apiTokenScopes.ts';
import { validateObject, validatePassword, validateUsername } from '../utils/validation.ts';
import { usernameCollidesWithVmTag } from '../utils/usernameTags.ts';
import {
  consumeRecoveryCode, hashRecoveryCode, parseStoredSession, removeWebauthnCredential,
  changeCredentials, resolveWebauthnConfig, revokeOtherStoredSessions, revokeStoredSession,
} from '../utils/accountSecurity.ts';

const router = Router();

// The per-user confirmation budget is cleared on success, so it does not bound
// how often a signed-in caller who knows the password can make the server run
// bcrypt. This counts every attempt.
const confirmationLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  // Failures already spend the per-user budget below; this bounds successes.
  skipFailedRequests: true,
  keyGenerator: (req: any) => `confirm:${req.session?.userId ?? 'anonymous'}`,
  message: { error: 'Too many confirmation requests, please try again later.' },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts, please try again later.' },
});

const LOCKOUT_WINDOW_MS = 10 * 60 * 1000;
const LOCKOUT_MAX      = 10;
const TWO_FACTOR_WINDOW_MS = 10 * 60 * 1000;
const TWO_FACTOR_MAX      = 6;

const verifyTwoFactorLimiter = rateLimit({
  windowMs: TWO_FACTOR_WINDOW_MS,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many two-factor verification attempts, please try again later.' },
});

async function serializeUser(user: any) {
  // Effective permissions: legacy per-user column OR role grant (async now).
  const perms = await effectivePermissions(user);
  return {
    id: user.id,
    username: user.username,
    isAdmin: !!user.is_admin,
    twoFactorEnabled: !!user.totp_enabled,
    require2fa: !!user.require_2fa,
    roleId: user.role_id || null,
    canProvision: perms.can_provision,
    canCreateVms: perms.can_create_vms,
    permissions: {
      // Fleet reach, split (issue #73): seeAllVms is read-only, canOperateAllVms
      // is what carries power/console/edit rights across every VM.
      seeAllVms: perms.see_all_vms,
      canOperateAllVms: perms.can_operate_all_vms,
      canManageHosts: perms.can_manage_hosts,
      canManageFirewalls: perms.can_manage_firewalls,
      canManagePortForwards: perms.can_manage_port_forwards,
      canManageVlans: perms.can_manage_vlans,
      canManagePolicies: perms.can_manage_policies,
      canManageTemplates: perms.can_manage_templates,
      canManageUsers: perms.can_manage_users,
      canManageAssignments: perms.can_manage_assignments,
      canViewAuditLog: perms.can_view_audit_log,
      canEditVmHardware: perms.can_edit_vm_hardware,
      canManageWebsites: perms.can_manage_websites,
      canManagePublicIps: perms.can_manage_public_ips,
    },
  };
}

// credentialsVersion must come from the same row read that verified the
// password, so loadSessionUser rejects the session if credentials changed since.
function startUserSession(req: any, user: any, { twoFactorEnrollmentOnly = false, credentialsVersion = user.credentials_version ?? 0 } = {}) {
  req.session.userId = user.id;
  req.session.credentialsVersion = credentialsVersion;
  req.session.username = user.username;
  req.session.isAdmin = !!user.is_admin;
  req.session.twoFactorEnrollmentOnly = twoFactorEnrollmentOnly;
  req.session.reauthenticatedAt = Date.now();
  req.session.createdAt ||= Date.now();
  req.session.lastSeenAt = Date.now();
  req.session.clientIp = String(req.ip || '').slice(0, 128);
  req.session.userAgent = String(req.headers['user-agent'] || '').slice(0, 256);
}

function clearPendingAuth(req: any) {
  delete req.session.pendingUserId;
  delete req.session.pendingUsername;
  delete req.session.pendingIsAdmin;
  delete req.session.pendingCredentialsVersion;
}

function regenerateSession(req: any): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err: unknown) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

// ─── 2FA attempt limiter (two_factor_attempts) ───────────────────────────────
// attempted_at is stored as epoch-ms (bigint mode:number), not a timestamp.
// Redesign R8: each accounting touch is one short transaction so the prune,
// count, and insert observe a single consistent window.

// Reserve one attempt before the code is checked, so parallel guesses cannot all
// read a count under the limit. Returns how many attempts are now in the window,
// or null when the budget is already spent. A success clears the rows.
async function reserveTwoFactorAttempt(userId: number, username: string): Promise<number | null> {
  const now = Date.now();
  const windowStart = now - TWO_FACTOR_WINDOW_MS;
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(209, ${Number(userId)})`);
    await tx.delete(twoFactorAttempts).where(lt(twoFactorAttempts.attempted_at, windowStart));
    const [{ c }] = await tx
      .select({ c: count() })
      .from(twoFactorAttempts)
      .where(and(eq(twoFactorAttempts.username, username), gt(twoFactorAttempts.attempted_at, windowStart)));
    if (c >= TWO_FACTOR_MAX) return null;
    await tx.insert(twoFactorAttempts).values({ username, attempted_at: now });
    return c + 1;
  });
}

async function clearTwoFactorAttempts(username: string): Promise<void> {
  await db.delete(twoFactorAttempts).where(eq(twoFactorAttempts.username, username));
}

// Signed-in credential confirmations (reauthenticate, change-password, 2FA
// toggles) share one per-user failure budget so a session cookie alone cannot
// brute-force the password or TOTP. Keyed by user id, not username: a rename
// needs no confirmation and would otherwise reset the counter. Deliberately
// not behind the shared per-IP verifyTwoFactorLimiter: anonymous traffic from
// the same address must not be able to lock signed-in users out.
const confirmationKey = (req: any) => `user:${req.session.userId}`;

// Reserve one attempt from the budget *before* checking the credential; a
// success clears it. The per-user advisory lock serializes count+insert so
// parallel requests cannot all observe a count under the limit.
async function reserveConfirmationAttempt(req: any): Promise<boolean> {
  const key = confirmationKey(req);
  const now = Date.now();
  const windowStart = now - TWO_FACTOR_WINDOW_MS;
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(209, ${Number(req.session.userId)})`);
    await tx.delete(twoFactorAttempts).where(lt(twoFactorAttempts.attempted_at, windowStart));
    const [{ c }] = await tx
      .select({ c: count() })
      .from(twoFactorAttempts)
      .where(and(eq(twoFactorAttempts.username, key), gt(twoFactorAttempts.attempted_at, windowStart)));
    if (c >= TWO_FACTOR_MAX) return false;
    await tx.insert(twoFactorAttempts).values({ username: key, attempted_at: now });
    return true;
  });
}

const CONFIRMATION_LOCKED = { error: 'Too many failed confirmation attempts. Try again in 10 minutes.', code: 'CONFIRMATION_LOCKED' };

// ─── Login ────────────────────────────────────────────────────────────────────

// Dummy hash compared against when the username doesn't exist, so unknown and
// known usernames take the same time (blocks user enumeration via timing).
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('homelabrrr-timing-equalizer', 10);

router.post('/login', loginLimiter, async (req, res, next) => {
  try { validateObject(req.body, { fields: ['username', 'password'], required: ['username', 'password'] }); }
  catch (err: any) { return res.status(400).json({ error: err.message, code: err.code, field: err.field }); }
  const { username, password } = req.body;
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  const now = Date.now();
  const windowStart = now - LOCKOUT_WINDOW_MS;
  // Lockout is scoped to (username, ip) — a username-only lockout lets any
  // unauthenticated party lock an arbitrary account (targeted DoS) with a
  // handful of bad passwords. Requires TRUST_PROXY to match the real proxy
  // hop count so req.ip is the actual client.
  const clientIp = String(req.ip || '');

  // A wrong TRUST_PROXY makes every client resolve to the same proxy address,
  // which turns this per-IP lockout back into the global one issue #11 removed.
  // Warn loudly (once per process) — but keep applying the lockout: dropping it
  // in this state would be the weaker option, because a client that can reach
  // the portal from a private address can *force* the "suspicious" verdict by
  // forging X-Forwarded-For, and would then be brute-forcing with no lockout at
  // all. A misconfiguration must never be a cheaper bypass than the protection.
  warnIfProxyMismatch(req);

  // Prune, count the in-window (username, ip) attempts and reserve this one in
  // one short transaction, so parallel requests cannot all pass the same count.
  // attempted_at is epoch-ms.
  const attemptCount = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(212, hashtext(${`${username}|${clientIp}`}))`);
    await tx.delete(loginAttempts).where(lt(loginAttempts.attempted_at, windowStart));
    const [{ c }] = await tx
      .select({ c: count() })
      .from(loginAttempts)
      .where(and(
        eq(loginAttempts.username, username),
        eq(loginAttempts.ip, clientIp),
        gt(loginAttempts.attempted_at, windowStart),
      ));
    if (c < LOCKOUT_MAX) await tx.insert(loginAttempts).values({ username, ip: clientIp, attempted_at: now });
    return c;
  });

  if (attemptCount >= LOCKOUT_MAX) {
    return res.status(423).json({ error: 'Too many failed attempts for this account from your address. Try again in 10 minutes or contact an admin.' });
  }

  const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);
  const passwordOk = await bcrypt.compare(password, user ? user.password : DUMMY_PASSWORD_HASH);
  if (!user || !passwordOk) {
    // The name is whatever an anonymous caller typed: reduce it before it
    // reaches the audit trail or a Discord message.
    const shownName = username.replace(/[^A-Za-z0-9._@-]/g, '?').slice(0, 64);
    await logAudit({ session: { username: shownName }, headers: req.headers, ip: req.ip } as any, 'login_failed', shownName, '');
    const remaining = LOCKOUT_MAX - (attemptCount + 1);
    if (remaining <= 0) {
      // This failed attempt just tripped the lockout — notify once (subsequent
      // attempts short-circuit at the guard above, so this fires a single time).
      notify('security.lockout', {
        domain: shownName,
        accountUserId: user?.id,
        status: 'locked out',
        detail: `Account locked after ${LOCKOUT_MAX} failed logins from ${clientIp || 'unknown address'}`,
        url: portalLink('/admin/audit-log'),
      });
      return res.status(423).json({ error: 'Too many failed attempts for this account from your address. Try again in 10 minutes or contact an admin.' });
    }
    return res.status(401).json({ error: `Invalid credentials (${remaining} attempt${remaining !== 1 ? 's' : ''} remaining before lockout)` });
  }

  // Clear only this (username, ip) pair — clearing all rows would reset an
  // attacker's counter on another address every time the real user logs in.
  // Admin "Unlock" still clears every address for the account.
  await db.delete(loginAttempts).where(and(eq(loginAttempts.username, username), eq(loginAttempts.ip, clientIp)));

  try {
    await regenerateSession(req);

    // If 2FA is enabled, set a pending state and ask for the code
    if (user.totp_enabled) {
      req.session.pendingUserId = user.id;
      req.session.pendingUsername = user.username;
      req.session.pendingIsAdmin = !!user.is_admin;
      req.session.pendingCredentialsVersion = user.credentials_version;
      const [passkey] = await db
        .select({ id: webauthnCredentials.id })
        .from(webauthnCredentials)
        .where(eq(webauthnCredentials.user_id, user.id))
        .limit(1);
      const hasPasskey = !!passkey;
      return res.json({ requiresTwoFactor: true, methods: ['totp', ...(hasPasskey ? ['passkey'] : []), 'recovery'] });
    }

    if (user.require_2fa) {
      startUserSession(req, user, { twoFactorEnrollmentOnly: true });
      await logAudit(req, 'login', user.username, '2FA setup required');
      return res.json({
        ...(await serializeUser(user)),
        twoFactorSetupRequired: true,
      });
    }

    startUserSession(req, user);
    await logAudit(req, 'login', user.username, '');
    return res.json(await serializeUser(user));
  } catch (err) {
    return next(err);
  }
});

// ─── Verify 2FA code (completes login) ───────────────────────────────────────

router.post('/verify-2fa', verifyTwoFactorLimiter, async (req, res, next) => {
  if (!req.session.pendingUserId || !req.session.pendingUsername) {
    return res.status(400).json({ error: 'No pending authentication' });
  }
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: 'Code required' });

  const pendingUsername = req.session.pendingUsername;
  const attempts = await reserveTwoFactorAttempt(req.session.pendingUserId, pendingUsername);
  if (attempts === null) {
    clearPendingAuth(req);
    return res.status(423).json({ error: 'Two-factor verification locked — too many invalid codes. Sign in again in 10 minutes.' });
  }

  const [user] = await db.select().from(users).where(eq(users.id, req.session.pendingUserId)).limit(1);
  if (!user?.totp_enabled || !user.totp_secret) {
    clearPendingAuth(req);
    return res.status(400).json({ error: 'Invalid state' });
  }

  const isValid = verifyTotp(code, decryptSecret(user.totp_secret), user.id);
  if (!isValid) {
    const remaining = TWO_FACTOR_MAX - attempts;
    if (remaining <= 0) {
      clearPendingAuth(req);
      return res.status(423).json({ error: 'Two-factor verification locked — too many invalid codes. Sign in again in 10 minutes.' });
    }
    return res.status(401).json({ error: `Invalid code (${remaining} attempt${remaining !== 1 ? 's' : ''} remaining before lockout)` });
  }

  await clearTwoFactorAttempts(pendingUsername);

  try {
    const credentialsVersion = req.session.pendingCredentialsVersion ?? 0;
    await regenerateSession(req);
    startUserSession(req, user, { credentialsVersion });
    await logAudit(req, 'login', user.username, '2FA verified');
    return res.json(await serializeUser(user));
  } catch (err) {
    return next(err);
  }
});

// ─── Invite links (public self-registration) ─────────────────────────────────
// These routes are intentionally NOT behind requireAuth — an invitee is
// anonymous until they redeem. Rate-limited like login to blunt token guessing
// and account-creation spam. Tokens are looked up by hash only.

const inviteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many invite attempts, please try again later.' },
});

async function loadInviteByToken(token: any) {
  if (!token) return null;
  const [invite] = await db.select().from(invites).where(eq(invites.token_hash, hashInviteToken(token))).limit(1);
  return invite ?? null;
}

function inviteErrorResponse(status: string) {
  switch (status) {
    case 'used':    return { code: 410, error: 'This invite has already been used.' };
    case 'expired': return { code: 410, error: 'This invite has expired.' };
    case 'revoked': return { code: 410, error: 'This invite has been revoked.' };
    default:        return { code: 404, error: 'Invite not found.' };
  }
}

// Validate an invite and return a safe preset summary (no secrets, no token)
router.get('/invite/:token', inviteLimiter, async (req, res) => {
  const invite = await loadInviteByToken(req.params.token);
  const status = inviteStatus(invite);
  if (status !== 'open') {
    const r = inviteErrorResponse(status);
    return res.status(r.code).json({ error: r.error });
  }
  res.json({
    valid: true,
    requires2fa: !!invite!.require_2fa,
    expiresAt: invite!.expires_at,
    invitedBy: invite!.created_by_username || null,
    // invites.preset is jsonb — it arrives as an object already (no JSON.parse).
    preset: await summarizeInvitePreset(invite!.preset as StoredInvitePreset),
  });
});

// An open invite must not outlive the authority of whoever generated it: a
// deleted, demoted or stripped creator's links would otherwise still mint
// accounts. A preset that grants anything needs an admin creator.
async function inviteCreatorStillAllowed(tx: any, invite: any, preset: any): Promise<boolean> {
  // A creator id cleared by the foreign key means the account is gone.
  if (!invite.created_by) return !invite.created_by_username;
  const [creator] = await tx.select().from(users).where(eq(users.id, invite.created_by)).limit(1);
  if (!creator) return false;
  if (creator.is_admin) return true;
  const grants = !!preset.isAdmin || preset.roleId != null || preset.maxCores != null || preset.maxMemoryGb != null
    || preset.maxStorageGb != null || (preset.vlanIds || []).length > 0 || (preset.vms || []).length > 0 || Object.values(preset.permissions || {}).some(Boolean);
  if (grants) return false;
  return (await effectivePermissions(creator)).can_manage_users;
}

// Redeem an invite: create the account with EXACTLY the preset's grants inside
// a single transaction, then mark the invite used and log the user straight in.
router.post('/invite/:token', inviteLimiter, async (req, res, next) => {
  const invite = await loadInviteByToken(req.params.token);
  const status = inviteStatus(invite);
  if (status !== 'open') {
    const r = inviteErrorResponse(status);
    return res.status(r.code).json({ error: r.error });
  }

  let username;
  let password;
  // Username policy identical to admin-created users (non-empty + unique);
  // password is policy-checked to a minimum length for self-registration.
  try {
    username = validateUsername(req.body?.username);
    password = validatePassword(req.body?.password);
  } catch (err: any) {
    return res.status(400).json({ error: err.message, code: err.code, field: err.field });
  }

  // preset is a jsonb object (no JSON.parse); flags are real booleans now.
  const preset: any = invite!.preset || {};
  // The suggested name was checked when the link was made.
  if (username !== preset.username && await usernameCollidesWithVmTag(username)) {
    return res.status(400).json({ error: 'That username is not available', field: 'username' });
  }

  let checked;
  try { checked = await stillTheSameVms(preset.vms); }
  catch (err) {
    if (err instanceof MemberError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
  const { vms: wanted, gone } = checked;
  const hash = await bcrypt.hash(password, 10);
  const require2fa = !!invite!.require_2fa;

  let newUser;
  let given: MemberVm[] = [];
  const notGiven = gone;
  try {
    newUser = await db.transaction(async (tx) => {
      // Re-check inside the transaction to close the double-redeem race.
      const [fresh] = await tx.select().from(invites).where(eq(invites.id, invite!.id)).limit(1).for('update');
      if (inviteStatus(fresh) !== 'open') {
        const err: any = new Error('INVITE_CONSUMED');
        err.code = 'INVITE_CONSUMED';
        throw err;
      }
      if (!await inviteCreatorStillAllowed(tx, fresh, preset)) {
        const err: any = new Error('INVITE_CONSUMED');
        err.code = 'INVITE_CREATOR_REVOKED';
        throw err;
      }
      const member = await createMember(tx, {
        username, passwordHash: hash, require2fa, preset: { ...preset, vms: wanted }, onTaken: (vm) => notGiven.push(vm),
      });
      given = member.vms;
      await tx
        .update(invites)
        .set({
          used_at: new Date(), used_by: member.user.id, used_by_username: username,
          // For the list of invites: what could not be handed over any more.
          ...(notGiven.length ? { preset: { ...preset, notGiven } } : {}),
        })
        .where(eq(invites.id, invite!.id));
      return member.user;
    });
  } catch (err: any) {
    if (err.code === 'INVITE_CONSUMED') {
      return res.status(410).json({ error: 'This invite has already been used.' });
    }
    if (err.code === 'INVITE_CREATOR_REVOKED') {
      return res.status(410).json({ error: 'This invite is no longer valid — ask for a new one.' });
    }
    if (isUniqueViolation(err)) {
      return res.status(400).json({ error: 'Username already exists' });
    }
    return next(err);
  }

  void tagMemberVms(given);
  const names = (vms: MemberVm[]) => vms.map((vm) => `${vm.node}/${vm.vmid}`).join(', ');
  const detail = [
    `invite #${invite!.id}`, require2fa && '2FA enrollment required', given.length && `VMs: ${names(given)}`, notGiven.length && `no longer free: ${names(notGiven)}`,
  ].filter(Boolean).join(' · ');
  try {
    await regenerateSession(req);
    if (require2fa) {
      // Land in the existing enrollment-only gate — must set up 2FA first.
      startUserSession(req, newUser, { twoFactorEnrollmentOnly: true });
      await logAudit(req, 'invite_consumed', username, detail);
      return res.json({ ...(await serializeUser(newUser)), twoFactorSetupRequired: true });
    }
    startUserSession(req, newUser);
    await logAudit(req, 'invite_consumed', username, detail);
    return res.json(await serializeUser(newUser));
  } catch (err) {
    return next(err);
  }
});

// ─── Logout ───────────────────────────────────────────────────────────────────

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

// ─── Current user ─────────────────────────────────────────────────────────────

router.get('/me', async (req, res) => {
  if (!req.session?.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const [user] = await db.select().from(users).where(eq(users.id, req.session.userId)).limit(1);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json({
    ...(await serializeUser(user)),
    twoFactorSetupRequired: !!req.session.twoFactorEnrollmentOnly,
  });
});

// ─── Self-service account changes ────────────────────────────────────────

// Wrong confirmation credentials supplied by an already-signed-in user are a
// failed check on the request, not an expired session, so they answer 403 with
// this code rather than 401. A 401 here is indistinguishable from a dead
// session to the frontend's api.js interceptor, which bounces the user to
// /login and throws away the form they were filling in. 401 remains reserved
// for "you are not signed in".
const CONFIRMATION_FAILED = 'CONFIRMATION_FAILED';

router.put('/change-username', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  let username;
  try { username = validateUsername(req.body?.username); }
  catch (err: any) { return res.status(400).json({ error: err.message, code: err.code, field: err.field }); }
  const previous = req.session.username;
  if (await usernameCollidesWithVmTag(username)) {
    return res.status(400).json({ error: 'That name is already used as a tag in Proxmox — choose another' });
  }
  try {
    await db.update(users).set({ username }).where(eq(users.id, req.session.userId));
    req.session.username = username;
    await logAudit(req, 'username_changed', username, `from=${previous}`);
    // Re-stamp the PVE owner tag on this user's VMs; the old username is
    // gone from the users table, so pass it as retired.
    const vms = await db
      .select({ node: vmAssignments.node, vmid: vmAssignments.vmid })
      .from(vmAssignments)
      .where(eq(vmAssignments.user_id, req.session.userId));
    for (const vm of vms) {
      syncVmTagsSafe(vm.node, vm.vmid, { retired: [previous].filter(Boolean) });
    }
    res.json({ ok: true });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(400).json({ error: 'Username already taken' });
    throw err;
  }
});

router.put('/change-password', requireAuth, requireInteractiveSession, confirmationLimiter, async (req, res) => {
  try { validateObject(req.body, { fields: ['currentPassword', 'newPassword'], required: ['currentPassword', 'newPassword'] }); }
  catch (err: any) { return res.status(400).json({ error: err.message, code: err.code, field: err.field }); }
  const { currentPassword } = req.body;
  let newPassword;
  if (typeof currentPassword !== 'string' || !currentPassword || !req.body?.newPassword) return res.status(400).json({ error: 'Current and new password required' });
  try { newPassword = validatePassword(req.body?.newPassword, 'newPassword'); }
  catch (err: any) { return res.status(400).json({ error: err.message, code: err.code, field: err.field }); }

  const [user] = await db.select({ password: users.password }).from(users).where(eq(users.id, req.session.userId)).limit(1);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!await reserveConfirmationAttempt(req)) return res.status(423).json(CONFIRMATION_LOCKED);
  if (!await bcrypt.compare(currentPassword, user.password)) {
    return res.status(403).json({ error: 'Current password is incorrect', code: CONFIRMATION_FAILED });
  }
  await clearTwoFactorAttempts(confirmationKey(req));

  const hash = await bcrypt.hash(newPassword, 10);
  // A changed password must end every other sign-in, or a stolen session outlives it.
  const { version, revoked } = await changeCredentials(db, req.session.userId, { password: hash }, req.sessionID);
  req.session.credentialsVersion = version;
  req.session.reauthenticatedAt = Date.now();
  await logAudit(req, 'password_changed', req.session.username, `revoked_sessions=${revoked}`);
  res.json({ ok: true, revokedSessions: revoked });
});

router.post('/reauthenticate', requireAuth, requireInteractiveSession, confirmationLimiter, async (req, res) => {
  try { validateObject(req.body, { fields: ['password', 'code'], required: ['password'] }); }
  catch (err: any) { return res.status(400).json({ error: err.message, code: err.code, field: err.field }); }
  const { password, code = '' } = req.body || {};
  const [user] = await db
    .select({ password: users.password, totp_enabled: users.totp_enabled, totp_secret: users.totp_secret })
    .from(users)
    .where(eq(users.id, req.session.userId))
    .limit(1);
  if (!await reserveConfirmationAttempt(req)) return res.status(423).json(CONFIRMATION_LOCKED);
  if (!user || !await bcrypt.compare(String(password || ''), user.password)) {
    return res.status(403).json({ error: 'Password confirmation failed', code: CONFIRMATION_FAILED });
  }
  if (user.totp_enabled) {
    const valid = verifyTotp(code, decryptSecret(user.totp_secret), req.session.userId);
    if (!valid) return res.status(403).json({ error: 'Second-factor confirmation failed', code: CONFIRMATION_FAILED });
  }
  await clearTwoFactorAttempts(confirmationKey(req));
  req.session.reauthenticatedAt = Date.now();
  await logAudit(req, 'session_reauthenticated', req.session.username, '');
  res.json({ ok: true, validForSeconds: 900 });
});

// ─── 2FA management (requires existing full session) ─────────────────────────

// Generate a new secret and return a QR code (does NOT enable 2FA yet)
router.post('/2fa/setup', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const [user] = await db.select({ username: users.username, totp_enabled: users.totp_enabled }).from(users).where(eq(users.id, req.session.userId)).limit(1);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  // Never let setup clobber an active second factor — otherwise a single call
  // silently disables 2FA (totp_enabled=false) even if enrollment is never finished.
  if (user.totp_enabled) {
    return res.status(400).json({ error: '2FA is already enabled — disable it first to re-enroll' });
  }
  const secret = generateTotpSecret();
  const otpauth = totpKeyUri(user.username, secret);

  // Store secret temporarily — not active until /2fa/enable confirms it
  await db.update(users).set({ totp_secret: encryptSecret(secret), totp_enabled: false }).where(eq(users.id, req.session.userId));
  await logAudit(req, '2fa_setup_started', user.username, '');

  try {
    const qrDataUrl = await QRCode.toDataURL(otpauth);
    res.json({ secret, qrDataUrl });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate QR code' });
  }
});

// Verify code and activate 2FA
router.post('/2fa/enable', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: 'Code required' });

  const [user] = await db.select({ totp_secret: users.totp_secret, totp_enabled: users.totp_enabled }).from(users).where(eq(users.id, req.session.userId)).limit(1);
  if (!user?.totp_secret) return res.status(400).json({ error: 'Run setup first' });
  if (user.totp_enabled) return res.status(400).json({ error: '2FA is already enabled' });

  if (!await reserveConfirmationAttempt(req)) return res.status(423).json(CONFIRMATION_LOCKED);
  const isValid = verifyTotp(code, decryptSecret(user.totp_secret));
  if (!isValid) return res.status(400).json({ error: 'Invalid code — try again' });
  // No budget reset here: this code is for a factor the caller just enrolled,
  // which proves nothing about the account's existing credentials.

  // One transaction: 2FA is never on without its backup codes.
  const { version, revoked, codes } = await db.transaction(async (tx) => ({
    ...(await changeCredentials(tx, req.session.userId, { totp_enabled: true }, req.sessionID)),
    codes: await replaceRecoveryCodes(req.session.userId, tx),
  }));
  req.session.credentialsVersion = version;
  req.session.twoFactorEnrollmentOnly = false;
  await logAudit(req, '2fa_enabled', req.session.username, `revoked_sessions=${revoked}`);
  res.json({ ok: true, revokedSessions: revoked, recoveryCodes: codes });
});

// Disable 2FA (requires current TOTP code to confirm)
router.post('/2fa/disable', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: 'Code required' });

  const [user] = await db
    .select({ totp_secret: users.totp_secret, totp_enabled: users.totp_enabled, require_2fa: users.require_2fa })
    .from(users)
    .where(eq(users.id, req.session.userId))
    .limit(1);
  if (!user?.totp_enabled) return res.status(400).json({ error: '2FA is not enabled' });
  if (user.require_2fa) return res.status(403).json({ error: 'Your account is required to keep 2FA enabled' });

  if (!await reserveConfirmationAttempt(req)) return res.status(423).json(CONFIRMATION_LOCKED);
  const isValid = verifyTotp(code, decryptSecret(user.totp_secret));
  if (!isValid) return res.status(400).json({ error: 'Invalid code' });
  // No budget reset either: a session could have enrolled this factor itself.

  const { version, revoked } = await changeCredentials(db, req.session.userId, { totp_enabled: false, totp_secret: null }, req.sessionID);
  req.session.credentialsVersion = version;
  await logAudit(req, '2fa_disabled', req.session.username, `revoked_sessions=${revoked}`);
  res.json({ ok: true, revokedSessions: revoked });
});

// ─── Passkeys, recovery codes, and active sessions ─────────────────────────

function webauthnConfig(req: any) {
  return resolveWebauthnConfig({
    configuredOrigin: process.env.WEBAUTHN_ORIGIN || '',
    allowedOrigin: process.env.ALLOWED_ORIGIN || '',
    protocol: req.protocol,
    host: req.get('host'),
    rpID: process.env.WEBAUTHN_RP_ID || '',
    rpName: process.env.WEBAUTHN_RP_NAME || '',
  });
}

async function credentialsForUser(userId: number) {
  return db
    .select({
      id: webauthnCredentials.id,
      name: webauthnCredentials.name,
      public_key: webauthnCredentials.public_key,
      counter: webauthnCredentials.counter,
      transports: webauthnCredentials.transports,
      device_type: webauthnCredentials.device_type,
      backed_up: webauthnCredentials.backed_up,
      created_at: webauthnCredentials.created_at,
      last_used_at: webauthnCredentials.last_used_at,
    })
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.user_id, userId))
    .orderBy(desc(webauthnCredentials.created_at));
}

function publicCredential(row: any) {
  return {
    id: row.id,
    name: row.name,
    // transports is jsonb — already an array (no JSON.parse).
    transports: row.transports || [],
    deviceType: row.device_type,
    backedUp: !!row.backed_up,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

router.get('/passkeys', requireAuth, requireInteractiveSession, async (req, res) => {
  res.json((await credentialsForUser(req.session.userId)).map(publicCredential));
});

router.post('/passkeys/register/options', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const [user] = await db.select({ id: users.id, username: users.username }).from(users).where(eq(users.id, req.session.userId)).limit(1);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const { rpID, rpName } = webauthnConfig(req);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: user.username,
    userID: new TextEncoder().encode(String(user.id)),
    attestationType: 'none',
    excludeCredentials: (await credentialsForUser(user.id)).map((credential) => ({
      id: credential.id,
      transports: (credential.transports || []) as any,
    })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  req.session.webauthnRegistrationChallenge = options.challenge;
  res.json(options);
});

router.post('/passkeys/register/verify', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const challenge = req.session.webauthnRegistrationChallenge;
  if (!challenge) return res.status(400).json({ error: 'Passkey registration challenge expired' });
  const { origin, rpID } = webauthnConfig(req);
  const verification = await verifyRegistrationResponse({
    response: req.body?.credential,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
  });
  delete req.session.webauthnRegistrationChallenge;
  if (!verification.verified || !verification.registrationInfo) return res.status(400).json({ error: 'Passkey verification failed' });

  const name = String(req.body?.name || 'Passkey').trim().slice(0, 64) || 'Passkey';
  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  // public_key is bytea (Buffer in/out); transports is jsonb (array, no stringify).
  await db.insert(webauthnCredentials).values({
    id: credential.id,
    user_id: req.session.userId,
    name,
    public_key: Buffer.from(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports || [],
    device_type: credentialDeviceType || '',
    backed_up: !!credentialBackedUp,
  });
  await logAudit(req, 'passkey_registered', name, credential.id.slice(0, 12));
  res.status(201).json(publicCredential((await credentialsForUser(req.session.userId)).find((row) => row.id === credential.id)));
});

router.delete('/passkeys/:id', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const credential = await removeWebauthnCredential(db, req.session.userId, req.params.id);
  if (!credential) return res.status(404).json({ error: 'Passkey not found' });
  await logAudit(req, 'passkey_removed', credential.name, credential.id.slice(0, 12));
  res.json({ ok: true });
});

router.post('/passkeys/authentication/options', async (req, res) => {
  const userId = req.session.pendingUserId || req.session.userId;
  if (!userId) return res.status(400).json({ error: 'No pending authentication' });
  const credentials = await credentialsForUser(userId);
  if (!credentials.length) return res.status(400).json({ error: 'No passkey is registered for this account' });
  const { rpID } = webauthnConfig(req);
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'preferred',
    allowCredentials: credentials.map((credential) => ({ id: credential.id, transports: (credential.transports || []) as any })),
  });
  req.session.webauthnAuthenticationChallenge = options.challenge;
  res.json(options);
});

router.post('/passkeys/authentication/verify', verifyTwoFactorLimiter, async (req, res, next) => {
  const userId = req.session.pendingUserId || req.session.userId;
  const challenge = req.session.webauthnAuthenticationChallenge;
  if (!userId || !challenge) return res.status(400).json({ error: 'Passkey authentication challenge expired' });
  const response = req.body?.credential;
  const [row] = await db
    .select()
    .from(webauthnCredentials)
    .where(and(eq(webauthnCredentials.id, response?.id ?? ''), eq(webauthnCredentials.user_id, userId)))
    .limit(1);
  if (!row) return res.status(400).json({ error: 'Passkey is not registered for this account' });
  const { origin, rpID } = webauthnConfig(req);
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential: {
      id: row.id,
      // public_key is bytea (Buffer) — @simplewebauthn wants a Uint8Array.
      publicKey: new Uint8Array(row.public_key),
      counter: row.counter,
      transports: (row.transports || []) as any,
    },
  });
  delete req.session.webauthnAuthenticationChallenge;
  if (!verification.verified) return res.status(401).json({ error: 'Passkey verification failed' });
  await db
    .update(webauthnCredentials)
    .set({ counter: verification.authenticationInfo.newCounter, last_used_at: new Date() })
    .where(eq(webauthnCredentials.id, row.id));

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (req.session.pendingUserId) {
    try {
      const credentialsVersion = req.session.pendingCredentialsVersion ?? 0;
      await regenerateSession(req);
      startUserSession(req, user, { credentialsVersion });
      await logAudit(req, 'login', user.username, 'passkey verified');
      return res.json(await serializeUser(user));
    } catch (err) { return next(err); }
  }
  req.session.reauthenticatedAt = Date.now();
  res.json({ ok: true });
});

// Replaces the user's recovery codes with 10 fresh ones; only hashes are stored.
async function replaceRecoveryCodes(userId: number, database: Pick<typeof db, 'transaction'> = db): Promise<string[]> {
  const codes = Array.from({ length: 10 }, () => {
    const raw = crypto.randomBytes(8).toString('hex').toUpperCase();
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12)}`;
  });
  await database.transaction(async (tx) => {
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.user_id, userId));
    await tx.insert(recoveryCodes).values(codes.map((code) => ({ user_id: userId, code_hash: hashRecoveryCode(code) })));
  });
  return codes;
}

router.get('/recovery-codes', requireAuth, requireInteractiveSession, async (req, res) => {
  const [row] = await db
    .select({ remaining: count(), created_at: max(recoveryCodes.created_at) })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.user_id, req.session.userId), isNull(recoveryCodes.used_at)));
  res.json({ remaining: row.remaining, createdAt: row.created_at });
});

router.post('/recovery-codes', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const codes = await replaceRecoveryCodes(req.session.userId);
  await logAudit(req, 'recovery_codes_regenerated', req.session.username, '10 codes');
  res.status(201).json({ codes });
});

router.delete('/recovery-codes', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  await db.delete(recoveryCodes).where(eq(recoveryCodes.user_id, req.session.userId));
  await logAudit(req, 'recovery_codes_revoked', req.session.username, '');
  res.json({ ok: true });
});

router.post('/verify-recovery-code', verifyTwoFactorLimiter, async (req, res, next) => {
  const userId = req.session.pendingUserId;
  const pendingUsername = req.session.pendingUsername;
  if (!userId || !pendingUsername) return res.status(400).json({ error: 'No pending authentication' });
  // Same per-username budget as TOTP: recovery codes can't be guessed around the lockout.
  const attempts = await reserveTwoFactorAttempt(userId, pendingUsername);
  if (attempts === null) {
    clearPendingAuth(req);
    return res.status(423).json({ error: 'Two-factor verification locked — too many invalid codes. Sign in again in 10 minutes.' });
  }
  const hash = hashRecoveryCode(req.body?.code);
  if (!(await consumeRecoveryCode(db, userId, hash))) {
    if (attempts >= TWO_FACTOR_MAX) clearPendingAuth(req);
    return res.status(attempts >= TWO_FACTOR_MAX ? 423 : 401).json({ error: 'Invalid or already-used recovery code' });
  }
  await clearTwoFactorAttempts(pendingUsername);
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  try {
    const credentialsVersion = req.session.pendingCredentialsVersion ?? 0;
    await regenerateSession(req);
    startUserSession(req, user, { credentialsVersion });
    await logAudit(req, 'login', user.username, 'recovery code used');
    return res.json(await serializeUser(user));
  } catch (err) { return next(err); }
});

router.get('/sessions', requireAuth, requireInteractiveSession, async (req, res) => {
  const rows = await db.select({ sid: sessions.sid, sess: sessions.sess, expire: sessions.expire }).from(sessions);
  const list = rows
    .map((row) => parseStoredSession(row, req.sessionID))
    .filter((row): row is NonNullable<typeof row> => row?.userId === req.session.userId)
    .map(({ userId, ...row }) => row);
  res.json(list);
});

router.delete('/sessions/:id', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const result = await revokeStoredSession(db, req.session.userId, req.params.id, req.sessionID);
  if (result.current) return res.status(400).json({ error: 'Use logout to end the current session' });
  if (result.missing) return res.status(404).json({ error: 'Session not found' });
  await logAudit(req, 'session_revoked', result.session!.id.slice(0, 12), '');
  res.json({ ok: true });
});

router.delete('/sessions', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const revoked = await revokeOtherStoredSessions(db, req.session.userId, req.sessionID);
  await logAudit(req, 'sessions_revoked_all', req.session.username, `revoked=${revoked}`);
  res.json({ ok: true, revoked });
});

// ─── Personal API tokens ─────────────────────────────────────────────────────
// Token management is interactive-session only — a token can never mint, list,
// or revoke tokens (nor manage passwords / 2FA above).

const TOKEN_NAME_MAX = 64;
const TOKEN_EXPIRY_PRESETS = new Set([7, 30, 90, 365]);

function serializeApiToken(row: any) {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    scopes: String(row.scopes || 'read').split(',').filter(Boolean),
    // expires_at is a Date now — compare instants directly.
    expired: !!row.expires_at && row.expires_at.getTime() < Date.now(),
  };
}

// List the caller's own tokens (never exposes the secret or its hash).
router.get('/tokens', requireAuth, requireInteractiveSession, async (req, res) => {
  const rows = await db
    .select({
      id: apiTokens.id, name: apiTokens.name, scopes: apiTokens.scopes,
      created_at: apiTokens.created_at, expires_at: apiTokens.expires_at, last_used_at: apiTokens.last_used_at,
    })
    .from(apiTokens)
    .where(eq(apiTokens.user_id, req.session.userId))
    .orderBy(desc(apiTokens.created_at));
  res.json(rows.map(serializeApiToken));
});

// What each right of a token is good for.
router.get('/tokens/guide', requireAuth, requireInteractiveSession, (_req, res) => { res.json(apiTokenGuide()); });

// Create a token. The plaintext secret is returned exactly once, here.
router.post('/tokens', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Token name required' });
  if (name.length > TOKEN_NAME_MAX) return res.status(400).json({ error: `Token name must be ${TOKEN_NAME_MAX} characters or fewer` });

  // Optional expiry expressed as a whole number of days from now.
  let expiresInDays = req.body?.expiresInDays;
  if (expiresInDays === '' || expiresInDays === undefined) expiresInDays = null;
  if (expiresInDays !== null) {
    expiresInDays = Number(expiresInDays);
    if (!Number.isInteger(expiresInDays) || expiresInDays <= 0 || !TOKEN_EXPIRY_PRESETS.has(expiresInDays)) {
      return res.status(400).json({ error: 'Invalid expiry — choose one of the offered durations or no expiry' });
    }
  }

  const [existing] = await db.select({ id: apiTokens.id }).from(apiTokens).where(and(eq(apiTokens.user_id, req.session.userId), eq(apiTokens.name, name))).limit(1);
  if (existing) return res.status(400).json({ error: 'You already have a token with that name' });

  const requestedScopes = Array.isArray(req.body?.scopes) ? [...new Set(req.body.scopes.map(String))] : ['read'];
  if (requestedScopes.length === 0 || requestedScopes.some((scope) => !API_TOKEN_SCOPES.has(scope as string))) {
    return res.status(400).json({ error: 'Invalid API token scope' });
  }
  if (requestedScopes.includes('admin') && !req.session.isAdmin) {
    return res.status(403).json({ error: 'Only administrators can create an admin-scoped API token' });
  }
  const scopes = requestedScopes.join(',');

  const secret = generateApiToken();
  const tokenHash = hashApiToken(secret);
  // Expiry is a computed Date bound as a normal parameter — never string-
  // interpolated into SQL. expiresInDays is whitelisted above.
  const expiresAt = expiresInDays !== null ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000) : null;

  const [created] = await db
    .insert(apiTokens)
    .values({ user_id: req.session.userId, name, token_hash: tokenHash, scopes, expires_at: expiresAt })
    .returning({ id: apiTokens.id });

  const [row] = await db
    .select({
      id: apiTokens.id, name: apiTokens.name, scopes: apiTokens.scopes,
      created_at: apiTokens.created_at, expires_at: apiTokens.expires_at, last_used_at: apiTokens.last_used_at,
    })
    .from(apiTokens)
    .where(eq(apiTokens.id, created.id))
    .limit(1);

  await logAudit(req, 'api_token_created', name, `${expiresInDays ? `expires in ${expiresInDays} days` : 'no expiry'}; scopes=${scopes}`);

  // `token` is the one and only time the plaintext is ever returned.
  res.status(201).json({ ...serializeApiToken(row), token: secret });
});

// Revoke one of the caller's own tokens.
router.delete('/tokens/:id', requireAuth, requireInteractiveSession, requireRecentReauthentication, async (req, res) => {
  const tokenId = Number(req.params.id);
  if (!Number.isInteger(tokenId)) return res.status(404).json({ error: 'Token not found' });
  const [token] = await db.select({ id: apiTokens.id, name: apiTokens.name }).from(apiTokens).where(and(eq(apiTokens.id, tokenId), eq(apiTokens.user_id, req.session.userId))).limit(1);
  if (!token) return res.status(404).json({ error: 'Token not found' });
  await db.delete(apiTokens).where(eq(apiTokens.id, token.id));
  await logAudit(req, 'api_token_revoked', token.name, '');
  res.json({ ok: true });
});

export default router;
