import { Router } from 'express';
import { getLXCConfig, getVMAgentData, getVMPending, getVMStatus, updateVMConfig } from '../../proxmox.ts';
import { noteDisks } from '../../healthMonitor.ts';
import { httpError, sendError } from '../../utils/httpError.ts';
import { logAudit } from '../../utils/audit.ts';
import {
  agentFromPending, buildAgentConfig, normalizeAgentVersion, normalizeFilesystems, normalizeHostName,
  normalizeInterfaces, normalizeOsInfo, normalizeTimezone, normalizeUsers, parseAgentSettings,
} from '../../utils/guestAgent.ts';
import { allowOp } from './shared.ts';

const router = Router();

// The VM's staged and running agent settings, or null for a container.
async function readAgentConfig(node, vmid) {
  try {
    return agentFromPending(await getVMPending(node, vmid));
  } catch (err) {
    // Only an answer from the LXC side proves it is a container; otherwise the
    // host's own error is the one worth reporting.
    try { await getLXCConfig(node, vmid); }
    catch { throw err; }
    return null;
  }
}

// One command at a time: the agent has a single channel, and parallel commands
// time out waiting for each other. A command this agent lacks is just blank.
async function readGuest(node, vmid) {
  const ask = async (command) => {
    try { return await getVMAgentData(node, vmid, command); }
    catch { return null; }
  };
  return {
    hostname: normalizeHostName(await ask('get-host-name')),
    os: normalizeOsInfo(await ask('get-osinfo')),
    timezone: normalizeTimezone(await ask('get-timezone')),
    users: normalizeUsers(await ask('get-users')),
    filesystems: normalizeFilesystems(await ask('get-fsinfo')),
    interfaces: normalizeInterfaces(await ask('network-get-interfaces')),
  };
}

// ─── Guest agent status + data ───────────────────────────────────────────────
// `state` says why there is (or is not) guest data:
//   unsupported       container, no agent
//   disabled          off in the VM's options
//   restart_required  switched on, but the running VM started without it
//   stopped           on, VM not running
//   forbidden         the portal's Proxmox token may not query agents
//   starting          on, nothing answers yet, and the VM has not run for long
//   not_responding    on, but nothing answers inside the guest
//   running           answering; `guest` is filled in
const STARTING_SECONDS = 10 * 60;

router.get('/:node/:vmid/guest-agent', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.agent.read'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  try {
    const agent = await readAgentConfig(node, vmid);
    if (!agent) return res.json({ state: 'unsupported', canConfigure: false });

    const canConfigure = await allowOp(req, node, vmid, 'vm.agent.write');
    const { status, uptime } = (await getVMStatus(node, vmid)) ?? {};
    const running = status === 'running';
    const reply = (state, extra = {}) => res.json({
      state, canConfigure, settings: agent.configured, restartRequired: running && agent.staged, ...extra,
    });

    if (!agent.configured.enabled && !(running && agent.active.enabled)) return reply('disabled');
    if (!running) return reply('stopped');
    if (!agent.active.enabled) return reply('restart_required');

    let info;
    try {
      info = await getVMAgentData(node, vmid, 'info');
    } catch (err) {
      if (err?.upstreamStatus === 403) return reply('forbidden');
      return reply(uptime < STARTING_SECONDS ? 'starting' : 'not_responding');
    }
    const guest = { agentVersion: normalizeAgentVersion(info), ...(await readGuest(node, vmid)) };
    if (guest.filesystems.length) noteDisks(node, Number(vmid), guest.filesystems);
    return reply('running', { guest });
  } catch (err) {
    sendError(res, err);
  }
});

router.put('/:node/:vmid/guest-agent', async (req, res) => {
  const { node, vmid } = req.params;
  if (!(await allowOp(req, node, vmid, 'vm.agent.write'))) {
    return res.status(403).json({ error: 'Access denied' });
  }
  const parsed = parseAgentSettings(req.body);
  if ('error' in parsed) return res.status(400).json({ error: parsed.error });
  const { settings } = parsed;

  try {
    const agent = await readAgentConfig(node, vmid);
    if (!agent) throw httpError(400, 'Containers do not use the QEMU guest agent');
    await updateVMConfig(node, vmid, { agent: buildAgentConfig(agent.configuredLine, settings) });
    await logAudit(req, 'vm_guest_agent_change', `${node}/${vmid}`,
      `enabled=${settings.enabled}, freeze-fs=${settings.freezeFs}, fstrim=${settings.fstrim}, type=${settings.type}`);
    // Proxmox applies what it can to a running VM and stages the rest.
    const after = agentFromPending(await getVMPending(node, vmid));
    const running = (await getVMStatus(node, vmid))?.status === 'running';
    res.json({ ok: true, settings: after.configured, restartRequired: running && after.staged });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
