import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import rateLimit from 'express-rate-limit';
import { getVNCTicket, getLXCVNCTicket } from '../../proxmox.ts';
import { sendError } from '../../utils/httpError.ts';
import { allowOp } from './shared.ts';

const router = Router();

// Short-lived VNC session store (token → {node, vmid, ticket, port, expires})
export const vncSessions = new Map();

// Each ticket starts a vncproxy task on the node, so requests are limited per
// account and only a few unused tickets are kept per account.
const MAX_PENDING_PER_USER = 10;
const ticketLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => `vnc:${req.session?.userId ?? 'anonymous'}`,
  message: { error: 'Too many console requests — try again in a minute' },
});

// ─── VNC ticket ───────────────────────────────────────────────────────────────

router.post('/:node/:vmid/vnc-ticket', ticketLimiter, async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.vnc'))) {
    return res.status(403).json({ error: 'Access denied' });
  }

  try {
    let vncData;
    let vmtype = 'qemu';
    try {
      vncData = await getVNCTicket(node, vmid);
    } catch {
      vncData = await getLXCVNCTicket(node, vmid);
      vmtype = 'lxc';
    }
    const token = uuidv4();

    // Purge expired sessions, then this account's oldest unused ones
    for (const [k, v] of vncSessions) {
      if (v.expires < Date.now()) vncSessions.delete(k);
    }
    const mine = [...vncSessions].filter(([, v]) => v.userId === req.session.userId);
    for (const [k] of mine.slice(0, Math.max(0, mine.length - MAX_PENDING_PER_USER + 1))) vncSessions.delete(k);

    const now = Date.now();
    console.log(`[VNC-ticket] node=${node} vmid=${vmid} type=${vmtype} port=${vncData.port} issued`);

    vncSessions.set(token, {
      userId: req.session.userId,
      sessionId: req.sessionID,
      node, vmid, vmtype,
      ticket: vncData.ticket,
      port:   vncData.port,
      createdAt: now,
      expires: now + 120_000, // 2 min to establish connection
    });

    // Return ticket so noVNC can use it as VNC password
    res.json({ token, ticket: vncData.ticket });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
