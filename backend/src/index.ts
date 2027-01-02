import express from 'express';
import session from 'express-session';
import { eq } from 'drizzle-orm';
import { db, closeDb } from './db/client.ts';
import { initDatabase } from './db/init.ts';
import { DrizzleSessionStore } from './db/sessionStore.ts';
import { sshKeys, users } from './db/schema/index.ts';
import { userCanPerformVmOp } from './utils/vmAccess.ts';
import cors from 'cors';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { execFile } from 'child_process';
import { v4 as uuidv4 } from 'uuid';
import { writeFile, readFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import authRoutes from './routes/auth.ts';
import adminRoutes from './routes/admin.ts';
import hardwareRoutes from './routes/hardware.ts';
import { startHardwareTelemetry, stopHardwareTelemetry, runHardwareTelemetryRetention } from './services/hardwareTelemetry.ts';
import powerControlRoutes from './routes/powerControl.ts';
import { startPowerControlWorker, stopPowerControlWorker } from './services/powerControlWorker.ts';
import vmRoutes, { vncSessions } from './routes/vms.ts';
import sshRoutes, { sshSessions } from './routes/ssh.ts';
import preferenceRoutes from './routes/preferences.ts';
import sftpRoutes from './routes/sftp.ts';
import provisionRoutes from './routes/provision.ts';
import migrateRoutes from './routes/migrate.ts';
import cloudImageRoutes from './routes/cloudimages.ts';
import isoRoutes from './routes/isos.ts';
import portalRoutes from './routes/portal.ts';
import searchRoutes from './routes/search.ts';
import requestRoutes from './routes/requests.ts';
import notificationRoutes from './routes/notifications.ts';
import { pollNodeHealth } from './utils/notify.ts';
import websiteRoutes, { startWebsiteMaintenance, stopWebsiteMaintenance } from './routes/websites.ts';
import workflowRoutes from './routes/workflows.ts';
import publicIpRoutes from './routes/publicIps.ts';
import operationsRoutes from './routes/operations.ts';
import energyDataRoutes from './routes/energyData.ts';
import electricityPricingRoutes from './routes/electricityPricing.ts';
import { getApplicablePrice, startElectricityPriceSync, stopElectricityPriceSync } from './services/electricityPricing.ts';
import type { ApplicablePowerPrice } from './services/powerPolicy.ts';
import energyRoutes from './routes/energy.ts';
import { startElOverblikScheduler, stopElOverblikScheduler } from './services/eloverblik.ts';
import paymentsWebhookRoutes from './routes/paymentsWebhook.ts';
import kofiWebhookRoutes from './routes/kofiWebhook.ts';
import paymentsRoutes from './routes/payments.ts';
import { startPaypalInboxWorker, stopPaypalInboxWorker, startPaypalReconciliation, stopPaypalReconciliation } from './services/paypal.ts';
import { startPaypalAllocationWorker, stopPaypalAllocationWorker } from './services/paypalAllocation.ts';
import { startKofiInboxWorker, stopKofiInboxWorker } from './services/kofi.ts';
import { seedAllFirewalls } from './workflows/store.ts';
import { proxySshShell } from './utils/sshConnect.ts';
import { endHeldConsoles } from './utils/consoleResume.ts';
import { decryptSecret, encryptSecret } from './utils/secrets.ts';
import { sendableCloseCode } from './utils/wsClose.ts';
import { decodeNodeRef } from './utils/nodeRef.ts';
import { sweepExpiredMaintenance } from './utils/nodeMaintenance.ts';
import { authenticateApiToken, enforceApiTokenScope } from './middleware/apiToken.ts';
import { loadSessionUser, requireAdmin, requireAuth } from './middleware/auth.ts';
import { parseTrustProxy } from './utils/proxyChain.ts';
import { trustProxyCheck, inspectProxyChain } from './middleware/trustProxyCheck.ts';
import { buildConfigReport, formatConfigReport } from './utils/configReport.ts';
import { startScheduler, stopScheduler, waitForSchedulerIdle } from './scheduler.ts';
import { startAlarmMonitor, stopAlarmMonitor } from './alarmMonitor.ts';
import { startHealthMonitor, stopHealthMonitor } from './healthMonitor.ts';
import { tellAccessChanges } from './services/accessNews.ts';
import { startMailDelivery, stopMailDelivery } from './utils/mail.ts';
import { startRebootScheduler, stopRebootScheduler } from './rebootScheduler.ts';
import { startVmBackupScheduler, stopVmBackupScheduler } from './vmBackupScheduler.ts';
import { collectBoundedBody } from './utils/boundedBody.ts';
import { revalidateConsoles, trackConsoleSocket } from './utils/consoleSockets.ts';
import { installConsoleRedaction, log, redactText, requestContext } from './utils/logger.ts';
import { csrfProtection } from './middleware/requestSecurity.ts';
import { liveness, metricsText, observeRequests, readiness } from './utils/observability.ts';
import { auditMutations } from './middleware/mutationAudit.ts';
import { runDatabaseMaintenance } from './services/databaseMaintenance.ts';
import { startBackupScheduler, waitForBackupIdle } from './services/backupService.ts';
import { globalErrorHandler } from './middleware/errorHandler.ts';
import { boundedDrain } from './utils/shutdown.ts';
import { stopAcceptingBackgroundWork, waitForBackgroundWork } from './services/backgroundWork.ts';
import { enforceTwoFactorEnrollmentOnly } from './middleware/twoFactorEnrollment.ts';

const app = express();
const server = createServer(app);
let shuttingDown = false;
installConsoleRedaction();

// Migrations, secret adoption, role seeding, crash-recovery sweeps, and the
// first-admin bootstrap all complete before any middleware or route can touch
// the database. Nothing below (and no imported module — conventions rule M12)
// may query at module scope.
await initDatabase();

app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || null;

app.use(requestContext);
app.use(observeRequests);
app.use((req, res, next) => {
  if (!shuttingDown) return next();
  res.set('Connection', 'close');
  return res.status(503).json({ error: 'Server is shutting down', requestId: req.requestId });
});
// Probes deliberately bypass cookie/session loading. Liveness answers only
// whether this process can serve HTTP; readiness performs the database/schema
// checks that decide whether the instance should receive application traffic.
app.get('/api/health', (_req, res) => res.json(liveness()));
app.get('/api/health/live', (_req, res) => res.json(liveness()));
app.get('/api/health/ready', async (_req, res) => {
  const status = await readiness();
  res.status(status.ok ? 200 : 503).json(status);
});
// The two unauthenticated provider ingresses run before JSON/CSRF/session middleware:
// PayPal needs the original bytes, Ko-fi posts a form. Nothing else under /api/payments is public.
app.use('/api/payments/paypal/webhook', paymentsWebhookRoutes);
app.use('/api/payments/kofi/webhook', kofiWebhookRoutes);
app.use(express.json({ limit: '1mb' }));
if (ALLOWED_ORIGIN) {
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      return origin === ALLOWED_ORIGIN ? cb(null, true) : cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  }));
}
// An empty/weak secret boots fine but yields trivially forgeable session
// signatures — fail fast instead (SECRET_ENCRYPTION_KEY is already asserted
// the same way in utils/secrets.js).
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16) {
  throw new Error('SESSION_SECRET must be set to a random string of at least 16 characters');
}

const sessionStore = new DrizzleSessionStore();
const sessionMiddleware = session({
  store: sessionStore,
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE !== 'false',
    maxAge: 24 * 60 * 60 * 1000,
  },
});
// A request carrying `Authorization: Bearer <token>` is authenticated by the
// API-token middleware, which sets a plain req.session-shaped context and skips
// the cookie session entirely (no session row/cookie is created for scripts).
// Everything else falls through to the normal cookie session middleware.
app.use((req, res, next) => {
  const authz = req.headers.authorization;
  if (authz && /^Bearer\s+/i.test(authz)) {
    return authenticateApiToken(req, res, next);
  }
  return sessionMiddleware(req, res, next);
});
app.use(enforceApiTokenScope);
app.use(csrfProtection({ allowedOrigin: ALLOWED_ORIGIN || '' }));

app.use(loadSessionUser);

// Compare the observed X-Forwarded-For hop count against TRUST_PROXY on the
// first few authenticated requests and warn once if they disagree — a wrong
// value silently breaks per-IP login lockout and audit attribution.
app.use(trustProxyCheck);
app.use(auditMutations);

app.use(enforceTwoFactorEnrollmentOnly);

app.use('/api/auth',  authRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/admin/operations', operationsRoutes);
app.use('/api/admin/energy-data', energyDataRoutes);
app.use('/api/admin/electricity-pricing', electricityPricingRoutes);
app.use('/api/energy', energyRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin/hardware-connections', hardwareRoutes);
app.use('/api/admin/power-control', powerControlRoutes);
app.use('/api/vms',   vmRoutes);
app.use('/api/ssh',   sshRoutes);
app.use('/api/sftp',  sftpRoutes);
app.use('/api/preferences', preferenceRoutes);
app.use('/api/provision', provisionRoutes);
app.use('/api/migrate', migrateRoutes);
app.use('/api/cloud-images', cloudImageRoutes);
app.use('/api/isos', isoRoutes);
app.use('/api/portal', portalRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/websites', websiteRoutes);
app.use('/api/workflows', workflowRoutes);
app.use('/api/public-ips', publicIpRoutes);
app.get('/api/metrics', requireAdmin, async (_req, res) => {
  res.type('text/plain; version=0.0.4').send(await metricsText({
    vncWebSockets: vncWss.clients.size,
    sshWebSockets: sshWss.clients.size,
  }));
});

// Self-diagnosis for the reverse-proxy chain: what address does the portal
// actually see for *this* caller, how many X-Forwarded-For hops arrived, and
// does that match TRUST_PROXY? Auth-gated — it reflects request headers back,
// so it must only ever describe the caller's own request. Nothing beyond the
// caller's request metadata and the configured hop count is returned.
app.get('/api/health/client-ip', requireAuth, (req, res) => {
  const analysis = inspectProxyChain(req);
  res.json({
    ip: req.ip || '',
    forwardedFor: String(req.headers['x-forwarded-for'] || ''),
    hops: analysis.hops,
    trustProxy: process.env.TRUST_PROXY || '(default 1)',
    agrees: analysis.agrees,
    suspicious: analysis.suspicious,
    reason: analysis.reason,
  });
});

// Seed built-in default workflows for every registered firewall (migration).
// Idempotent: only inserts a workflow+steps for a (firewall, trigger) with none.
try {
  const count = await Promise.resolve(seedAllFirewalls());
  if (count > 0) console.log(`[workflows] Ensured default provisioning workflows for ${count} firewall(s)`);
} catch (err) {
  console.warn('[workflows] Default workflow seeding failed:', err.message);
}

// Global error handler — the raw error stays in the log for operators; the
// browser gets a translated payload where we recognise the failure, and the
// sanitized string otherwise.
app.use(globalErrorHandler);

// ─── VNC WebSocket Proxy ──────────────────────────────────────────────────────

const vncWss = new WebSocketServer({
  noServer: true,
  // Client to guest: keyboard, mouse and clipboard messages only.
  maxPayload: 4 * 1024 * 1024,
  handleProtocols: (protocols) => {
    if (protocols.has('binary')) return 'binary';
    return false;
  },
});

// ─── SSH WebSocket Proxy ──────────────────────────────────────────────────────

const sshWss = new WebSocketServer({
  noServer: true,
  maxPayload: 1024 * 1024,
  handleProtocols: (protocols) => {
    if (protocols.has('vmmgr-shell')) return 'vmmgr-shell';
    return false;
  },
});

// Heartbeat: a console whose browser vanished without a FIN never fires
// 'close', so ping every 30s and terminate peers that missed the last pong.
// Terminating runs the connection's close handlers, which end the upstream.
const wsAlive = new WeakSet();
const wsHeartbeatTimer = setInterval(() => {
  for (const ws of [...vncWss.clients, ...sshWss.clients]) {
    if (!wsAlive.has(ws)) { ws.terminate(); continue; }
    wsAlive.delete(ws);
    ws.ping();
  }
}, 30_000);
wsHeartbeatTimer.unref?.();

// Open consoles are re-checked against the user's current access, so taking a
// VM (or a permission) away also ends the console they already had on it.
let revalidatingConsoles = false;
const consoleAccessTimer = setInterval(() => {
  if (revalidatingConsoles) return;
  revalidatingConsoles = true;
  revalidateConsoles(async (userId, { node, vmid, op }) => {
    const [user] = await db.select({ is_admin: users.is_admin }).from(users).where(eq(users.id, userId)).limit(1);
    return !!user && userCanPerformVmOp(userId, node, vmid, user.is_admin === true, op);
  })
    .catch((err) => log('warn', 'console_revalidation_failed', { errorName: err?.name || 'Error' }))
    .finally(() => { revalidatingConsoles = false; });
}, 30_000);
consoleAccessTimer.unref?.();
for (const wss of [vncWss, sshWss]) {
  wss.on('connection', (ws) => {
    wsAlive.add(ws);
    ws.on('pong', () => wsAlive.add(ws));
  });
}

function rejectUpgrade(socket, code, message) {
  socket.write(`HTTP/1.1 ${code} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function isAllowedUpgradeOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return false;
  if (ALLOWED_ORIGIN) return origin === ALLOWED_ORIGIN;

  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

function requestedWebSocketProtocols(request) {
  const raw = request.headers['sec-websocket-protocol'];
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
}

function extractUpgradeToken(request, url) {
  const protocolToken = requestedWebSocketProtocols(request)
    .find(protocol => protocol.startsWith('vmmgr-token-'));
  if (protocolToken) {
    return protocolToken.slice('vmmgr-token-'.length);
  }
  return url.searchParams.get('token');
}

function loadUpgradeSession(request) {
  return new Promise((resolve, reject) => {
    sessionMiddleware(request, {
      getHeader() { return undefined; },
      setHeader() {},
      end() {},
    }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

server.on('upgrade', async (request, socket, head) => {
  // Node removes its own error listener from an upgraded socket. Without one, a
  // reset while the session is being loaded would crash the process.
  socket.on('error', () => socket.destroy());
  if (shuttingDown) {
    rejectUpgrade(socket, 503, 'Service Unavailable');
    return;
  }
  let url: URL;
  try { url = new URL(request.url, `http://${request.headers.host}`); }
  catch { socket.destroy(); return; }
  log('info', 'websocket_upgrade_requested', { path: url.pathname, origin: request.headers.origin || '' });

  if (url.pathname !== '/api/vnc' && url.pathname !== '/api/ssh') {
    console.log('[WS-upgrade] rejected: unknown path');
    socket.destroy();
    return;
  }

  if (!isAllowedUpgradeOrigin(request)) {
    console.log(`[WS-upgrade] rejected: origin not allowed (origin=${request.headers.origin}, allowed=${ALLOWED_ORIGIN})`);
    rejectUpgrade(socket, 403, 'Forbidden');
    return;
  }

  try {
    await loadUpgradeSession(request);
  } catch (err) {
    console.error('[WS-upgrade] rejected: session load failed:', err.message);
    rejectUpgrade(socket, 500, 'Internal Server Error');
    return;
  }

  if (!request.session?.userId) {
    console.log('[WS-upgrade] rejected: no userId in session');
    rejectUpgrade(socket, 401, 'Unauthorized');
    return;
  }

  if (url.pathname === '/api/vnc') {
    const token = extractUpgradeToken(request, url);
    const sess = vncSessions.get(token);
    if (!sess || sess.expires < Date.now() || sess._consumed) {
      log('warn', 'websocket_upgrade_rejected', { path: 'vnc', reason: 'invalid_or_expired_handoff' });
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    if (sess.userId !== request.session.userId || sess.sessionId !== request.sessionID) {
      log('warn', 'websocket_upgrade_rejected', { path: 'vnc', reason: 'session_mismatch', userId: request.session.userId });
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    // Mark as consumed immediately to prevent parallel replays, but keep the
    // entry until the upgrade completes so a failed upgrade doesn't lose data.
    sess._consumed = true;
    vncWss.handleUpgrade(request, socket, head, async (ws) => {
      vncSessions.delete(token);
      const target = { node: sess.node, vmid: sess.vmid, op: 'vm.vnc' };
      if (!await trackConsoleSocket(ws, request.sessionID, request.session.userId, sessionStore, target)) return;
      vncWss.emit('connection', ws, sess);
    });
  } else if (url.pathname === '/api/ssh') {
    const token = extractUpgradeToken(request, url);
    const sess = sshSessions.get(token);
    if (!sess || sess.expires < Date.now() || sess._consumed) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    if (sess.userId !== request.session.userId || sess.sessionId !== request.sessionID) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    sess._consumed = true;
    sshWss.handleUpgrade(request, socket, head, async (ws) => {
      sshSessions.delete(token);
      const target = { node: sess.node, vmid: sess.vmid, op: sess.op };
      if (!await trackConsoleSocket(ws, request.sessionID, request.session.userId, sessionStore, target)) return;
      // The assignment may have changed since the workspace minted its token.
      if (target.op === 'vm.ssh.workspace') {
        const assigned = await userCanPerformVmOp(sess.userId, target.node, target.vmid, false, target.op).catch(() => false);
        if (!assigned || ws.readyState !== WebSocket.OPEN) return ws.terminate();
      }
      sshWss.emit('connection', ws, sess);
    });
  } else {
    socket.destroy();
  }
});

// ─── VNC connection handler ──────────────────────────────────────────────────

import { getHostForNode, vncWebsocketPath } from './proxmox.ts';

// Mirror a peer's close onto the other side, degrading an unsendable code to a
// plain no-status close instead of throwing.
function relayClose(ws, code, reason) {
  if (ws.readyState !== WebSocket.OPEN) return;
  const safe = sendableCloseCode(code);
  try {
    if (safe === null) ws.close();
    else ws.close(safe, reason);
  } catch {
    // Last resort: never let a close frame take the process down.
    try { ws.close(); } catch { /* already gone */ }
  }
}

const CONSOLE_LOW_WATER = 1024 * 1024;
const CONSOLE_HIGH_WATER = 4 * 1024 * 1024;
const CONSOLE_HARD_LIMIT = 64 * 1024 * 1024;

vncWss.on('connection', async (clientWs, vncSession) => {
  const { node, vmid, ticket, port, vmtype = 'qemu', createdAt } = vncSession;
  const { nodeName } = decodeNodeRef(node);
  const proxmoxNode = nodeName || node;
  const elapsed = createdAt ? Date.now() - createdAt : -1;

  log('info', 'vnc_proxy_connecting', { node: proxmoxNode, vmtype, vmid, port, ticketAgeMs: elapsed });

  let pveHost;
  try {
    pveHost = await getHostForNode(node);
  } catch (err) {
    console.error(`VNC: could not resolve host for node ${node}:`, err.message);
    clientWs.close();
    return;
  }
  if (clientWs.readyState !== WebSocket.OPEN) return; // client left while the host was resolving

  const TOKEN = `PVEAPIToken=${pveHost.tokenId}=${pveHost.tokenSecret}`;
  // Node, guest type, id and port are validated by the shared path builder, so
  // nothing in the handoff record can steer this token-bearing upgrade to
  // another guest or endpoint.
  let vncUrl;
  try {
    vncUrl = `wss://${pveHost.host}:${pveHost.port}${vncWebsocketPath(proxmoxNode, vmtype, vmid, port, ticket)}`;
  } catch (err) {
    log('warn', 'vnc_proxy_rejected', { reason: err.message });
    clientWs.close();
    return;
  }

  log('info', 'vnc_upstream_connecting', { node: proxmoxNode, vmtype, vmid, port, verifyTls: pveHost.verifyTls, pinned: pveHost.pinned });

  // Same TLS policy as every other PVE call (pinned certificate or CA/verify_tls).
  const proxmoxWs = new WebSocket(vncUrl, ['binary'], {
    headers: { Authorization: TOKEN },
    agent: pveHost.agent,
  });

  proxmoxWs.on('open', () => {
    // The browser may have left while PVE was still accepting the upgrade.
    if (clientWs.readyState !== WebSocket.OPEN) {
      proxmoxWs.terminate();
      return;
    }
    console.log(`[VNC-ws] proxy OPEN: ${proxmoxNode}/${vmid} (${Date.now() - createdAt}ms since ticket)`);
  });

  // Neither direction may buffer without limit: pause the fast side while the
  // slow one is behind, and drop a connection that never drains.
  const relay = (from, to) => (data, isBinary) => {
    if (to.readyState !== WebSocket.OPEN) return;
    to.send(data, { binary: isBinary }, () => {
      if (from.isPaused && to.bufferedAmount < CONSOLE_LOW_WATER) from.resume();
    });
    if (to.bufferedAmount > CONSOLE_HARD_LIMIT) {
      to.terminate();
      from.terminate();
    } else if (to.bufferedAmount > CONSOLE_HIGH_WATER) {
      from.pause();
    }
  };
  proxmoxWs.on('message', relay(proxmoxWs, clientWs));

  proxmoxWs.on('close', (code, reason) => {
    relayClose(clientWs, code, reason);
  });

  proxmoxWs.on('error', (err) => {
    const age = createdAt ? Date.now() - createdAt : -1;
    console.error(`[VNC-ws] Proxmox WS error (${proxmoxNode}/${vmtype}/${vmid}): ${err.message} ticketAge=${age}ms`);
    if (clientWs.readyState === WebSocket.OPEN) clientWs.close();
  });

  proxmoxWs.on('unexpected-response', async (_req, res) => {
    const contentType = String(res.headers['content-type'] || '');
    const body = /^(?:text\/|application\/(?:json|problem\+json))/i.test(contentType)
      ? redactText(await collectBoundedBody(res, { maxBytes: 4096 }))
      : '[non-text response omitted]';
    log('error', 'vnc_upstream_rejected', {
      node: proxmoxNode, vmtype, vmid, status: res.statusCode, body,
      ticketAgeMs: createdAt ? Date.now() - createdAt : -1,
    });
    if (clientWs.readyState === WebSocket.OPEN) clientWs.close();
  });

  clientWs.on('message', relay(clientWs, proxmoxWs));

  // Terminate in any state: a CONNECTING upstream would otherwise open later and never close.
  const closeUpstream = () => {
    if (proxmoxWs.readyState !== WebSocket.CLOSED) proxmoxWs.terminate();
  };
  clientWs.on('close', closeUpstream);

  clientWs.on('error', (err) => {
    console.error('Client WS error:', err.message);
    closeUpstream();
  });
});

// ─── SSH connection handler ──────────────────────────────────────────────────

sshWss.on('connection', (clientWs, sshSession) => {
  proxySshShell(clientWs, sshSession).catch((err) => {
    log('error', 'ssh_proxy_failed', { errorName: err?.name || 'Error' });
    try { clientWs.close(); } catch { /* already gone */ }
  });
});

// ─── Migrate any stored PPK keys to OpenSSH at startup ───────────────────────

async function convertPpkKey(ppkContent) {
  const id = uuidv4();
  const inPath      = join(tmpdir(), `${id}.ppk`);
  const outPath     = join(tmpdir(), `${id}.pem`);
  const newPassPath = join(tmpdir(), `${id}.newpass`);
  const oldPassPath = join(tmpdir(), `${id}.oldpass`);
  try {
    await writeFile(inPath, ppkContent, { mode: 0o600 });
    await writeFile(oldPassPath, '', { mode: 0o600 });
    await writeFile(newPassPath, '', { mode: 0o600 });
    await new Promise((resolve, reject) => {
      execFile('puttygen', [inPath, '-O', 'private-openssh', '-o', outPath,
        '--old-passphrase', oldPassPath, '--new-passphrase', newPassPath],
        { timeout: 20_000, killSignal: 'SIGKILL' },
        (err, _stdout, stderr) => err ? reject(new Error(stderr?.trim() || err.message)) : resolve());
    });
    return await readFile(outPath, 'utf8');
  } finally {
    await unlink(inPath).catch(() => {});
    await unlink(outPath).catch(() => {});
    await unlink(oldPassPath).catch(() => {});
    await unlink(newPassPath).catch(() => {});
  }
}

const ppkKeys = await db.select({ id: sshKeys.id, private_key: sshKeys.private_key }).from(sshKeys);
for (const k of ppkKeys) {
  try {
    const privateKey = decryptSecret(k.private_key);
    if (!privateKey.startsWith('PuTTY-User-Key-File')) continue;
    const openssh = await convertPpkKey(privateKey);
    await db.update(sshKeys).set({ private_key: encryptSecret(openssh) }).where(eq(sshKeys.id, k.id));
    console.log(`Migrated PPK key id=${k.id} to OpenSSH format`);
  } catch (err) {
    console.warn(`Could not auto-convert PPK key id=${k.id} (may be encrypted): ${err.message}`);
  }
}

// ─── Node maintenance auto-expire ────────────────────────────────────────────
// Lifts any node maintenance whose end time has passed and closes its notice.
// Runs once at startup (catches windows that expired while the server was down)
// then on a one-minute tick.
async function tickMaintenance() {
  try {
    const lifted = await Promise.resolve(sweepExpiredMaintenance());
    if (lifted > 0) console.log(`[maintenance] auto-expired ${lifted} node maintenance window(s)`);
  } catch (err) {
    console.error('[maintenance] sweep failed:', err.message);
  }
}
await tickMaintenance();
const maintenanceTimer = setInterval(tickMaintenance, 60_000);

// ─── VM lease sweeper ────────────────────────────────────────────────────────
// Periodically finds expired leases and gracefully stops (never deletes) the
// VMs, flagging them for the admin reclaimable view. Interval is configurable;
// a short initial delay lets the cluster connections settle after boot.
import { runLeaseSweep } from './utils/leases.ts';

const LEASE_CHECK_INTERVAL_MS = Math.max(
  60_000,
  parseInt(process.env.LEASE_CHECK_INTERVAL_MS || '900000', 10) || 900_000,
);

let leaseSweeping = false;   // skip a fire while the previous sweep is still running
async function sweepLeasesSafe() {
  if (leaseSweeping) return;
  leaseSweeping = true;
  try {
    const result = await runLeaseSweep();
    if (result.checked > 0) {
      console.log(`[leases] sweep: checked ${result.checked}, stopped ${result.stopped}`);
    }
  } catch (err) {
    console.warn(`[leases] sweep failed: ${err.message}`);
  } finally {
    leaseSweeping = false;
  }
}

const leaseStartTimer = setTimeout(sweepLeasesSafe, 30_000);
const leaseTimer = setInterval(sweepLeasesSafe, LEASE_CHECK_INTERVAL_MS);

// ─── Node health monitor (Discord notifications for node up/down) ────────────
// Polls the same host/node health the Overview page shows and fires
// node.unreachable / node.recovered on state transitions. Fully self-contained
// and best-effort — pollNodeHealth() never throws. Disable by setting the
// interval to 0.
const NODE_HEALTH_POLL_MS = parseInt(process.env.NODE_HEALTH_POLL_MS || '60000');
let nodeHealthPolling = false;   // skip a fire while the previous poll is still running
const nodeHealthTimer = NODE_HEALTH_POLL_MS > 0
  ? setInterval(() => {
    if (nodeHealthPolling) return;
    nodeHealthPolling = true;
    pollNodeHealth().catch(() => {}).finally(() => { nodeHealthPolling = false; });
  }, NODE_HEALTH_POLL_MS)
  : null;
// Background enforcement of per-VM power schedules (vm_schedules).
startScheduler();
startRebootScheduler();
startVmBackupScheduler();
startMailDelivery();
startAlarmMonitor();
startHealthMonitor();
startElOverblikScheduler();
startHardwareTelemetry();
startElectricityPriceSync();
startPowerControlWorker(async (at, policy) => {
  const price = await getApplicablePrice(at, policy);
  if (!price || price.status !== 'valid' || !price.dkk_per_kwh || !price.start_utc || !price.end_utc) return null;
  return price as ApplicablePowerPrice;
});
startPaypalInboxWorker();
startPaypalReconciliation();
startPaypalAllocationWorker();
startKofiInboxWorker();

const runDatabaseMaintenanceSafe = () => {
  Promise.resolve().then(() => runDatabaseMaintenance())
    .catch((err) => { log('warn', 'database_maintenance_failed', { error: err }); });
  Promise.resolve().then(() => runHardwareTelemetryRetention())
    .catch((err) => { log('warn', 'hardware_telemetry_retention_failed', { error: err }); });
};
const maintenanceStartTimer = setTimeout(runDatabaseMaintenanceSafe, 5 * 60 * 1000);
const databaseMaintenanceTimer = setInterval(runDatabaseMaintenanceSafe, 24 * 60 * 60 * 1000);
maintenanceStartTimer.unref?.();
databaseMaintenanceTimer.unref?.();
const stopBackupScheduler = startBackupScheduler();
// Background reconcile/re-probe of published Caddy sites (route drift + liveness).
startWebsiteMaintenance();

// Every optional setting is read inline as `process.env.<NAME> || <default>`, so a
// variable that never reaches the process is indistinguishable from one left at
// its default — which is how four documented settings went unnoticed for as long
// as docker-compose.yml failed to pass them through. Print what was actually
// recognised at boot so "I set it and nothing happened" shows up in the logs.
const PORT_NUM = parseInt(process.env.PORT || '3000');
for (const line of formatConfigReport(buildConfigReport(process.env))) console.log(line);
server.listen(PORT_NUM, () => {
  log('info', 'server_listening', { port: PORT_NUM });
});
sessionStore.startPruning();

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', 'shutdown_started', { signal });
  stopAcceptingBackgroundWork();

  clearInterval(maintenanceTimer);
  clearInterval(wsHeartbeatTimer);
  clearInterval(consoleAccessTimer);
  clearTimeout(leaseStartTimer);
  clearInterval(leaseTimer);
  clearTimeout(maintenanceStartTimer);
  clearInterval(databaseMaintenanceTimer);
  stopBackupScheduler();
  if (nodeHealthTimer) clearInterval(nodeHealthTimer);
  stopScheduler();
  stopRebootScheduler();
  stopElOverblikScheduler();
  stopElectricityPriceSync();
  stopHardwareTelemetry();
  stopPowerControlWorker();
  stopPaypalInboxWorker();
  stopPaypalReconciliation();
  stopPaypalAllocationWorker();
  stopKofiInboxWorker();
  stopWebsiteMaintenance();

  for (const ws of [...vncWss.clients, ...sshWss.clients]) {
    try { ws.close(1001, 'Server shutting down'); } catch { ws.terminate(); }
  }
  endHeldConsoles();
  vncSessions.clear();
  sshSessions.clear();

  const closed = new Promise((resolve) => server.close(resolve));
  const drained = await boundedDrain([
    closed,
    waitForSchedulerIdle(10_000),
    waitForBackupIdle(10_000),
    stopAlarmMonitor(),
    stopHealthMonitor(),
    stopVmBackupScheduler(),
    tellAccessChanges(),
    stopMailDelivery(),
    waitForBackgroundWork(),
  ], 15_000);
  if (drained.status === 'timeout') server.closeAllConnections?.();

  sessionStore.stopPruning();
  try { await closeDb(); } catch { /* pool already closed */ }
  log('info', 'shutdown_complete', {
    signal,
    forcedConnections: drained.status === 'timeout',
  });
}

// Node's default is to crash on an unhandled rejection; log it instead so one stray
// promise (e.g. a fire-and-forget timer callback) doesn't take the whole portal down.
process.on('unhandledRejection', (reason) => {
  log('error', 'unhandled_rejection', { error: reason });
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    shutdown(signal).then(() => {
      // All drains completed and the pool is closed. Exiting explicitly is
      // defensive — a stray library handle (ws, ssh2) must not hold a
      // half-shut-down process open.
      process.exit(0);
    }).catch((err) => {
      log('error', 'shutdown_failed', { signal, error: err });
      process.exit(1);
    });
  });
}
