import { useState } from 'react';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import { AGENT_STATES, INSTALL_STEPS, isInternalNic, timezoneText, usedPercent } from '../../utils/guestAgentView.js';
import { fmt } from './format.js';

const smallButton = 'border border-gray-700 px-3 py-1.5 text-xs text-gray-200 transition-colors hover:border-orange-600 hover:text-white disabled:opacity-40 disabled:hover:border-gray-700';

// How to install the agent inside the guest, per system.
export function AgentInstallHelp() {
  const [system, setSystem] = useState(INSTALL_STEPS[0].key);
  const [copied, setCopied] = useState(false);
  const step = INSTALL_STEPS.find((item) => item.key === system);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(step.command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked: the command is still selectable */ }
  };
  return (
    <div>
      <p className="text-xs text-gray-300">Install it inside the guest:</p>
      <div role="group" aria-label="Guest system" className="mt-2 flex flex-wrap gap-1">
        {INSTALL_STEPS.map((item) => (
          <button key={item.key} type="button" aria-pressed={item.key === system} onClick={() => { setSystem(item.key); setCopied(false); }}
            className={`px-2.5 py-1 text-[11px] transition-colors ${item.key === system ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'}`}>
            {item.label}
          </button>
        ))}
      </div>
      {step.command ? (
        <div className="mt-2 flex items-start gap-2 border border-gray-800 bg-gray-950 p-2.5">
          <code className="min-w-0 flex-1 select-all break-words font-mono text-xs text-gray-200">{step.command}</code>
          <button type="button" onClick={copy} className="shrink-0 font-mono text-[11px] text-gray-400 hover:text-orange-400">{copied ? 'copied' : 'copy'}</button>
          <span role="status" className="sr-only">{copied ? 'Command copied' : ''}</span>
        </div>
      ) : <p className="mt-2 border border-gray-800 bg-gray-950 p-2.5 text-xs text-gray-300">{step.text}</p>}
    </div>
  );
}

function Fact({ label, children }) {
  if (!children) return null;
  return (
    <div className="flex justify-between gap-4 border-t border-gray-800 py-1.5 first:border-t-0">
      <dt className="shrink-0 text-gray-400">{label}</dt>
      <dd className="min-w-0 break-words text-right text-gray-100">{children}</dd>
    </div>
  );
}

function Panel({ title, children }) {
  return (
    <div className="border border-gray-800 bg-gray-900 p-4">
      <h3 className="mb-2 text-sm font-medium text-gray-100">{title}</h3>
      {children}
    </div>
  );
}

function Filesystem({ fs }) {
  const pct = usedPercent(fs);
  const bar = pct >= 90 ? 'bg-red-500' : pct >= 75 ? 'bg-yellow-500' : 'bg-orange-600';
  return (
    <li className="text-xs">
      <div className="flex justify-between gap-3">
        <span className="min-w-0 break-all font-mono text-gray-100" title={[fs.device, fs.type].filter(Boolean).join(', ')}>{fs.mountpoint}</span>
        <span className="shrink-0 font-mono tabular-nums text-gray-300">
          {pct === null ? 'size not reported' : `${fmt(fs.usedBytes)} of ${fmt(fs.totalBytes)} (${pct.toFixed(0)}%)`}
        </span>
      </div>
      {pct !== null && <div aria-hidden="true" className="mt-1 h-1.5 bg-gray-700/50"><div className={`h-full ${bar}`} style={{ width: `${pct}%` }} /></div>}
    </li>
  );
}

function GuestData({ guest }) {
  const [allNics, setAllNics] = useState(false);
  // Container bridges can outnumber the real interfaces; they start folded.
  const outer = guest.interfaces.filter((nic) => !isInternalNic(nic.name));
  const internal = guest.interfaces.length - outer.length;
  const nics = allNics || !outer.length ? guest.interfaces : outer;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Panel title="System">
        <dl className="text-xs">
          <Fact label="OS">{guest.os?.name}</Fact>
          <Fact label="Kernel">{[guest.os?.kernel, guest.os?.arch].filter(Boolean).join(' ')}</Fact>
          <Fact label="Host name">{guest.hostname}</Fact>
          <Fact label="Time zone">{timezoneText(guest.timezone)}</Fact>
          <Fact label="Logged in">{guest.users.length ? guest.users.join(', ') : 'Nobody'}</Fact>
          <Fact label="Agent version">{guest.agentVersion}</Fact>
        </dl>
      </Panel>
      <Panel title="Disk space">
        {guest.filesystems.length ? <ul className="space-y-3">{guest.filesystems.map((fs) => <Filesystem key={`${fs.device}:${fs.mountpoint}`} fs={fs} />)}</ul>
          : <p className="text-xs text-gray-400">The agent reported no filesystems.</p>}
      </Panel>
      <Panel title="Network">
        {nics.length ? (
          <ul className="space-y-2.5">
            {nics.map((nic) => (
              <li key={nic.name} className="text-xs">
                <p className="flex justify-between gap-3 font-mono"><span className="text-gray-100">{nic.name}</span><span className="text-gray-500">{nic.mac}</span></p>
                {nic.addresses.map(({ ip, prefix }) => <p key={ip} className="select-all break-all font-mono text-gray-300">{ip}{prefix === null ? '' : `/${prefix}`}</p>)}
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-gray-400">The agent reported no addresses.</p>}
        {outer.length > 0 && internal > 0 && (
          <button type="button" aria-expanded={allNics} onClick={() => setAllNics((v) => !v)} className="mt-3 text-xs text-orange-400 hover:text-orange-300">
            {allNics ? 'Hide container and VPN interfaces' : `Show ${internal} container and VPN interface${internal === 1 ? '' : 's'}`}
          </button>
        )}
      </Panel>
    </div>
  );
}

export default function GuestAgentSection({ agent, error, onReload, onConfigure, onReboot, rebooting }) {
  const state = agent && AGENT_STATES[agent.state];
  if (!state && !error) return null;
  const canConfigure = !!agent?.canConfigure;
  const rebootButton = canConfigure && (
    <button type="button" onClick={onReboot} disabled={rebooting} className={smallButton}>{rebooting ? 'Rebooting…' : 'Reboot now'}</button>
  );

  return (
    <div id="vm-guest" tabIndex={-1} className="space-y-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="aaris-display text-sm text-gray-100">Guest agent</h2>
          {state && <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-gray-300"><span className={`aaris-led aaris-led--${state.led}`} />{state.label}</span>}
        </div>
        <div className="flex gap-2">
          {(error || !['disabled', 'stopped'].includes(agent.state)) && <button type="button" onClick={onReload} className={smallButton}>Refresh</button>}
          {canConfigure && <button type="button" onClick={onConfigure} className={smallButton}>{agent.state === 'disabled' ? 'Turn on' : 'Settings'}</button>}
        </div>
      </div>

      {error && <ErrorCallout error={error} fallback="Could not read the guest agent's status." />}

      {agent?.state === 'running' && <>
        {agent.restartRequired && (
          <div className="flex flex-wrap items-center justify-between gap-3 border border-yellow-700/40 bg-yellow-900/15 p-3 text-xs text-yellow-300">
            <span>{agent.settings.enabled ? 'Your changed settings apply after a reboot from the portal.' : 'The agent turns off after the next reboot from the portal.'}</span>
            {rebootButton}
          </div>
        )}
        {agent.guest && <GuestData guest={agent.guest} />}
      </>}

      {state && agent.state !== 'running' && (
        <div className="space-y-3 border border-gray-800 bg-gray-900 p-4 text-sm text-gray-300">
          {agent.state === 'disabled' && <p>Turn on the QEMU guest agent to see this VM's operating system, disk space and IP addresses here. It also makes backups and snapshots of a running VM consistent.</p>}
          {agent.state === 'stopped' && <p>The agent is on. Start the VM to see its operating system, disk space and addresses.</p>}
          {agent.state === 'restart_required' && <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>The agent is on, but this VM started without it. Reboot it from the portal to connect; a reboot from inside the guest is not enough.</p>
              {rebootButton}
            </div>
            <AgentInstallHelp />
          </>}
          {agent.state === 'not_responding' && <>
            <p>The agent is on, but nothing answers inside the guest. It is probably not installed, not started, or the VM is still booting.</p>
            <p className="text-yellow-300">Until it runs, Shutdown and Reboot can time out, because Proxmox sends them through the agent. Install it, or turn it off under Settings.</p>
            <AgentInstallHelp />
          </>}
          {agent.state === 'forbidden' && <p>The portal's Proxmox API token may not read guest agent data. An administrator can grant it <code className="font-mono text-gray-100">VM.GuestAgent.Audit</code> (<code className="font-mono text-gray-100">VM.Monitor</code> on Proxmox VE 8) under Datacenter → Permissions.</p>}
        </div>
      )}
    </div>
  );
}
