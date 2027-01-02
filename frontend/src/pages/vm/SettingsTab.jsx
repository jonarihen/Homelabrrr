import { useState } from 'react';
import { AGENT_STATES } from '../../utils/guestAgentView.js';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import { canGrow } from '../../utils/diskLabel.js';
import { fmt } from './format.js';
import GrowDiskModal from './GrowDiskModal.jsx';

export default function SettingsTab({ vm, disks, agent, canEditHardware, onHardware, onDiskGrown, onAgent, canResetLogin, onResetLogin, onDelete }) {
  const [growing, setGrowing] = useState(null); // the disk
  return (
    <div className="space-y-8">
      <Section
        title="Hardware"
        about={canEditHardware ? undefined : 'Changing processor and memory needs the "edit VM hardware" permission. Ask an administrator.'}
        actions={<Button onClick={onHardware} disabled={!canEditHardware}>Change hardware</Button>}
      >
        <Rows>
          <Row title="Processor and memory"><span className="font-mono text-xs text-gray-200">{vm.maxcpu || vm.cpus || '—'} vCPU, {vm.maxmem ? fmt(vm.maxmem) : '—'}</span></Row>
          {disks.map((disk) => (
            <Row key={disk.name} title={<>Disk <span className="font-mono">{disk.name}</span>{disk.boot && <span className="ml-2 font-mono text-[10px] uppercase tracking-wide text-gray-400">boot</span>}</>} about={<span className="break-all font-mono">{disk.storage}</span>}>
              <span className="font-mono text-xs text-gray-200">{disk.size}</span>
              {vm.canGrowDisk && canGrow(disk) && <Button onClick={() => setGrowing(disk)} aria-label={`Grow disk ${disk.name}`}>Grow</Button>}
            </Row>
          ))}
        </Rows>
      </Section>
      {growing && <GrowDiskModal vm={vm} disk={growing} onClose={() => setGrowing(null)} onSaved={onDiskGrown} />}

      {(agent?.settings || canResetLogin) && (
        <Section title="Guest">
          <Rows>
            {agent?.settings && (
              <Row title="Guest agent" about="Lets the host read disk space and addresses, and take consistent backups.">
                <span className="font-mono text-xs text-gray-300">{AGENT_STATES[agent.state]?.label}</span>
                {agent.canConfigure && <Button onClick={onAgent}>Settings</Button>}
              </Row>
            )}
            {canResetLogin && (
              <Row title="Password and SSH key" about="Set new ones through cloud-init, for example when you are locked out. Applied on the next boot.">
                <Button onClick={onResetLogin}>Reset</Button>
              </Row>
            )}
          </Rows>
        </Section>
      )}

      {onDelete && (
        <Section title="Delete">
          <Rows>
            <Row title="Delete this VM" about="Removes the VM and its disks for good.">
              <Button kind="danger" onClick={onDelete}>Delete VM</Button>
            </Row>
          </Rows>
        </Section>
      )}
    </div>
  );
}
