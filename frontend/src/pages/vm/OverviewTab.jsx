import LeaseBadge from '../../components/LeaseBadge.jsx';
import { displayNode } from '../../utils/nodeRef.js';
import { describeDays, sleepLabel } from '../../utils/schedule.js';
import { usedPercent } from '../../utils/guestAgentView.js';
import AttentionSection from './AttentionSection.jsx';
import GuestAgentSection from './GuestAgentSection.jsx';
import { Button, Fact, Panel, Section, TextLink } from '../../components/sections.jsx';
import { fmt, fmtUptime } from './format.js';
import VmOwners from '../../components/VmOwners.jsx';
import Stat from '../../components/Stat.jsx';
import { dateTime } from '../../utils/dates.js';

export default function OverviewTab({ vm, base, ip, vlans, disks, schedule, agent, agentError, onReloadAgent, onAgentSettings, onRebootForAgent, rebooting, busy, onRenewLease }) {
  const running = vm.status === 'running';
  const cores = vm.maxcpu || vm.cpus;
  const cpu = running && vm.cpu !== undefined ? vm.cpu * 100 : undefined;
  const memory = running && vm.mem != null && vm.maxmem ? vm.mem / vm.maxmem * 100 : undefined;
  // The guest knows how full its main disk is; Proxmox only knows its size.
  const root = agent?.guest?.filesystems.find((fs) => fs.mountpoint === '/' || /^C:/i.test(fs.mountpoint));
  const disk = root ? usedPercent(root) ?? undefined : undefined;
  // Not the few megabytes that hold the boot settings of the VM.
  const drives = disks.filter((item) => !/^(efidisk|tpmstate)/.test(item.name));
  const lease = vm.lease?.hasLease ? vm.lease : null;

  return (
    <div className="space-y-6">
      <AttentionSection vm={vm} agent={agent} base={base} busy={busy} onRenewLease={onRenewLease} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="CPU" value={cpu === undefined ? '—' : `${cpu.toFixed(1)}%`} hint={cores ? `of ${cores} vCPU` : ''} percent={cpu} />
        <Stat label="Memory" value={memory === undefined ? '—' : `${memory.toFixed(1)}%`} hint={vm.maxmem ? (running ? `${fmt(vm.mem)} of ${fmt(vm.maxmem)}` : `${fmt(vm.maxmem)} assigned`) : ''} percent={memory} />
        <Stat label="Disk" value={disk === undefined ? drives[0]?.size || '—' : `${disk.toFixed(0)}%`} hint={root ? `${fmt(root.usedBytes)} of ${fmt(root.totalBytes)} on ${root.mountpoint}` : drives.length > 1 ? `first of ${drives.length} disks` : 'assigned'} percent={disk} />
        <Stat label="Uptime" value={running ? fmtUptime(vm.uptime) : '—'} hint={running ? `since ${dateTime(Date.now() - (vm.uptime || 0) * 1000)}` : 'not running'} />
      </div>

      <Section title="Details">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Machine">
            <dl>
              <Fact label="Belongs to">{(vm.mine || vm.owners) && <VmOwners vm={vm} />}</Fact>
              <Fact label="Address" mono>{ip && <span className="select-all">{ip}</span>}</Fact>
              <Fact label="Network">{vlans.length > 0 && <TextLink to={`${base}/networking`}>{vlans.map((vlan) => (vlan.tag ? `VLAN ${vlan.tag}` : 'untagged')).join(', ')}</TextLink>}</Fact>
              <Fact label="Disks" mono>{disks.map((item) => `${item.name} ${item.size}`).join(', ')}</Fact>
              <Fact label="Host">{[vm.hostName, displayNode(vm.node)].filter(Boolean).join(' / ')}</Fact>
              <Fact label="ID">{`${vm.vmid} (${vm.type === 'lxc' ? 'container' : 'virtual machine'})`}</Fact>
            </dl>
          </Panel>
          <Panel title="Lease and schedule">
            <dl>
              <Fact label="Lease">{lease ? <LeaseBadge lease={lease} /> : 'None, it does not expire'}</Fact>
              <Fact label="Off hours"><TextLink to={`${base}/power`}>{schedule?.enabled ? `${sleepLabel(schedule)}, ${describeDays(schedule.days).toLowerCase()}` : 'Not set'}</TextLink></Fact>
            </dl>
            {lease && !lease.exempt && <Button onClick={onRenewLease} disabled={busy} className="mt-3">Renew lease</Button>}
          </Panel>
        </div>
      </Section>

      <GuestAgentSection agent={agent} error={agentError} onReload={onReloadAgent} onConfigure={onAgentSettings} onReboot={onRebootForAgent} rebooting={rebooting} />
    </div>
  );
}
