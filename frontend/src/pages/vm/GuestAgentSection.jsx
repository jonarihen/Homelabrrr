import { useState } from 'react';
import Callout from '../../components/Callout.jsx';
import CopyLine from '../../components/CopyLine.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Select } from '../../components/Field.jsx';
import Meter from '../../components/Meter.jsx';
import { Button, Fact, Panel, Section, TextButton } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import { AGENT_STATES, INSTALL_STEPS, isInternalNic, timezoneText, usedPercent } from '../../utils/guestAgentView.js';
import { fmt } from './format.js';

// How to install the agent in the VM, per system.
export function AgentInstallHelp() {
  const [system, setSystem] = useState(INSTALL_STEPS[0].key);
  const step = INSTALL_STEPS.find((item) => item.key === system);
  return (
    <div className="space-y-2">
      <Field label="Install it in the VM. Its system:" className="max-w-xs">
        <Select value={system} onChange={(e) => setSystem(e.target.value)}>
          {INSTALL_STEPS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
        </Select>
      </Field>
      {step.command ? <CopyLine text={step.command} /> : <p className="text-[13px] text-gray-400">{step.text}</p>}
    </div>
  );
}

function Filesystem({ fs }) {
  const pct = usedPercent(fs);
  const name = <span className="break-all font-mono text-gray-100" title={[fs.device, fs.type].filter(Boolean).join(', ')}>{fs.mountpoint}</span>;
  if (pct === null) return <p className="flex justify-between gap-3 text-xs">{name}<span className="shrink-0 text-gray-400">size not reported</span></p>;
  return <Meter label={name} percent={pct} text={`${fmt(fs.usedBytes)} of ${fmt(fs.totalBytes)} (${pct.toFixed(0)}%)`} />;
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
        <dl>
          <Fact label="Operating system">{guest.os?.name}</Fact>
          <Fact label="Kernel">{[guest.os?.kernel, guest.os?.arch].filter(Boolean).join(' ')}</Fact>
          <Fact label="Host name">{guest.hostname}</Fact>
          <Fact label="Time zone">{timezoneText(guest.timezone)}</Fact>
          <Fact label="Logged in">{guest.users.length ? guest.users.join(', ') : 'Nobody'}</Fact>
          <Fact label="Agent version">{guest.agentVersion}</Fact>
        </dl>
      </Panel>
      <Panel title="Disk space">
        {guest.filesystems.length ? <div className="space-y-3">{guest.filesystems.map((fs) => <Filesystem key={`${fs.device}:${fs.mountpoint}`} fs={fs} />)}</div>
          : <p className="text-[13px] text-gray-400">The agent reported no file systems.</p>}
      </Panel>
      <Panel title="Network">
        {nics.length ? (
          <ul className="space-y-2.5">
            {nics.map((nic) => (
              <li key={nic.name} className="text-xs">
                <p className="flex justify-between gap-3 font-mono"><span className="text-gray-100">{nic.name}</span><span className="text-gray-400">{nic.mac}</span></p>
                {nic.addresses.map(({ ip, prefix }) => <p key={ip} className="select-all break-all font-mono text-gray-100">{ip}{prefix === null ? '' : `/${prefix}`}</p>)}
              </li>
            ))}
          </ul>
        ) : <p className="text-[13px] text-gray-400">The agent reported no addresses.</p>}
        {outer.length > 0 && internal > 0 && (
          <TextButton aria-expanded={allNics} onClick={() => setAllNics((v) => !v)} className="mt-3 text-left text-xs">
            {allNics ? 'Hide container and VPN interfaces' : `Show ${internal} container and VPN interface${internal === 1 ? '' : 's'}`}
          </TextButton>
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
    <Button size="small" onClick={onReboot} busy={rebooting}>{rebooting ? 'Rebooting…' : 'Reboot now'}</Button>
  );

  return (
    <Section
      id="vm-guest"
      title={<span className="flex flex-wrap items-center gap-x-3">Guest agent{state && <Status tone={state.tone}>{state.label}</Status>}</span>}
      actions={<>
        {(error || !['disabled', 'stopped'].includes(agent.state)) && <Button onClick={onReload}>Refresh</Button>}
        {canConfigure && <Button onClick={onConfigure}>{agent.state === 'disabled' ? 'Turn on' : 'Settings'}</Button>}
      </>}
    >
      {error && <ErrorCallout error={error} fallback="Could not read the guest agent's status." />}

      {agent?.state === 'running' && <>
        {agent.restartRequired && (
          <Callout tone="warning" actions={rebootButton}>
            {agent.settings.enabled ? 'Your changed settings apply after a reboot from the portal.' : 'The agent turns off after the next reboot from the portal.'}
          </Callout>
        )}
        {agent.guest && <GuestData guest={agent.guest} />}
      </>}

      {state && agent.state !== 'running' && (
        <Panel className="space-y-3 text-sm text-gray-400">
          {agent.state === 'disabled' && <p>Turn on the guest agent to see this VM's operating system, disk space and addresses here. It also makes backups and snapshots of a running VM consistent.</p>}
          {agent.state === 'stopped' && <p>The agent is on. Start the VM to see its operating system, disk space and addresses.</p>}
          {agent.state === 'restart_required' && <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>The agent is on, but this VM started without it. Reboot it from the portal to connect; a reboot from inside it is not enough.</p>
              {rebootButton}
            </div>
            <AgentInstallHelp />
          </>}
          {agent.state === 'starting' && <p>The VM started a few minutes ago, and its agent has not answered yet. Its operating system, disk space and addresses appear here once it does. If nothing has answered after ten minutes, this shows how to install it.</p>}
          {agent.state === 'not_responding' && <>
            <p>The agent is on, but nothing answers in the VM. It is probably not installed, not started, or the VM is still booting.</p>
            <p className="text-yellow-400">Until it runs, Shutdown and Reboot can time out, because Proxmox sends them through the agent. Install it, or turn it off under Settings.</p>
            <AgentInstallHelp />
          </>}
          {agent.state === 'forbidden' && <p>The portal's Proxmox API token may not read guest agent data. An administrator can grant it <code className="font-mono text-gray-100">VM.GuestAgent.Audit</code> (<code className="font-mono text-gray-100">VM.Monitor</code> on Proxmox VE 8) under Datacenter → Permissions.</p>}
        </Panel>
      )}
    </Section>
  );
}
