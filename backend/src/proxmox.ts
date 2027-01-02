import https from 'https';
import tls from 'tls';
import { isIP } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { db, type DbOrTx } from './db/client.ts';
import { pveHosts, provisionedVms } from './db/schema/index.ts';
import { decryptSecret } from './utils/secrets.ts';
import { decodeNodeRef, encodeNodeRef, isValidNodeName } from './utils/nodeRef.ts';
import { pickVmid, isVmidTakenError, VmidReservations, VMID_MIN } from './utils/vmidAllocator.ts';
import { ADMIN_PVE_HOSTS_HREF } from './utils/upstreamError.ts';
import { normalizeTlsFingerprint } from './services/iloAdapter.ts';
import { limitUpstreamRequest, capUpstreamBody } from './utils/upstreamLimits.ts';
import { log } from './utils/logger.ts';
import { httpError } from './utils/httpError.ts';
import { canonicalVmid } from './utils/validation.ts';
import { reservedByPortalRecords } from './utils/vmidRetention.ts';

const ALLOW_INSECURE_UPSTREAM_TLS = process.env.ALLOW_INSECURE_UPSTREAM_TLS === 'true';

// verify_tls is a real boolean now; the only insecure state is an explicit
// `false` (the `=== false` / `!== false` form preserves the old `=== 0` /
// `!== 0` semantics — a null verify_tls still verifies, i.e. stays secure).
// A pinned certificate replaces CA verification, so it is not insecure.
function assertSecureTls(host, label = 'Proxmox host') {
  if (host.verify_tls === false && !host.tls_fingerprint && !ALLOW_INSECURE_UPSTREAM_TLS) {
    throw new Error(`${label} TLS verification is disabled. Re-enable TLS verification, pin the host certificate, or set ALLOW_INSECURE_UPSTREAM_TLS=true as a temporary exception.`);
  }
}

// The host's pinned SHA-256 fingerprint in canonical form, or null when the
// host is not pinned. A malformed stored pin fails closed.
function hostPin(host) {
  if (!host.tls_fingerprint) return null;
  const pin = normalizeTlsFingerprint(host.tls_fingerprint);
  if (!pin) throw new Error(`Proxmox host ${host.name || host.host} has an invalid pinned certificate fingerprint`);
  return pin;
}

// SNI only makes sense for DNS names — RFC 6066 forbids IP literals.
function sniForHost(host) {
  return isIP(host.host) ? undefined : host.host;
}

function fingerprintMatches(presented, pin) {
  const a = Buffer.from(String(presented || ''));
  const b = Buffer.from(pin);
  return a.length === b.length && timingSafeEqual(a, b);
}

function pinMismatchError(host, presented, pin) {
  return Object.assign(
    new Error(`Proxmox host ${host.name || host.host} certificate changed: it presented SHA-256 ${presented || 'none'}, but ${pin} is pinned. If the change is expected, confirm the new certificate under Admin → Proxmox hosts.`),
    { code: 'PVE_TLS_PIN_MISMATCH', presentedFingerprint: presented || null },
  );
}

// https agent for every connection to a PVE host (REST, file download and the
// noVNC websocket). With a pin, the socket is handed to the request only after
// the presented leaf certificate matched it, so the API token is never written
// to an impostor; CA validation is replaced by the pin, not skipped.
export function agentForHost(host) {
  const pin = hostPin(host);
  if (!pin) {
    assertSecureTls(host);
    return new https.Agent({ rejectUnauthorized: host.verify_tls !== false });
  }
  const agent = new https.Agent({ keepAlive: false });
  (agent as unknown as { createConnection: unknown }).createConnection = (options, callback) => {
    let done = false;
    const finish = (err) => { if (!done) { done = true; callback(err, socket); } };
    const socket = tls.connect({ ...options, servername: sniForHost(host), rejectUnauthorized: false });
    // "request timeout" wording so upstreamError/readiness classify it like any other PVE timeout.
    const onHandshakeTimeout = () => socket.destroy(new Error('Proxmox request timeout (TLS handshake)'));
    socket.setTimeout(15000, onHandshakeTimeout);
    socket.once('error', finish);
    socket.once('secureConnect', () => {
      const presented = socket.getPeerCertificate()?.fingerprint256;
      if (!fingerprintMatches(presented, pin)) {
        socket.destroy();
        finish(pinMismatchError(host, presented, pin));
        return;
      }
      // Drop the handshake listener too, or a later idle timeout on this
      // socket would fire it ahead of makeRequest's own request timeout.
      socket.setTimeout(0, onHandshakeTimeout);
      // The handshake is already over when the request gets this socket, and
      // `authorized` is false for a pinned self-signed cert: tell makeRequest.
      (socket as unknown as { pinVerified: boolean }).pinVerified = true;
      finish(null);
    });
    return undefined;
  };
  return agent;
}

async function getHostById(hostId, database: DbOrTx = db) {
  const [host] = await database.select().from(pveHosts).where(eq(pveHosts.id, hostId)).limit(1);
  if (!host) {
    throw new Error(`Configured Proxmox host ${hostId} was not found`);
  }
  return host;
}

// ── Per-host API request ─────────────────────────────────────────────────────

// Carry the host's portal label (and where to go to fix it) on the rejection
// itself, so utils/upstreamError.js can name the host in a user-facing message
// without echoing the raw upstream text — which routinely contains an IP.
function tagUpstreamHost(err, host) {
  if (err && typeof err === 'object') {
    err.upstreamHost = host?.name || host?.host;
    err.upstreamHref = ADMIN_PVE_HOSTS_HREF;
  }
  return err;
}

function makeRequest(host, method, path, body) {
  let url, authHeader, payload;
  try {
    url = new URL(`https://${host.host}:${host.port}/api2/json${path}`);
    assertStableApiPath(url, path);
    authHeader = `PVEAPIToken=${host.token_id}=${decryptSecret(host.token_secret)}`;
    payload = body && method !== 'DELETE' ? JSON.stringify(body) : null;
  } catch (err) { err.submissionStarted = false; throw err; }

  return new Promise((resolve, reject) => {
    let submissionStarted = false;
    const fail = (err) => {
      err.submissionStarted = submissionStarted;
      reject(tagUpstreamHost(err, host));
    };
    let agent;
    try { agent = agentForHost(host); }
    catch (err) { fail(err); return; }
    let req;
    try {
      req = https.request(url, {
      method,
      agent,
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
    }, (res) => {
      let text = '';
      capUpstreamBody(req, res, 'Proxmox', (chunk) => { text += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 400) {
          const error = Object.assign(new Error(`Proxmox ${method} ${path} → ${res.statusCode}: ${text}`), { upstreamStatus: res.statusCode });
          error.upstreamStatusCode = res.statusCode;
          error.definitiveRejection = res.statusCode < 500 && ![408, 429].includes(res.statusCode);
          fail(error);
          return;
        }
        try { resolve(JSON.parse(text).data); }
        catch { resolve(text); }
      });
    });
    } catch (err) { fail(err); return; }

    req.on('socket', socket => {
      const ready = () => { submissionStarted = true; };
      if (req.reusedSocket || socket.pinVerified || (!socket.connecting && socket.encrypted && socket.authorized)) ready();
      else socket.once('secureConnect', ready);
    });
    req.on('error', fail);
    req.setTimeout(15000, () => req.destroy(new Error('Proxmox request timeout')));
    limitUpstreamRequest(req, 'Proxmox');
    if (payload) req.write(payload);
    req.end();
  });
}

// ── Host helpers ─────────────────────────────────────────────────────────────

export async function getHosts(database: DbOrTx = db) {
  return database.select().from(pveHosts).orderBy(pveHosts.name);
}

export async function getHost(id) {
  const [host] = await db.select().from(pveHosts).where(eq(pveHosts.id, id)).limit(1);
  return host;
}

const unreachable = (h, err) => Object.assign(new Error(`Proxmox host ${h.name ?? h.id} is unreachable: ${err.message}`), { indeterminate: true });

function logUnreachableHost(host, during: string, err) {
  log('warn', 'pve_host_unreachable', { host: host?.name || host?.host, during, error: err });
}

async function findHostsForNodeName(nodeName, database: DbOrTx = db, strict = false) {
  const hosts = await getHosts(database);
  const results = await Promise.allSettled(hosts.map((h) => makeRequest(h, 'GET', '/nodes')));
  // Unreachable hosts are skipped (and logged, or "node not found" has no visible cause);
  // matches keep the hosts' name order.
  return hosts.filter((h, i) => {
    const result = results[i];
    if (result.status === 'rejected') {
      // With one host there is nothing to tell apart; see hostForNode.
      if (strict && hosts.length > 1) throw unreachable(h, result.reason);
      logUnreachableHost(h, 'node_lookup', result.reason);
    }
    return result.status === 'fulfilled' && result.value.some(n => n.node === nodeName);
  });
}

// A definite "no such host" answer, as opposed to a lookup that failed: only
// these let a strict caller conclude the node is not where it was recorded.
const notFound = (message) => Object.assign(new Error(message), { definite: true });

export async function hostForNode(nodeRef, opts = {}) {
  // strict: when an unreachable host could change the answer, throw an
  // `indeterminate` error rather than resolving among the hosts that answered.
  const { vmid = null, database = db, strict = false } = opts;
  const { hostId, nodeName } = decodeNodeRef(nodeRef);
  if (!nodeName) throw notFound('Node is required');
  if (!isValidNodeName(nodeName)) throw notFound('Invalid node name');
  if (vmid !== null && vmid !== undefined) guestId(vmid);

  if (hostId) return await getHostById(hostId, database);

  const matches = await findHostsForNodeName(nodeName, database, strict);
  if (matches.length === 1) return matches[0];

  if (matches.length > 1 && vmid !== null && vmid !== undefined) {
    const vmMatches = [];
    for (const h of matches) {
      try {
        const resources = await makeRequest(h, 'GET', '/cluster/resources?type=vm');
        if (resources.some(r => r.node === nodeName && Number.parseInt(r.vmid, 10) === Number.parseInt(vmid, 10))) {
          vmMatches.push(h);
        }
      } catch (err) {
        if (strict) throw unreachable(h, err);
        logUnreachableHost(h, 'vm_lookup', err);
      }
    }
    if (vmMatches.length === 1) return vmMatches[0];
    if (vmMatches.length > 1) {
      throw notFound(`VM ${vmid} on node ${nodeName} exists on multiple configured hosts. Use a host-specific node reference.`);
    }
  }

  if (matches.length === 0) {
    const hosts = await getHosts(database);
    if (hosts.length === 1) return hosts[0];
    throw notFound(`Node ${nodeName} was not found on any configured Proxmox host`);
  }

  throw notFound(`Node ${nodeName} exists on multiple configured Proxmox hosts. Use a host-specific node reference.`);
}

async function resolveNode(nodeRef, opts = {}) {
  const { nodeName } = decodeNodeRef(nodeRef);
  const host = await hostForNode(nodeRef, opts);
  return { host, nodeName };
}

// ── Path segments ────────────────────────────────────────────────────────────
// Every value interpolated into an API path is validated here first. The URL
// handed to https.request goes through the WHATWG parser, which resolves
// dot-segments and honours '?' and '#': a guest id such as "100/../105" would
// otherwise address guest 105, with the privileged API token, while the caller
// had only been authorized for guest 100. Encoding alone is not enough for an
// id (a canonical id never needs encoding), so ids are checked, not escaped.

// Thrown before any network I/O, so provisioning callers can treat the request
// as never submitted. `definite` lets strict host lookups read it as a final
// answer rather than an unreachable host.
function invalidPathValue(message) {
  return Object.assign(httpError(400, message), { submissionStarted: false, definite: true });
}

// The request path is handed to the WHATWG URL parser, which silently rewrites
// it: dot-segments (plain or percent-encoded) are resolved, a backslash becomes
// a slash, '#' starts a fragment. Any of those makes the request address a
// different endpoint than the one the caller built; ".." as a snapshot name,
// for instance, would turn "delete this snapshot" into "delete this guest".
// encodeURIComponent cannot prevent that (it leaves dots alone), so a path the
// parser would change is refused outright. This is the backstop behind the
// per-value checks below, and it covers every caller of makeRequest.
function assertStableApiPath(url, path) {
  const text = String(path);
  const queryAt = text.indexOf('?');
  const expected = `/api2/json${queryAt === -1 ? text : text.slice(0, queryAt)}`;
  if (text.includes('#') || text.includes('\\') || url.pathname !== expected) {
    throw invalidPathValue('Invalid Proxmox API path');
  }
}

// Proxmox snapshot names are config ids: a letter, then letters, digits, '_'
// or '-', 2 to 40 characters in all.
const SNAPSHOT_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{1,39}$/;
function snapshotName(name) {
  if (typeof name !== 'string' || !SNAPSHOT_NAME_RE.test(name)) {
    throw invalidPathValue('A snapshot name has 2 to 40 letters, digits, - and _, and starts with a letter');
  }
  return name;
}

export function guestId(vmid) {
  const id = canonicalVmid(vmid);
  if (id === null) throw invalidPathValue('Invalid VM id');
  return id;
}

const GUEST_KINDS = new Set(['qemu', 'lxc']);
function guestKind(vmtype) {
  if (!GUEST_KINDS.has(vmtype)) throw invalidPathValue('Invalid guest type');
  return vmtype;
}

const POWER_ACTIONS = new Set(['start', 'stop', 'reboot', 'shutdown', 'reset', 'suspend', 'resume']);
function powerAction(action) {
  if (!POWER_ACTIONS.has(action)) throw invalidPathValue('Invalid power action');
  return action;
}

// "/nodes/<node>/<qemu|lxc>/<vmid>", every segment validated or encoded.
function guestPath(nodeName, vmtype, vmid) {
  return `/nodes/${encodeURIComponent(nodeName)}/${guestKind(vmtype)}/${guestId(vmid)}`;
}

// Path and query of a guest's noVNC websocket, for the console proxy in
// index.ts. Built here so the proxy shares the same validated segments as
// every REST call instead of assembling its own URL.
export function vncWebsocketPath(nodeName, vmtype, vmid, port, ticket) {
  if (!isValidNodeName(nodeName)) throw invalidPathValue('Invalid node name');
  const vncPort = typeof port === 'number' || (typeof port === 'string' && /^\d{1,5}$/.test(port)) ? Number(port) : NaN;
  if (!Number.isInteger(vncPort) || vncPort < 1 || vncPort > 65535) throw invalidPathValue('Invalid VNC port');
  return `/api2/json${guestPath(nodeName, vmtype, vmid)}/vncwebsocket?port=${vncPort}&vncticket=${encodeURIComponent(String(ticket))}`;
}

// ── Proxmox API wrappers ─────────────────────────────────────────────────────

export const hostGet = (host, path) => makeRequest(host, 'GET', path);
export const hostPost = (host, path, body) => makeRequest(host, 'POST', path, body ?? {});
export const hostDelete = (host, path) => makeRequest(host, 'DELETE', path);

// Short-lived cache for getAllVMs — avoids hammering Proxmox on every poll
let _vmCache = { data: null, unreachable: new Set<number>(), expires: 0 };
const VM_CACHE_TTL = 5000; // 5 seconds
const _vmConfigCache = new Map();
const VM_CONFIG_CACHE_TTL = 5000;

function vmConfigCacheKey(nodeRef, vmid, type = 'qemu') {
  const { hostId, nodeName } = decodeNodeRef(nodeRef);
  return `${type}:${hostId || 'auto'}:${nodeName}:${guestId(vmid)}`;
}

function getCachedVmConfig(nodeRef, vmid, type = 'qemu') {
  const key = vmConfigCacheKey(nodeRef, vmid, type);
  const entry = _vmConfigCache.get(key);
  if (entry && entry.expires > Date.now()) return entry.data;
  if (entry) _vmConfigCache.delete(key);
  return null;
}

function setCachedVmConfig(nodeRef, vmid, data, type = 'qemu') {
  _vmConfigCache.set(vmConfigCacheKey(nodeRef, vmid, type), {
    data,
    expires: Date.now() + VM_CONFIG_CACHE_TTL,
  });
}

function clearCachedVmConfig(nodeRef, vmid, type = 'qemu') {
  _vmConfigCache.delete(vmConfigCacheKey(nodeRef, vmid, type));
}

export async function getAllVMs() {
  return (await getVmInventory()).vms;
}

/** The same, with the ids of the hosts that did not answer: a VM missing there may well exist. */
export async function getVmInventory(): Promise<{ vms: any[]; unreachable: Set<number> }> {
  const now = Date.now();
  if (_vmCache.data && now < _vmCache.expires) return { vms: _vmCache.data, unreachable: _vmCache.unreachable };

  const hosts = await getHosts();
  const allVms = [];
  const unreachable = new Set<number>();
  for (const h of hosts) {
    try {
      const resources = await makeRequest(h, 'GET', '/cluster/resources?type=vm');
      allVms.push(...resources
        .filter(r => r.type === 'qemu' || r.type === 'lxc')
        .map(r => ({
          ...r,
          hostId: h.id,
          hostName: h.name,
          nodeRef: encodeNodeRef(h.id, r.node),
        })));
    } catch (err) {
      unreachable.add(h.id);
      console.warn(`Failed to fetch VMs from ${h.name} (${h.host}): ${err.message}`);
    }
  }
  _vmCache = { data: allVms, unreachable, expires: now + VM_CACHE_TTL };
  return { vms: allVms, unreachable };
}

export async function getVMStatus(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/status/current`);
}

export async function vmAction(node, vmid, action, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'qemu', vmid)}/status/${powerAction(action)}`, {});
}

export async function getVNCTicket(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'qemu', vmid)}/vncproxy`, { websocket: 1 });
}

export async function getVMConfig(node, vmid) {
  const cached = getCachedVmConfig(node, vmid, 'qemu');
  if (cached) return cached;
  const { host, nodeName } = await resolveNode(node, { vmid });
  const config = await makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/config`);
  setCachedVmConfig(node, vmid, config, 'qemu');
  return config;
}

// The ACTIVE (on-disk) config, ignoring pending changes. The default config
// endpoint returns pending values merged in — for a running VM that hides the
// fact that a change (e.g. boot order) has only been staged, not applied. This
// is what Proxmox ships for a cross-host migration, so it's the source of
// truth for pre-migration validation. Never cached.
export async function getVMConfigCurrent(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/config?current=1`);
}

export async function getProvisionVMConfig(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  const resources = await makeRequest(host, 'GET', '/cluster/resources?type=vm');
  if (!resources.some(vm => Number(vm.vmid) === Number(vmid) && vm.node === nodeName && vm.type === 'qemu')) {
    throw new Error('Provisioned VM is not present on the recorded Proxmox node');
  }
  return makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/config?current=1`);
}

// Addresses as the guest itself sees them. Requires qemu-guest-agent running
// inside the VM — Proxmox answers 500 when the agent is absent, stopped, or
// the VM is powered off, so every caller must treat a rejection as "unknown",
// never as an error worth surfacing.
export async function getVMAgentInterfaces(node, vmid) {
  return getVMAgentData(node, vmid, 'network-get-interfaces');
}

// The read-only agent commands the portal uses. Agent endpoints that change or
// execute anything in the guest are deliberately not reachable from here.
const AGENT_QUERIES = new Set(['info', 'get-host-name', 'get-osinfo', 'get-timezone', 'get-users', 'get-fsinfo', 'network-get-interfaces']);

export async function getVMAgentData(node, vmid, command) {
  if (!AGENT_QUERIES.has(command)) throw invalidPathValue('Invalid guest agent command');
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/agent/${command}`);
}

// Every option with its running value and, when a change is still waiting for a
// full stop and start, the staged one: [{ key, value, pending, delete }].
export async function getVMPending(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/pending`);
}

export async function updateVMConfig(node, vmid, config) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  clearCachedVmConfig(node, vmid, 'qemu');
  return makeRequest(host, 'PUT', `${guestPath(nodeName, 'qemu', vmid)}/config`, config);
}

export async function getLXCStatus(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, 'lxc', vmid)}/status/current`);
}

export async function lxcAction(node, vmid, action, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'lxc', vmid)}/status/${powerAction(action)}`, {});
}

export async function getLXCConfig(node, vmid) {
  const cached = getCachedVmConfig(node, vmid, 'lxc');
  if (cached) return cached;
  const { host, nodeName } = await resolveNode(node, { vmid });
  const config = await makeRequest(host, 'GET', `${guestPath(nodeName, 'lxc', vmid)}/config`);
  setCachedVmConfig(node, vmid, config, 'lxc');
  return config;
}

export async function updateLXCConfig(node, vmid, config) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  clearCachedVmConfig(node, vmid, 'lxc');
  return makeRequest(host, 'PUT', `${guestPath(nodeName, 'lxc', vmid)}/config`, config);
}

export async function getLXCRRD(node, vmid, timeframe = 'hour') {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, 'lxc', vmid)}/rrddata?timeframe=${encodeURIComponent(timeframe)}`);
}

export async function getLXCVNCTicket(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'lxc', vmid)}/vncproxy`, { websocket: 1 });
}

export async function getVMRRD(node, vmid, type = 'qemu', timeframe = 'hour') {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, type, vmid)}/rrddata?timeframe=${encodeURIComponent(timeframe)}`);
}

// ── Node CPU topology ────────────────────────────────────────────────────────

export async function getNodeCpuInfo(node) {
  const { host, nodeName } = await resolveNode(node);
  const status = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/status`);
  const info = status.cpuinfo || {};
  return {
    sockets: info.sockets || 1,
    coresPerSocket: info.cores || 1,
    threads: info.cpus || 1,
    model: info.model || '',
  };
}

export async function getNodeStatus(node) {
  const { host, nodeName } = await resolveNode(node);
  const status = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/status`);
  return { ...status, nodeName };
}

export async function getStorageStatus(node, storage) {
  const { host, nodeName } = await resolveNode(node);
  return makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/status`);
}

// ── Host status check ────────────────────────────────────────────────────────

export async function getHostStatus(host) {
  try {
    const [version, nodes] = await Promise.all([
      makeRequest(host, 'GET', '/version'),
      makeRequest(host, 'GET', '/nodes'),
    ]);
    // VMs and containers alike, as in getAllVMs(), so the totals agree with the VM list.
    const vms = (await makeRequest(host, 'GET', '/cluster/resources?type=vm')).filter(v => v.type === 'qemu' || v.type === 'lxc');
    return {
      online: true,
      version: version.version,
      release: version.release,
      nodes: nodes.map(n => ({ node: n.node, status: n.status, cpu: n.cpu, maxcpu: n.maxcpu, mem: n.mem, maxmem: n.maxmem, uptime: n.uptime })),
      vmCount: vms.length,
      runningVms: vms.filter(v => v.status === 'running').length,
    };
  } catch (err) {
    return { online: false, error: err.message };
  }
}

// ── Provisioning helpers ─────────────────────────────────────────────────────

// In-flight VMID reservations. The id is chosen from a snapshot of what Proxmox
// reports and nothing upstream holds it, so without this two deploys started at
// the same time are handed the same id and the second create fails with a raw
// "already exists". The backend is single-process — the same assumption the
// tag-sync scheduler makes — so an in-process set is enough. Entries expire on
// their own (see VmidReservations) in case a caller never releases.
// (pg upgrade path: replace this in-process set with a Postgres advisory lock
// if the backend ever runs as more than one process.)
const vmidReservations = new VmidReservations();

// Hand a reserved id back early — call this when the create/clone that was
// going to use it failed, so a botched deploy doesn't burn the id for the full
// reservation TTL.
export function releaseVmid(vmid) {
  return vmidReservations.release(vmid);
}

export async function getNextVmid() {
  const hosts = await getHosts();
  // Collect all used VMIDs across every connected host so IDs are globally unique
  const usedIds = new Set();
  const failedHosts = [];
  // In parallel: a dead host costs one timeout, not one per host in the list.
  const results = await Promise.allSettled(hosts.map((h) => makeRequest(h, 'GET', '/cluster/resources?type=vm')));
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') for (const r of result.value) usedIds.add(r.vmid);
    else {
      failedHosts.push(hosts[i].name || hosts[i].host);
      logUnreachableHost(hosts[i], 'vmid_allocation', result.reason);
    }
  });
  if (failedHosts.length > 0) {
    throw new Error(`Cannot allocate a globally unique VMID while these Proxmox hosts are unreachable: ${failedHosts.join(', ')}`);
  }
  let startAt = VMID_MIN;
  if (usedIds.size === 0) {
    // No VMs anywhere — ask any reachable host for its default next ID
    for (const h of hosts) {
      try {
        const next = Number.parseInt(await makeRequest(h, 'GET', '/cluster/nextid'), 10);
        if (Number.isInteger(next)) { startAt = next; break; }
      } catch { /* next */ }
    }
  }
  const pending = await db.select({ vmid: provisionedVms.vmid }).from(provisionedVms)
    .where(inArray(provisionedVms.status, ['submitting', 'creating', 'cloning', 'configuring', 'needs_review', 'timeout']));
  for (const job of pending) if (job.vmid > 0) usedIds.add(job.vmid);
  // Ids that still carry portal records or old backups are not handed out again.
  for (const id of await reservedByPortalRecords()) usedIds.add(id);
  const vmid = pickVmid(usedIds, vmidReservations.active(), startAt);
  vmidReservations.reserve(vmid);
  return vmid;
}

// Allocate a VMID, run `fn(vmid)` (the createVM / cloneVM call), and self-heal
// the one collision the reservation set can't prevent: an id Proxmox reported
// as free that something outside this process took in the meantime. Returns
// `{ vmid, result }`.
//
export async function withFreshVmid(fn, { onReserved = async (_vmid) => {} } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let vmid;
    try { vmid = await getNextVmid(); }
    catch (err) { err.submissionStarted = false; throw err; }
    try {
      await onReserved(vmid);
    } catch (err) {
      releaseVmid(vmid);
      err.submissionStarted = false;
      throw err;
    }
    try {
      return { vmid, result: await fn(vmid) };
    } catch (err) {
      const taken = isVmidTakenError(err);
      if ((err.definitiveRejection || err.submissionStarted === false) && !taken) releaseVmid(vmid);
      if (!taken || attempt === 1) throw err;
      console.warn(`[vmid] ${vmid} was taken upstream — retrying with a fresh id`);
    }
  }
}

export async function cloneVM(node, templateVmid, newVmid, name, opts = {}) {
  let resolved;
  try { resolved = await resolveNode(node, { vmid: templateVmid }); }
  catch (err) { err.submissionStarted = false; throw err; }
  const { host, nodeName } = resolved;
  const body = {
    newid: newVmid,
    name,
    full: 1,  // full clone (not linked)
    ...(opts.target && { target: opts.target }),
    ...(opts.storage && { storage: opts.storage }),
    ...(opts.description && { description: opts.description }),
  };
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'qemu', templateVmid)}/clone`, body);
}

export async function createVM(node, vmid, config) {
  let resolved;
  try { resolved = await resolveNode(node); }
  catch (err) { err.submissionStarted = false; throw err; }
  const { host, nodeName } = resolved;
  return makeRequest(host, 'POST', `/nodes/${encodeURIComponent(nodeName)}/qemu`, { vmid, ...config });
}

export async function resizeVMDisk(node, vmid, disk, size) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'PUT', `${guestPath(nodeName, 'qemu', vmid)}/resize`, { disk, size });
}

// force=1 deletes the volume; without it PVE only parks the disk as unusedN, still on storage.
export async function deleteVMDisk(node, vmid, disk) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  clearCachedVmConfig(node, vmid, 'qemu');
  return makeRequest(host, 'PUT', `${guestPath(nodeName, 'qemu', vmid)}/unlink`, { idlist: disk, force: 1 });
}

export async function startVM(node, vmid) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'qemu', vmid)}/status/start`, {});
}

export async function getStorages(node) {
  const { host, nodeName } = await resolveNode(node);
  const storages = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage`);
  return storages.filter(s => s.active && s.enabled);
}

// Resolve a node ref to the id of the pve_hosts row that owns it. Used by the
// storage-visibility guard, which is keyed by (pve_host_id, storage).
export async function getHostIdForNode(node, vmid: string | number | null = null) {
  // vmid disambiguates a legacy bare node name shared by several hosts.
  const host = await hostForNode(node, { vmid });
  return host.id;
}

// All storage pools configured on a host (cluster-wide storage.cfg view), so the
// admin exposure UI can list every pool — including ones not currently active on
// a particular node. Takes a raw pve_hosts row.
export async function getHostStoragePools(host) {
  const pools = await makeRequest(host, 'GET', '/storage');
  return pools || [];
}

export async function getISOImages(node, storage) {
  const { host, nodeName } = await resolveNode(node);
  const content = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/content?content=iso`);
  return content || [];
}

// Ask PVE to download a file from a URL into a storage. Defaults to `import`
// content — the only content type (besides images) that qemu's import-from
// accepts as a disk source on PVE 9; the storage must have the Import content
// type enabled. Pass content='iso' to populate the ISO catalog (storage needs
// the ISO content type enabled). Returns the download task UPID.
export async function downloadUrlToStorage(node, storage, url, filename, checksum, checksumAlgorithm, content = 'import') {
  const { host, nodeName } = await resolveNode(node);
  const body = { content, url, filename };
  if (checksum) {
    body.checksum = checksum;
    body['checksum-algorithm'] = checksumAlgorithm || 'sha256';
  }
  return makeRequest(host, 'POST', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/download-url`, body);
}

export async function getStorageContent(node, storage, content) {
  const { host, nodeName } = await resolveNode(node);
  const list = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/content?content=${encodeURIComponent(content)}`);
  return list || [];
}

export async function deleteVolume(node, volid) {
  const { host, nodeName } = await resolveNode(node);
  const storage = String(volid).split(':')[0];
  return makeRequest(host, 'DELETE', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/content/${encodeURIComponent(volid)}`);
}

export async function convertToTemplate(node, vmid) {
  const { host, nodeName } = await resolveNode(node);
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'qemu', vmid)}/template`, {});
}

export async function getNetworks(node) {
  const { host, nodeName } = await resolveNode(node);
  const nets = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/network`);
  return (nets || []).filter(n => n.type === 'bridge');
}

export async function getNodes() {
  const hosts = await getHosts();
  const allNodes = [];
  for (const h of hosts) {
    try {
      const nodes = await makeRequest(h, 'GET', '/nodes');
      allNodes.push(...nodes.map(n => ({ ...n, hostId: h.id, hostName: h.name, nodeRef: encodeNodeRef(h.id, n.node) })));
    } catch { /* skip */ }
  }
  return allNodes;
}

export async function getTaskStatus(node, upid, database: DbOrTx = db) {
  const ref = decodeNodeRef(node);
  if (!isValidNodeName(ref.nodeName)) throw new Error('Invalid node name');
  const path = `/nodes/${encodeURIComponent(ref.nodeName)}/tasks/${encodeURIComponent(upid)}/status`;
  if (ref.hostId !== null) return makeRequest(await getHostById(ref.hostId, database), 'GET', path);
  const hosts = await getHosts(database);
  const matches = [];
  let uncertain = false;
  for (const host of hosts) {
    try {
      const task = await makeRequest(host, 'GET', path);
      if (task && ['running', 'stopped'].includes(task.status)) matches.push(task);
      else uncertain = true;
    } catch (err) {
      if (err.upstreamStatus !== 404 && !(err.upstreamStatus === 500 && /(?:task|UPID).*not found|no such|does not exist/i.test(err.message))) uncertain = true;
    }
  }
  if (matches.length === 1 && !uncertain) return matches[0];
  throw new Error('Saved upstream task host could not be identified unambiguously');
}

// Task log lines as `[{ n, t }]`, `n` being the 1-based line number. Reading is
// forward-only (PVE has no tail parameter), so callers keep the last `n` they
// saw and pass it back as `start` to pick up where they left off.
export async function getTaskLog(node, upid, { start = 0, limit = 50 } = {}) {
  const { host, nodeName } = await resolveNode(node);
  const query = `?start=${Number(start) || 0}&limit=${Number(limit) || 50}`;
  return makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/tasks/${encodeURIComponent(upid)}/log${query}`);
}

// ── VM deletion ──────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

async function waitForGuestStopped(host, nodeName, vmtype, vmid, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await makeRequest(host, 'GET', `${guestPath(nodeName, vmtype, vmid)}/status/current`);
    if (status.status === 'stopped') return;
    await sleep(2000);
  }
  throw new Error(`Timed out waiting for ${vmtype}/${vmid} to stop`);
}

async function waitForTaskCompletion(host, nodeName, upid, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const task = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/tasks/${encodeURIComponent(upid)}/status`);
    if (task.status === 'stopped') {
      if (task.exitstatus !== 'OK') {
        throw new Error(`Proxmox task failed: ${task.exitstatus}`);
      }
      return;
    }
    await sleep(2000);
  }
  throw new Error('Timed out waiting for Proxmox task to complete');
}

// Detect whether a VMID is a qemu VM or an lxc container on its host, returning
// both the type and its current status row.
async function detectGuest(host, nodeName, vmid) {
  try {
    const status = await makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/status/current`);
    return { vmtype: 'qemu', status };
  } catch {
    const status = await makeRequest(host, 'GET', `${guestPath(nodeName, 'lxc', vmid)}/status/current`);
    return { vmtype: 'lxc', status };
  }
}

// Public form of detectGuest for callers that only need the type and must
// tolerate the VMID not existing yet (a restore may be creating it). Returns
// null when neither endpoint knows the VMID, or when the host can't be probed
// at all — the caller falls back to whatever else it knows.
export async function getGuestType(node, vmid) {
  try {
    const { host, nodeName } = await resolveNode(node, { vmid });
    const { vmtype } = await detectGuest(host, nodeName, vmid);
    return vmtype;
  } catch {
    return null;
  }
}

// Scheduler-driven graceful stop: ask the guest OS to shut down and wait up to
// `timeoutMs`; if it doesn't stop in time, fall back to a hard stop. Returns
// `{ method }` describing what actually stopped it ('none' | 'shutdown' | 'stop').
export async function scheduledStopVM(node, vmid, { timeoutMs = 120_000 } = {}, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  const { vmtype, status } = await detectGuest(host, nodeName, vmid);
  if (status.status === 'stopped') return { vmtype, method: 'none' };

  const base = `${guestPath(nodeName, vmtype, vmid)}/status`;
  try {
    await makeRequest(host, 'POST', `${base}/shutdown`, {});
    await waitForGuestStopped(host, nodeName, vmtype, vmid, timeoutMs);
    return { vmtype, method: 'shutdown' };
  } catch (shutdownErr) {
    // Graceful shutdown timed out or was refused — force it off.
    await makeRequest(host, 'POST', `${base}/stop`, {});
    await waitForGuestStopped(host, nodeName, vmtype, vmid, 60_000);
    return { vmtype, method: 'stop', shutdownError: shutdownErr.message };
  }
}

// Scheduler-driven start (qemu or lxc). No-op if already running.
export async function scheduledStartVM(node, vmid, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  const { vmtype, status } = await detectGuest(host, nodeName, vmid);
  if (status.status === 'running') return { vmtype, method: 'none' };
  await makeRequest(host, 'POST', `${guestPath(nodeName, vmtype, vmid)}/status/start`, {});
  return { vmtype, method: 'start' };
}

// Whether the host starts the guest when it boots itself.
export async function setAutostart(node, vmid, enabled: boolean, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  const { vmtype } = await detectGuest(host, nodeName, vmid);
  const path = `${guestPath(nodeName, vmtype, vmid)}/config`;
  const config = await makeRequest(host, 'GET', path);
  if ((Number(config?.onboot) === 1) === enabled) return false;
  await makeRequest(host, 'PUT', path, { onboot: enabled ? 1 : 0 });
  clearCachedVmConfig(node, vmid, vmtype);
  return true;
}

// Ask the host to reboot a guest. The host shuts it down and starts it again by
// itself, so this survives a restart of the portal. `upid` is null when the
// guest is not running.
export async function startReboot(node, vmid, timeoutSeconds: number, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  const { vmtype, status } = await detectGuest(host, nodeName, vmid);
  if (status.status !== 'running') return { vmtype, upid: null };
  const upid = await makeRequest(host, 'POST', `${guestPath(nodeName, vmtype, vmid)}/status/reboot`, { timeout: timeoutSeconds });
  return { vmtype, upid };
}

// The reset button of a VM. Containers have none.
export async function resetVM(node, vmid, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'qemu', vmid)}/status/reset`, {});
}

function isMissingGuestError(err) {
  return err?.upstreamStatus === 404
    || (err?.upstreamStatus === 500 && /(?:configuration file|config).*does not exist|(?:VM|CT) \d+ does not exist/i.test(err.message));
}

export async function guestPresence(node, vmid, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  try {
    await makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/status/current`);
    return true;
  } catch (qemuError) {
    try {
      await makeRequest(host, 'GET', `${guestPath(nodeName, 'lxc', vmid)}/status/current`);
      return true;
    } catch (lxcError) {
      if (isMissingGuestError(qemuError) && isMissingGuestError(lxcError)) return false;
      throw lxcError;
    }
  }
}

export async function resolveLegacyVmNode(node, vmid, database: DbOrTx = db) {
  const { nodeName } = decodeNodeRef(node);
  if (!isValidNodeName(nodeName)) throw new Error('Invalid node name');
  const matchingNodes: string[] = [];
  const liveNodes: string[] = [];
  for (const host of await getHosts(database)) {
    const nodes = await makeRequest(host, 'GET', '/nodes');
    if (!Array.isArray(nodes) || nodes.some((entry) => !entry || typeof entry.node !== 'string')) {
      throw new Error('Proxmox node inventory could not be verified');
    }
    if (!nodes.some((entry) => entry.node === nodeName)) continue;
    const canonical = encodeNodeRef(host.id, nodeName);
    matchingNodes.push(canonical);
    if (await guestPresence(canonical, vmid, database)) liveNodes.push(canonical);
  }
  if (liveNodes.length === 1) return liveNodes[0];
  if (liveNodes.length === 0 && matchingNodes.length === 1) return matchingNodes[0];
  throw Object.assign(new Error('Legacy VM host is unknown or ambiguous; reconcile its canonical location before deletion'), { statusCode: 409 });
}

export async function deleteVM(node, vmid, { allowMissing = false } = {}, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });

  let vmtype = 'qemu';
  let status;
  try {
    status = await makeRequest(host, 'GET', `${guestPath(nodeName, 'qemu', vmid)}/status/current`);
  } catch (qemuError) {
    try {
      status = await makeRequest(host, 'GET', `${guestPath(nodeName, 'lxc', vmid)}/status/current`);
      vmtype = 'lxc';
    } catch (lxcError) {
      if (allowMissing && isMissingGuestError(qemuError) && isMissingGuestError(lxcError)) {
        return { vmtype: null, alreadyAbsent: true };
      }
      throw lxcError;
    }
  }

  // Proxmox refuses to destroy a running guest — force-stop it first
  if (status.status === 'running') {
    await makeRequest(host, 'POST', `${guestPath(nodeName, vmtype, vmid)}/status/stop`, {});
    await waitForGuestStopped(host, nodeName, vmtype, vmid);
  }

  // purge removes the guest from backup jobs, HA and replication config
  const upid = await makeRequest(host, 'DELETE', `${guestPath(nodeName, vmtype, vmid)}?purge=1&destroy-unreferenced-disks=1`);
  await waitForTaskCompletion(host, nodeName, upid);

  clearCachedVmConfig(node, vmid, vmtype);
  _vmCache = { data: null, unreachable: new Set(), expires: 0 };
  return { vmtype };
}

// ── Cross-host (remote) migration ────────────────────────────────────────────

// Cluster-wide storage definitions (/storage — storage.cfg entries, including
// nfs server/export and cifs server/share). Used to detect storage that is
// mounted by more than one registered host.
export function getStorageDefs(host) {
  return makeRequest(host, 'GET', '/storage');
}

// Move (or reassign) one disk of a stopped/running VM. `POST move_disk`.
// opts: { storage, delete, format }. Returns task UPID.
export async function moveVmDisk(node, vmid, disk, opts = {}) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  const body = { disk, ...(opts.storage && { storage: opts.storage }) };
  if (opts.delete) body.delete = 1;
  if (opts.format) body.format = opts.format;
  clearCachedVmConfig(node, vmid, 'qemu');
  return makeRequest(host, 'POST', `${guestPath(nodeName, 'qemu', vmid)}/move_disk`, body);
}

// Public task-wait helper for multi-step orchestration (migration adopt flow).
// Throws on task failure or timeout. `onPoll` runs once per tick while the task
// is still going (progress reporting) — its failures never abort the wait.
// Poll errors are retried (a host can blip during a long migration), but only
// for maxErrorMs of continuous failure; after that the last error is surfaced.
// Thrown errors carry `exitstatus` (the PVE exit status, or 'timeout').
export async function waitForTask(node, upid, { timeoutMs = 4 * 60 * 60 * 1000, intervalMs = 4000, onPoll = null, maxErrorMs = 5 * 60 * 1000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let failingSince = null;
  for (;;) {
    // Poll once more after the deadline so a task finishing in the last interval isn't reported as a timeout.
    const expired = Date.now() >= deadline;
    let task = null;
    try {
      task = await getTaskStatus(node, upid);
      failingSince = null;
    } catch (err) {
      failingSince ??= Date.now();
      if (Date.now() - failingSince >= maxErrorMs) {
        throw new Error(`Lost track of Proxmox task: status polls kept failing for ${Math.round(maxErrorMs / 1000)}s (${err.message})`, { cause: err });
      }
    }
    if (onPoll && !(task && task.status === 'stopped')) {
      try { await onPoll(); } catch { /* progress is best-effort */ }
    }
    if (task && task.status === 'stopped') {
      if (task.exitstatus !== 'OK') throw Object.assign(new Error(`Proxmox task failed: ${task.exitstatus}`), { exitstatus: task.exitstatus || '' });
      return;
    }
    if (expired) break;
    await sleep(intervalMs);
  }
  throw Object.assign(new Error('Timed out waiting for Proxmox task to complete'), { exitstatus: 'timeout' });
}

// SHA-256 fingerprint of the TLS certificate a host actually serves, in the
// colon-separated form `remote_migrate` expects. The source PVE host pins the
// target's certificate by this fingerprint, so it must come from a live
// connection. The connection follows the same TLS policy as every other call
// to the host (pin, else assertSecureTls + per-host verify_tls).
export function getHostCertFingerprint(host) {
  const pin = hostPin(host);
  if (!pin) assertSecureTls(host);
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host: host.host,
      port: host.port,
      servername: sniForHost(host),
      rejectUnauthorized: pin ? false : host.verify_tls !== false,
    }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (!cert?.fingerprint256) {
        reject(new Error(`Could not read the TLS certificate fingerprint of ${host.name || host.host}`));
        return;
      }
      if (pin && !fingerprintMatches(cert.fingerprint256, pin)) {
        reject(pinMismatchError(host, cert.fingerprint256, pin));
        return;
      }
      resolve(cert.fingerprint256);
    });
    socket.setTimeout(10000, () => socket.destroy(new Error(`Timed out reading the TLS certificate of ${host.name || host.host}`)));
    socket.on('error', reject);
  });
}

const TLS_TRUST_CODE = /CERT|SELF_SIGNED|SIGNATURE|ISSUER|ALTNAME/;
const UNREACHABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET', 'EPIPE']);

// Buckets a failed connection attempt for the "Test connection" result.
export function classifyConnectionError(err) {
  const code = String(err?.code || '');
  if (code === 'PVE_TLS_PIN_MISMATCH') return 'fingerprint_mismatch';
  if (TLS_TRUST_CODE.test(code) || /TLS verification is disabled/.test(err?.message || '')) return 'tls_untrusted';
  if (err?.upstreamStatus === 401 || err?.upstreamStatus === 403) return 'auth_failed';
  if (code === 'ETIMEDOUT' || /timeout/i.test(err?.message || '')) return 'timeout';
  if (UNREACHABLE_CODES.has(code)) return 'unreachable';
  return 'error';
}

const TEST_MESSAGES = {
  fingerprint_mismatch: 'The host presented a different certificate than the pinned one.',
  tls_untrusted: 'The host certificate is not trusted. Pin its certificate, or add its CA via NODE_EXTRA_CA_CERTS.',
  auth_failed: 'The host rejected the API token (check token ID, secret and its permissions).',
  timeout: 'The host did not answer in time.',
  unreachable: 'The host could not be reached (check host, port and firewall).',
  error: 'The connection test failed.',
};

// One authenticated GET /version with the given (unsaved) settings. Never
// echoes upstream text, which can contain addresses or token fragments.
export async function testHostConnection(host) {
  try {
    const version = await makeRequest(host, 'GET', '/version');
    return { ok: true, version: version?.version || null };
  } catch (err) {
    const category = classifyConnectionError(err);
    return {
      ok: false, category, error: TEST_MESSAGES[category],
      ...(category === 'fingerprint_mismatch' ? { presentedFingerprint: err.presentedFingerprint } : {}),
      ...(err?.upstreamStatus ? { status: err.upstreamStatus } : {}),
    };
  }
}

// Start a cross-cluster migration (PVE `remote_migrate`, 7.3+ / experimental —
// the API behind `qm remote-migrate` / `pct remote-migrate`). The source host
// drives the task and connects to the target by API token + certificate
// fingerprint; the guest lands on the node behind the target host's API
// address. The VMID is kept (the portal allocates VMIDs globally unique across
// hosts). Returns the UPID of the migration task on the source node.
export async function remoteMigrateVm(sourceNode, vmid, vmtype, targetHost, opts = {}) {
  const { host, nodeName } = await resolveNode(sourceNode, { vmid });
  if (host.id === targetHost.id) {
    throw new Error('Source and target are the same Proxmox host');
  }
  assertSecureTls(targetHost, 'Target Proxmox host');

  const fingerprint = await getHostCertFingerprint(targetHost);
  const endpoint = [
    `host=${targetHost.host}`,
    `port=${targetHost.port}`,
    `apitoken=PVEAPIToken=${targetHost.token_id}=${decryptSecret(targetHost.token_secret)}`,
    `fingerprint=${fingerprint}`,
  ].join(',');

  const body = {
    'target-endpoint': endpoint,
    'target-storage': opts.targetStorage,
    'target-bridge': opts.targetBridge,
    'target-vmid': guestId(vmid),
    delete: opts.deleteSource ? 1 : 0,
  };
  // QEMU supports live migration (`online`); LXC only offline or restart mode.
  if (vmtype === 'qemu') body.online = opts.online ? 1 : 0;
  else body.restart = opts.restart ? 1 : 0;

  opts.onSubmit?.();
  const upid = await makeRequest(host, 'POST', `${guestPath(nodeName, vmtype, vmid)}/remote_migrate`, body);
  if (typeof upid !== 'string' || !upid.startsWith('UPID:')) throw new Error('Proxmox migration response did not contain a task identifier');
  clearCachedVmConfig(sourceNode, vmid, vmtype);
  _vmCache = { data: null, unreachable: new Set(), expires: 0 };
  return upid;
}

// ── Snapshot helpers ─────────────────────────────────────────────────────────

export async function getSnapshots(node, vmid, vmtype = 'qemu') {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, vmtype, vmid)}/snapshot`);
}

export async function createSnapshot(node, vmid, vmtype = 'qemu', name, description = '', vmstate = false) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  const body = { snapname: snapshotName(name), ...(description && { description }), ...(vmtype === 'qemu' && { vmstate: vmstate ? 1 : 0 }) };
  return makeRequest(host, 'POST', `${guestPath(nodeName, vmtype, vmid)}/snapshot`, body);
}

export async function deleteSnapshot(node, vmid, vmtype = 'qemu', snapname) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'DELETE', `${guestPath(nodeName, vmtype, vmid)}/snapshot/${snapshotName(snapname)}`);
}

export async function rollbackSnapshot(node, vmid, vmtype = 'qemu', snapname) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'POST', `${guestPath(nodeName, vmtype, vmid)}/snapshot/${snapshotName(snapname)}/rollback`, {});
}

export async function getSnapshotConfig(node, vmid, vmtype, snapname) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  return makeRequest(host, 'GET', `${guestPath(nodeName, vmtype, vmid)}/snapshot/${snapshotName(snapname)}/config`);
}

// ── Backup helpers ──────────────────────────────────────────────────────────

// The guest configuration stored inside a backup archive, as .conf text.
export async function getBackupConfig(node, volid) {
  const { host, nodeName } = await resolveNode(node);
  return makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/vzdump/extractconfig?volume=${encodeURIComponent(volid)}`);
}

// Storages that are off or fail to answer are skipped; `onIncomplete` says so,
// for callers that must not mistake a partial list for "no backups left".
export async function getVMBackups(node, vmid, database: DbOrTx = db, { onIncomplete }: { onIncomplete?: () => void } = {}) {
  const { host, nodeName } = await resolveNode(node, { vmid, database });
  // List all storages, then check each backup-capable one for this VM's backups
  const storages = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage`);
  const backupStorages = storages.filter(s => s.active && s.enabled && s.content?.includes('backup'));
  // Disabled entries include storages limited to other nodes, so only an enabled
  // storage that is not responding makes the list partial. One an administrator
  // switched off looks the same here; only the cluster config tells them apart.
  if (storages.some(s => s.enabled && !s.active && s.content?.includes('backup'))) onIncomplete?.();
  else if (onIncomplete) {
    try {
      const configured = await makeRequest(host, 'GET', '/storage');
      if (configured.some(s => s.disable && s.content?.includes('backup'))) onIncomplete();
    } catch { onIncomplete(); }
  }
  const allBackups = [];
  for (const s of backupStorages) {
    try {
      const content = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(s.storage)}/content?content=backup&vmid=${guestId(vmid)}`);
      if (content) allBackups.push(...content.map(b => ({ ...b, storage: s.storage })));
    } catch { onIncomplete?.(); }
  }
  // Sort newest first
  allBackups.sort((a, b) => (b.ctime || 0) - (a.ctime || 0));
  return allBackups;
}

export async function createVMBackup(node, vmid, opts = {}) {
  const { host, nodeName } = await resolveNode(node, { vmid });
  const body = {
    vmid: guestId(vmid),
    mode: opts.mode || 'snapshot',
    compress: opts.compress || 'zstd',
    ...(opts.storage && { storage: opts.storage }),
    ...(opts.notes && { 'notes-template': opts.notes }),
    ...(opts.remove !== undefined && { remove: opts.remove }),
  };
  return makeRequest(host, 'POST', `/nodes/${encodeURIComponent(nodeName)}/vzdump`, body);
}

export async function restoreVMBackup(node, vmid, archive, storage, vmtype = 'qemu') {
  const { host, nodeName } = await resolveNode(node, { vmid });
  const isLxc = vmtype === 'lxc';
  const body = isLxc
    ? {
        vmid: guestId(vmid),
        ostemplate: archive,
        restore: 1,
        force: 1,
        ...(storage && { storage }),
      }
    : {
        vmid: guestId(vmid),
        archive,
        force: 1,
        ...(storage && { storage }),
      };
  return makeRequest(host, 'POST', `/nodes/${encodeURIComponent(nodeName)}/${guestKind(vmtype)}`, body);
}

export async function deleteVMBackup(node, storage, volid, database: DbOrTx = db) {
  const { host, nodeName } = await resolveNode(node, { database });
  return makeRequest(host, 'DELETE', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/content/${encodeURIComponent(volid)}`);
}

export async function getBackupStorages(node) {
  const { host, nodeName } = await resolveNode(node);
  const storages = await makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage`);
  return storages.filter(s => s.active && s.enabled && s.content?.includes('backup'));
}

// ── File-level restore from backups ─────────────────────────────────────────

export async function listBackupFiles(node, storage, volid, filepath = '/') {
  const { host, nodeName } = await resolveNode(node);
  const params = new URLSearchParams({ volume: volid, filepath });
  return makeRequest(host, 'GET', `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/file-restore/list?${params}`);
}

export async function downloadBackupFile(node, storage, volid, filepath, signal?: AbortSignal) {
  const { host, nodeName } = await resolveNode(node);
  const params = new URLSearchParams({ volume: volid, filepath });
  const path = `/nodes/${encodeURIComponent(nodeName)}/storage/${encodeURIComponent(storage)}/file-restore/download?${params}`;
  const url = new URL(`https://${host.host}:${host.port}/api2/json${path}`);
  assertStableApiPath(url, path);
  const authHeader = `PVEAPIToken=${host.token_id}=${decryptSecret(host.token_secret)}`;

  // Use Node https module for proper TLS handling (fetch doesn't support agent)
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET',
      headers: { Authorization: authHeader },
      agent: agentForHost(host),
      signal,
    }, (res) => {
      if (res.statusCode >= 400) {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => reject(new Error(`Download failed: ${res.statusCode} ${body}`)));
        return;
      }
      resolve({ stream: res, headers: res.headers });
    });
    req.on('error', reject);
    // An idle upstream must not keep the download (and its connection) open.
    req.setTimeout?.(5 * 60 * 1000, () => req.destroy(new Error('Proxmox download timed out')));
    req.end();
  });
}

// ── Exports for VNC WS proxy (needs raw host/port/token for node) ────────────

export async function getHostForNode(nodeName) {
  const host = await hostForNode(nodeName);
  return {
    host: host.host,
    port: host.port,
    tokenId: host.token_id,
    tokenSecret: decryptSecret(host.token_secret),
    verifyTls: host.verify_tls !== false,
    pinned: !!host.tls_fingerprint,
    agent: agentForHost(host),
  };
}
