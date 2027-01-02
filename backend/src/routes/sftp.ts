import { Router } from 'express';
import { createHash } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import Busboy from 'busboy';
import ssh2 from 'ssh2';
import { basename, posix } from 'path';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { sessions, sshKeys, users } from '../db/schema/index.ts';
import { requireAuth, requireInteractiveSession } from '../middleware/auth.ts';
import { userCanPerformVmOp } from '../utils/vmAccess.ts';
import { normalizeSshHostFingerprint } from '../utils/sshHostKey.ts';
import { decryptSecret } from '../utils/secrets.ts';
import { sanitizeError } from '../utils/sanitize.ts';
import { errorPayload } from '../utils/httpError.ts';
import { createSshConnection } from '../utils/sshConnect.ts';
import { authorizeSshTarget, sshConnectionRateLimited } from '../services/sshTargetPolicy.ts';
import { logAudit } from '../utils/audit.ts';
import { sftpClientError } from '../utils/sftpError.ts';
import { readDirectory, readLinks, readSmallFile } from '../utils/sftpList.ts';
import { log } from '../utils/logger.ts';
import { boundedString } from '../utils/validation.ts';
import { keepConnection, sftpSessions, revokeUserSftpSessions, takeConnection, type OpenSftp } from '../utils/sftpSessions.ts';
import { getGlobalSshConfig, getUserSshConfig } from '../utils/sshConfigLookup.ts';

export { sftpSessions } from '../utils/sftpSessions.ts';

const router = Router();
router.use(requireAuth, requireInteractiveSession);

const SFTP_SESSION_EXPIRED = 'SFTP_SESSION_EXPIRED';

/**
 * The upload path settles its response by hand — it has to hang up rather than
 * drain gigabytes of a rejected transfer — so it needs the body without the
 * send. Same contract as sendError() otherwise; the raw SSH string stays in the
 * log because a translated payload no longer carries it.
 */
function uploadFailure(req, err) {
  const { status: _status, ...payload } = sftpClientError(err);
  log('error', 'sftp_upload_failed', { requestId: req.requestId, code: payload.code, errorName: err?.name || 'Error' });
  return { ...payload, requestId: req.requestId };
}

function sendSftpError(req, res, err) {
  if (err?.status && err.status < 500) {
    return res.status(err.status).json({ ...errorPayload(err, err.status), ...(err.code ? { code: err.code } : {}) });
  }
  const { status, ...payload } = sftpClientError(err);
  log('error', 'sftp_operation_failed', { requestId: req.requestId, code: payload.code, errorName: err?.name || 'Error' });
  return res.status(status).json({ ...payload, requestId: req.requestId });
}

// ─── SFTP session store ─────────────────────────────────────────────────────

const TOKEN_TTL = 30 * 60 * 1000;
const TOKEN_MAX_LIFETIME = 8 * 60 * 60 * 1000;

function pathAuditMetadata(value) {
  const depth = String(value || '').split('/').filter(Boolean).length;
  return `pathDepth=${Math.min(depth, 100)}`;
}

function purgeExpired() {
  const now = Date.now();
  for (const [k, v] of sftpSessions) {
    if (v.expires <= now || v.absoluteExpires <= now) sftpSessions.delete(k);
  }
}

// Files has its own token and can outlive the SSH socket that opened it.
const sftpOp = (workspaceServer?: number) => workspaceServer === undefined ? 'vm.sftp.connect' : 'vm.ssh.workspace';

async function resolveSession(req, token, deny) {
  const sess = sftpSessions.get(token);
  const expired = () => {
    deny(410, { error: 'SFTP session expired or invalid', code: SFTP_SESSION_EXPIRED });
    return null;
  };
  if (!sess || sess.expires <= Date.now() || sess.absoluteExpires <= Date.now()) {
    if (sess) sftpSessions.delete(token);
    return expired();
  }
  if (sess.userId !== req.session.userId || !sess.sessionId || sess.sessionId !== req.sessionID) {
    deny(403, { error: 'Access denied' });
    return null;
  }

  const [user] = await db.select({ is_admin: users.is_admin }).from(users).where(eq(users.id, sess.userId)).limit(1);
  if (!user) {
    revokeUserSftpSessions(sess.userId);
    return expired();
  }
  const [portalSession] = await db.select({ sess: sessions.sess, expire: sessions.expire })
    .from(sessions).where(eq(sessions.sid, sess.sessionId)).limit(1);
  const stored = portalSession?.sess as { userId?: number; twoFactorEnrollmentOnly?: boolean } | undefined;
  if (!portalSession || portalSession.expire.getTime() <= Date.now() || stored?.userId !== sess.userId || stored.twoFactorEnrollmentOnly) {
    sftpSessions.delete(token);
    return expired();
  }
  const { workspaceServer } = sess;
  if (!await userCanPerformVmOp(sess.userId, sess.node, sess.vmid, user.is_admin === true, sftpOp(workspaceServer))
    || (workspaceServer !== undefined && workspaceServer !== (await getGlobalSshConfig(sess.node, sess.vmid))?.id)) {
    sftpSessions.delete(token);
    deny(403, { error: 'Access denied' });
    return null;
  }
  if (sftpSessions.get(token) !== sess || sess.expires <= Date.now() || sess.absoluteExpires <= Date.now()) {
    sftpSessions.delete(token);
    return expired();
  }
  sess.expires = Math.min(Date.now() + TOKEN_TTL, sess.absoluteExpires);
  return sess;
}

/** Open an SSH connection and start the SFTP subsystem, returning both. */
// `signal` (optional) aborts the handshake and the subsystem request when the
// caller's client goes away before the SFTP channel is ready.
async function openSftp(sess, signal?: AbortSignal): Promise<OpenSftp> {
  const conn: any = await createSshConnection({
    host: sess.host,
    port: sess.port,
    username: sess.username,
    privateKey: sess.privateKey,
    passphrase: sess.passphrase,
    hostFingerprint: sess.hostFingerprint,
  }, signal);

  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) {
        conn.end();
        return reject(err);
      }
      // A connection that is kept can end before the next operation wants it.
      for (const source of [conn, sftp]) source.on('close', () => { if (sess.kept?.conn === conn) takeConnection(sess)?.conn.end(); });
      resolve({ conn, sftp });
    });
  });
}

// The server is the member's own guest, so no reply from it can be counted on.
// Each short operation (connect, subsystem and command) is raced against one
// deadline that also drops the connection; it ends early if the client leaves.
// One that succeeds leaves its connection for the next (utils/sftpSessions.ts).
// Listings are additionally capped in utils/sftpList.ts.
const SFTP_OP_TIMEOUT_MS = 60_000;

async function runSftpOperation<T>(sess, res, operation: (sftp) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let opened: OpenSftp | undefined;
  let timer;
  const hangUp = () => { abort.abort(); opened?.conn.end(); };
  res.on('close', hangUp);
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      hangUp();
      reject(Object.assign(new Error('SFTP operation timed out'), { code: 'ETIMEDOUT' }));
    }, SFTP_OP_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    const result = await Promise.race([expired, (async () => {
      opened = takeConnection(sess) ?? await openSftp(sess, abort.signal);
      return operation(opened.sftp);
    })()]);
    if (!abort.signal.aborted) {
      keepConnection(sess, opened!);
      opened = undefined;
    }
    return result;
  } finally {
    clearTimeout(timer);
    res.off('close', hangUp);
    opened?.conn.end();
  }
}

// ─── Routes ─────────────────────────────────────────────────────────────────

/** Create an SFTP session token. */
router.post('/connect', async (req, res) => {
  if (!req.sessionID) return res.status(403).json({ error: 'An interactive portal session is required' });
  const { node, vmid, keyId, passphrase = '', workspaceServer } = req.body;
  if (!node || !vmid || !keyId) {
    return res.status(400).json({ error: 'node, vmid, and keyId are required' });
  }
  if (!await userCanPerformVmOp(req.session.userId, node, vmid, req.session.isAdmin, sftpOp(workspaceServer))) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const [key] = await db
    .select({ private_key: sshKeys.private_key })
    .from(sshKeys)
    .where(and(eq(sshKeys.id, parseInt(keyId, 10)), eq(sshKeys.user_id, req.session.userId)))
    .limit(1);
  if (!key) return res.status(404).json({ error: 'SSH key not found' });

  const global = await getGlobalSshConfig(node, vmid);
  const userRow = await getUserSshConfig(req.session.userId, node, vmid);

  if (workspaceServer !== undefined && workspaceServer !== global?.id) {
    return res.status(409).json({ error: 'The SSH configuration changed. Reload the workspace to check this server.' });
  }
  if (!global?.host) {
    return res.status(400).json({ error: 'SSH host is not configured for this VM' });
  }
  if (!global.host_fingerprint) {
    return res.status(400).json({ error: 'SSH host fingerprint is not configured for this VM' });
  }

  if (await sshConnectionRateLimited(req.session.userId, 'sftp-connect', 30)) {
    return res.status(429).json({ error: 'Too many SFTP connection attempts — try again in a minute' });
  }

  let target;
  try {
    target = await authorizeSshTarget({
      userId: req.session.userId, isAdmin: req.session.isAdmin, node, vmid,
      host: global.host, port: global.port || 22,
    });
  } catch (err) { return sendSftpError(req, res, err); }

  purgeExpired();

  const token = uuidv4();
  const now = Date.now();
  sftpSessions.set(token, {
    workspaceServer,
    userId: req.session.userId,
    sessionId: req.sessionID,
    node,
    vmid,
    host: target.host,
    port: target.port,
    username: userRow?.username || 'root',
    hostFingerprint: normalizeSshHostFingerprint(global.host_fingerprint),
    privateKey: decryptSecret(key.private_key),
    passphrase,
    expires: now + TOKEN_TTL,
    absoluteExpires: now + TOKEN_MAX_LIFETIME,
  });

  await logAudit(req, 'sftp_session_created', `${node}/${vmid}`, `port=${target.port}${target.adminOverride ? '; admin override' : ''}`);
  res.json({ token });
});

/** List a remote directory. */
router.post('/ls', async (req, res) => {
  const { token, path: dirPath = '/' } = req.body;
  const sess = await resolveSession(req, token, (status, body) => res.status(status).json(body));
  if (!sess) return;

  try {
    const { resolvedPath, list, links, truncated } = await runSftpOperation(sess, res, async (sftp) => {
      // Resolve '.' or '~' to the actual absolute path. This one deliberately has
      // no `reject`: a server that cannot realpath still gets the listing attempt
      // against the path as given, and readdir below reports the real failure.
      const resolvedPath = await new Promise((resolve) => {
        sftp.realpath(dirPath, (err, absPath) => (err ? resolve(dirPath) : resolve(absPath)));
      });
      const listing = await readDirectory(sftp, resolvedPath as string);
      const links = await readLinks(sftp, resolvedPath as string, listing.entries);
      return { resolvedPath, list: listing.entries, links, truncated: listing.truncated };
    });

    const entries = list.map((e) => {
      const target = links.get(e.filename);
      const { size, mtime } = target || e.attrs;
      return {
        name: e.filename,
        type: e.attrs.isDirectory() ? 'directory' : e.attrs.isSymbolicLink() ? 'symlink' : 'file',
        // Where a link leads, so it can be opened like what it stands for.
        ...(target ? { target: target.isDirectory() ? 'directory' : 'file' } : {}),
        size,
        modifyTime: mtime * 1000,
      };
    });

    // Sort: directories first, then alphabetical
    entries.sort((a, b) => {
      if (a.type === 'directory' && b.type !== 'directory') return -1;
      if (a.type !== 'directory' && b.type === 'directory') return 1;
      return a.name.localeCompare(b.name);
    });

    res.json({ path: resolvedPath, entries, ...(truncated ? { truncated: true } : {}) });
  } catch (err) {
    sendSftpError(req, res, err);
  }
});

/** Download a remote file. */
router.get('/download', async (req, res) => {
  const { token, path: filePath } = req.query;
  let conn, sftp, stream;
  let clientGone = false;
  const opening = new AbortController();
  // A cancelled download pauses the read stream forever (neither 'end' nor
  // 'error' fires), so release the SSH connection when the response closes.
  // Registered before the first await so a client that leaves early is seen;
  // the abort reaches the SSH client while openSftp is still pending.
  res.on('close', () => {
    clientGone = true;
    opening.abort();
    stream?.destroy();
    conn?.end();
  });

  const sess = await resolveSession(req, token, (status, body) => res.status(status).json(body));
  if (!sess || clientGone) return;
  if (!filePath) return res.status(400).json({ error: 'path is required' });

  try {
    ({ conn, sftp } = await openSftp(sess, opening.signal));
    if (clientGone) {
      conn.end();
      return;
    }

    const stat = await new Promise((resolve, reject) => {
      sftp.stat(filePath, (err, s) => (err ? reject(err) : resolve(s)));
    });
    if (clientGone) {
      conn.end();
      return;
    }

    // Remote filename is untrusted — strip quotes/control chars from the ASCII
    // fallback and carry the real name RFC5987-encoded in filename*.
    const rawName = basename(filePath);
    const asciiName = rawName.replace(/["\\\x00-\x1f\x7f]/g, '_');
    const encodedName = encodeURIComponent(rawName)
      .replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.setHeader('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`);
    res.setHeader('Content-Type', 'application/octet-stream');
    if (stat.size != null) res.setHeader('Content-Length', stat.size);

    stream = sftp.createReadStream(filePath);
    stream.pipe(res);

    stream.on('error', (err) => {
      if (!res.headersSent) {
        sendSftpError(req, res, err);
      } else {
        console.error('SFTP download failed mid-stream:', err?.message || err);
      }
      conn.end();
    });

    stream.on('end', () => conn.end());
  } catch (err) {
    if (!res.headersSent) {
      sendSftpError(req, res, err);
    } else {
      console.error('SFTP download failed:', err?.message || err);
    }
    conn?.end();
  }
});

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

// What the browser shows is held in memory on the way: text up to 1 MB and
// photos. Anything bigger is a download, which is streamed.
const READ_MAX_BYTES = 16 * 1024 * 1024;

/** The content of a small file, with the hash that /save wants to see again. */
router.post('/read', async (req, res) => {
  const { token, path: filePath } = req.body;
  const sess = await resolveSession(req, token, (status, body) => res.status(status).json(body));
  if (!sess) return;
  if (!filePath) return res.status(400).json({ error: 'path is required' });
  const max = Math.min(Number.parseInt(req.body.max, 10) || READ_MAX_BYTES, READ_MAX_BYTES);

  try {
    const data = await runSftpOperation(sess, res, async (sftp) => {
      const attrs = await new Promise<any>((resolve, reject) => {
        sftp.stat(filePath, (err, found) => (err ? reject(err) : resolve(found)));
      });
      // A pipe or a device would never end.
      if (!attrs.isFile()) throw Object.assign(new Error('Only regular files can be opened'), { status: 400, code: 'SFTP_NOT_A_FILE' });
      return attrs.size > max ? null : readSmallFile(sftp, filePath, max);
    });
    if (!data) return res.status(413).json({ error: 'This file is too large to open here', code: 'SFTP_FILE_TOO_LARGE' });
    res.set({ 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'X-File-Hash': sha256(data) });
    res.send(data);
  } catch (err) {
    sendSftpError(req, res, err);
  }
});

/**
 * Receive one file: an upload, or a text file from the editor.
 *
 * The multipart body is piped straight into the SFTP write stream, so an upload
 * never lands in this process's memory and the only ceiling on its size is free
 * space on the remote host. `token` and `path` are sent ahead of the file part,
 * which lets the session be checked before any bytes reach the guest.
 *
 * A file that exists is replaced only with `replace`. An upload names a folder in
 * `path`, the editor the file itself. The editor can also send `hash`, the
 * SHA-256 of what it opened: then a file that is different by now is left alone.
 */
function receiveFile(req, res, saving: boolean) {
  let bb;
  try {
    // 'token', 'path' and 'replace' or 'hash' come before the one file. Without limits
    // busboy buffers unlimited fields of up to 1 MiB each before any token check.
    // (partsLimit fires on reaching the number, hence one more than needed.)
    bb = Busboy({ headers: req.headers, limits: { files: 1, fields: 3, parts: 5, fieldSize: 8192 } });
  } catch {
    return res.status(400).json({ error: 'Expected a multipart/form-data upload' });
  }

  const fields = Object.create(null);
  let conn = null;
  let sawFile = false;
  let settled = false;
  /** Replaced once a partially written file can exist on the remote host. */
  let discardPartial = (done) => done();

  /** Stop parsing and answer at most once. */
  const settle = (respond) => {
    if (settled) return;
    settled = true;
    req.unpipe(bb);
    bb.removeAllListeners();
    bb.on('error', () => {});
    respond();
  };

  const succeed = (body) => settle(() => {
    conn?.end();
    conn = null;
    const sess = sftpSessions.get(fields.token);
    // Fire-and-forget: the upload has already completed and the response is
    // being sent from a non-async stream callback, so the audit write cannot be
    // awaited — never let an audit failure disrupt the reply (M13).
    if (sess) logAudit(req, saving ? 'sftp_save' : 'sftp_upload', `${sess.node}/${sess.vmid}`, `${pathAuditMetadata(body.path)}; bytes=${body.size}`)
      .catch((err) => log('warn', 'sftp_upload_audit_failed', { requestId: req.requestId, error: err?.message }));
    if (!res.headersSent && res.writable) res.json(body);
  });

  // `body` is either a plain message or an already-built error payload.
  const fail = (status, body) => settle(() => {
    if (!res.headersSent && res.writable) {
      // Hang up rather than draining the rest of an upload we have already
      // rejected — what is still on the wire may be gigabytes.
      res.set('Connection', 'close');
      res.status(status).json(typeof body === 'string' ? { error: body } : body);
    }
    // Never leave a truncated file behind under the name the user expects.
    // Answering first keeps a stalled cleanup from hanging the request.
    discardPartial(() => { conn?.end(); conn = null; });
  });

  bb.on('field', (name, value, info) => {
    if (!['token', 'path', 'replace', ...(saving ? ['hash'] : [])].includes(name) || info?.valueTruncated) return fail(400, 'Unexpected form field');
    fields[name] = value;
  });
  bb.on('fieldsLimit', () => fail(400, 'Too many form fields'));
  bb.on('partsLimit', () => fail(400, 'Too many form parts'));

  bb.on('file', (name, fileStream, info) => {
    // Busboy destroys a part's stream with an error when the body is cut short;
    // a part with no listener would take the whole process down.
    fileStream.on('error', () => {});
    if (settled || sawFile || name !== 'file') return fileStream.resume();
    sawFile = true;

    const filename = basename((saving ? fields.path : info.filename) || '');
    if (!filename) return fail(400, 'No file uploaded');
    let remotePath = saving ? fields.path : posix.join(fields.path || '/', filename);

    // Hold the part until the SSH channel is up; backpressure keeps the client
    // from running ahead of us.
    fileStream.pause();
    fileStream.on('error', (err) => fail(500, uploadFailure(req, err)));

    resolveSession(req, fields.token, fail).then(async (sess) => {
      if (!sess || settled) return;
      const { conn: sshConn, sftp } = await openSftp(sess);
      if (settled) return sshConn.end();
      conn = sshConn;
      // Like other editors, this one follows a link: the file behind it is
      // replaced and the link stays.
      if (saving) remotePath = await new Promise((resolve) => sftp.realpath(fields.path, (err, real) => resolve(err ? fields.path : real)));
      const tempPath = posix.join(posix.dirname(remotePath), `.homelabrrr-upload-${uuidv4()}.tmp`);

      const readDestination = () => new Promise((resolve, reject) => {
        sftp.lstat(remotePath, (err, attrs) => {
          if (err?.code === ssh2.utils.sftp.STATUS_CODE.NO_SUCH_FILE) return resolve(null);
          if (err) return reject(err);
          resolve(attrs);
        });
      });
      const canReplace = (attrs) => {
        if (!attrs) return true;
        let error, code;
        if (attrs.isSymbolicLink()) {
          error = 'Uploads cannot replace symbolic links; choose the target file directly';
          code = 'SFTP_SYMLINK_DESTINATION';
        } else if (!attrs.isFile()) {
          error = 'Uploads can only replace regular files';
          code = 'SFTP_UNSAFE_OVERWRITE';
        } else if (![attrs.uid, attrs.gid, attrs.mode].every((value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff)
          || Object.keys(attrs.extended || {}).length > 0) {
          error = 'The destination metadata cannot be safely preserved';
          code = 'SFTP_UNSAFE_OVERWRITE';
        }
        if (!error) return true;
        fail(409, { error, code, requestId: req.requestId });
        return false;
      };
      const destination = await readDestination();
      if (settled || !canReplace(destination)) return;
      const changed = () => fail(409, {
        error: saving ? 'The file changed on the server since it was opened' : 'The destination changed during the upload; retry the upload',
        code: 'SFTP_DESTINATION_CHANGED', requestId: req.requestId,
      });
      if (fields.hash && !destination) return changed();
      // The browser asks before it replaces a file it can see. This catches one
      // that appeared since, so an upload never replaces anything unasked.
      if (destination && !fields.hash && fields.replace !== '1') {
        return fail(409, { error: `${filename} already exists in this folder`, code: 'SFTP_DESTINATION_EXISTS', requestId: req.requestId });
      }
      const destinationUnchanged = async () => {
        if (settled) return false;
        const current = await readDestination();
        if (settled || !canReplace(current)) return false;
        if (Boolean(current) !== Boolean(destination)
          || (current && ['uid', 'gid', 'mode', 'size', 'mtime'].some((key) => current[key] !== destination[key]))) {
          changed();
          return false;
        }
        return true;
      };

      const opened = new Promise((resolve, reject) => {
        // A replacement stays private until it gets the old file's owner and mode.
        // A new file gets what the server gives any new file (0666 less its umask),
        // so a web or game server under another user can read it.
        sftp.open(tempPath, 'wx', destination ? 0o600 : 0o666, (err, handle) => (err ? reject(err) : resolve(handle)));
      });
      discardPartial = (done) => {
        opened.then((handle) => {
          sftp.close(handle, () => sftp.unlink(tempPath, () => done()));
        }, () => done());
      };
      const handle = await opened;
      if (settled) return;

      const writeStream = sftp.createWriteStream(tempPath, { handle, autoClose: false });
      const written = saving ? createHash('sha256') : null;
      let prepared = false;
      let bytes = 0;
      let touched = Date.now();

      discardPartial = (done) => {
        fileStream.unpipe(writeStream);
        writeStream.destroy(null, () => sftp.unlink(tempPath, () => done()));
      };

      fileStream.on('data', (chunk) => {
        bytes += chunk.length;
        written?.update(chunk);
        // A transfer measured in gigabytes can outlive TOKEN_TTL, which would
        // then reject every remaining file in the batch. Keep it warm.
        const now = Date.now();
        if (now - touched > 60_000) {
          touched = now;
          sess.expires = Math.min(now + TOKEN_TTL, sess.absoluteExpires);
        }
      });

      writeStream.on('error', (err) => fail(500, uploadFailure(req, err)));
      writeStream.on('finish', () => {
        const prepare = async () => {
          if (settled || !await destinationUnchanged()) return;
          const statTemp = () => new Promise((resolve, reject) => {
            sftp.fstat(handle, (err, attrs) => (err ? reject(err) : resolve(attrs)));
          });
          const attrs = await statTemp();
          if (settled) return;
          if (!destination) {
            if (!attrs.isFile()) return fail(500, 'Upload did not complete');
            prepared = true;
            return writeStream.destroy();
          }
          const mode = destination.mode & 0o7777;
          if (attrs.uid !== destination.uid || attrs.gid !== destination.gid) {
            await new Promise((resolve, reject) => {
              sftp.fchown(handle, destination.uid, destination.gid, (err) => (err ? reject(err) : resolve()));
            });
          }
          if (settled) return;
          await new Promise((resolve, reject) => {
            sftp.fchmod(handle, mode, (err) => (err ? reject(err) : resolve()));
          });
          if (settled) return;
          const preserved = await statTemp();
          if (settled) return;
          if (!preserved.isFile() || !Number.isInteger(preserved.mode) || (preserved.mode & 0o7777) !== mode
            || preserved.uid !== destination.uid || preserved.gid !== destination.gid) {
            return fail(409, { error: 'The destination metadata could not be preserved', code: 'SFTP_UNSAFE_OVERWRITE', requestId: req.requestId });
          }
          prepared = true;
          writeStream.destroy();
        };
        prepare().catch((err) => fail(500, uploadFailure(req, err)));
      });
      writeStream.on('close', () => {
        if (settled) return;
        if (!prepared || !writeStream.writableFinished) return fail(500, 'Upload did not complete');
        const renamed = (err) => {
          if (err) return fail(500, uploadFailure(req, err));
          succeed({ ok: true, path: remotePath, size: bytes, ...(written ? { hash: written.digest('hex') } : {}) });
        };
        const commit = async () => {
          const rename = () => {
            destinationUnchanged().then((unchanged) => {
              if (unchanged) sftp.rename(tempPath, remotePath, renamed);
            }).catch((err) => fail(500, uploadFailure(req, err)));
          };
          // Size and time can look the same after a quick edit; the content cannot.
          // Compared last, right before the rename.
          if (fields.hash) {
            const now = await readSmallFile(sftp, remotePath, READ_MAX_BYTES);
            if (!now || sha256(now) !== fields.hash) return changed();
          }
          if (!await destinationUnchanged()) return;
          if (typeof sftp.ext_openssh_rename !== 'function') return rename();
          try {
            sftp.ext_openssh_rename(tempPath, remotePath, (err) => {
              if (err?.code === ssh2.utils.sftp.STATUS_CODE.OP_UNSUPPORTED) return rename();
              renamed(err);
            });
          } catch (err) {
            if (err.message !== 'Server does not support this extended request') throw err;
            rename();
          }
        };
        commit().catch((err) => fail(500, uploadFailure(req, err)));
      });

      fileStream.pipe(writeStream);
    }).catch((err) => fail(500, uploadFailure(req, err)));
  });

  // A malformed multipart body — busboy's own text, not upstream, but there is
  // no reason for it to reach the browser unfiltered either.
  bb.on('error', (err) => fail(400, sanitizeError(err?.message)));
  bb.on('close', () => { if (!sawFile) fail(400, 'No file uploaded'); });

  // Tab closed or network dropped mid-transfer. The response is already gone,
  // so this just discards the partial file and releases the SSH connection.
  res.on('close', () => fail(499, 'Upload aborted'));

  req.pipe(bb);
}

/** Upload a file to a remote directory. */
router.post('/upload', (req, res) => receiveFile(req, res, false));

/** Save a text file that was opened in the editor. */
router.post('/save', (req, res) => receiveFile(req, res, true));

const lstat = (sftp, path) => new Promise<any>((resolve) => {
  sftp.lstat(path, (err, attrs) => resolve(err ? null : attrs));
});

/**
 * SFTP answers most refusals with a bare "Failure". Look once at what is there
 * to name the two common causes, and otherwise keep the error as it came.
 */
async function explainFailure(err, look: () => Promise<{ code: string; error: string } | null>) {
  if (err?.code !== ssh2.utils.sftp.STATUS_CODE.FAILURE) return err;
  const reason = await look().catch(() => null);
  return reason ? Object.assign(new Error(reason.error), { status: 409, code: reason.code }) : err;
}
const nameTaken = (path) => ({ code: 'SFTP_PATH_EXISTS', error: `${basename(path)} already exists in this folder` });

/** Create a remote directory. */
router.post('/mkdir', async (req, res) => {
  const { token, path: dirPath } = req.body;
  const sess = await resolveSession(req, token, (status, body) => res.status(status).json(body));
  if (!sess) return;
  if (!dirPath) return res.status(400).json({ error: 'path is required' });

  try {
    await runSftpOperation(sess, res, (sftp) => new Promise<void>((resolve, reject) => {
      sftp.mkdir(dirPath, async (err) => (err
        ? reject(await explainFailure(err, async () => (await lstat(sftp, dirPath) ? nameTaken(dirPath) : null)))
        : resolve()));
    }));

    await logAudit(req, 'sftp_mkdir', `${sess.node}/${sess.vmid}`, pathAuditMetadata(dirPath));
    res.json({ ok: true });
  } catch (err) {
    sendSftpError(req, res, err);
  }
});

/** Delete a remote file or directory. */
router.post('/delete', async (req, res) => {
  const { token, path: targetPath, isDirectory = false } = req.body;
  const sess = await resolveSession(req, token, (status, body) => res.status(status).json(body));
  if (!sess) return;
  if (!targetPath) return res.status(400).json({ error: 'path is required' });

  try {
    await runSftpOperation(sess, res, (sftp) => new Promise<void>((resolve, reject) => {
      const op = isDirectory ? sftp.rmdir.bind(sftp) : sftp.unlink.bind(sftp);
      op(targetPath, async (err) => (err
        ? reject(await explainFailure(err, async () => (isDirectory && (await readDirectory(sftp, targetPath)).entries.length
          ? { code: 'SFTP_DIRECTORY_NOT_EMPTY', error: `${basename(targetPath)} is not empty. Delete what is in it first.` } : null)))
        : resolve()));
    }));

    await logAudit(req, isDirectory ? 'sftp_rmdir' : 'sftp_delete', `${sess.node}/${sess.vmid}`, pathAuditMetadata(targetPath));
    res.json({ ok: true });
  } catch (err) {
    sendSftpError(req, res, err);
  }
});

/** Rename a remote file or directory within its current directory. */
router.post('/rename', async (req, res) => {
  const { token, path: sourcePath } = req.body || {};
  const sess = await resolveSession(req, token, (status, body) => res.status(status).json(body));
  if (!sess) return;
  let name;
  try {
    name = boundedString(req.body?.name, { field: 'name', min: 1, max: 255 });
    if (name !== basename(name) || ['.', '..'].includes(name)) throw new Error('name must not contain a path');
  } catch (err) { return res.status(400).json({ error: err.message }); }
  if (!sourcePath) return res.status(400).json({ error: 'path is required' });
  const targetPath = posix.join(posix.dirname(sourcePath), name);

  try {
    await runSftpOperation(sess, res, (sftp) => new Promise<void>((resolve, reject) => {
      sftp.rename(sourcePath, targetPath, async (err) => (err
        ? reject(await explainFailure(err, async () => (await lstat(sftp, targetPath) ? nameTaken(targetPath) : null)))
        : resolve()));
    }));
    await logAudit(req, 'sftp_rename', `${sess.node}/${sess.vmid}`, `${pathAuditMetadata(sourcePath)}; sameDirectory=true`);
    res.json({ ok: true });
  } catch (err) {
    sendSftpError(req, res, err);
  }
});

export default router;
