import { useState } from 'react';
import { AGENT_STATES } from '../../utils/guestAgentView.js';
import AskButton from '../../components/requests/AskButton.jsx';
import { Button, Row, Rows, Section } from '../../components/sections.jsx';
import Status, { Tag } from '../../components/Status.jsx';
import { routeNode } from '../../utils/nodeRef.js';
import { canGrow } from '../../utils/diskLabel.js';
import { fmt } from './format.js';
import GrowDiskModal from './GrowDiskModal.jsx';

export default function SettingsTab({ vm, disks, agent, canEditHardware, onHardware, onDiskGrown, onAgent, canResetLogin, onResetLogin, onDelete }) {
  const [growing, setGrowing] = useState(null); // the disk
  return (
    <div className="space-y-6">
      {vm.canDelete === false && (
        <Rows>
          <Row title="This VM is not assigned to you" about="You can look at it, but its owner decides about it.">
            <AskButton kind="access" wanted={{ what: 'vm' }} vm={{ node: routeNode(vm), vmid: vm.vmid, name: vm.name || `VM ${vm.vmid}` }}>Ask for access</AskButton>
          </Row>
        </Rows>
      )}
      <Section
        title="Hardware"
        about={canEditHardware ? undefined : 'Changing the processor or memory needs a permission that your account does not have.'}
        actions={canEditHardware ? <Button onClick={onHardware}>Change hardware</Button> : <AskButton kind="right" wanted={{ right: 'can_edit_vm_hardware' }}>Ask for it</AskButton>}
      >
        <Rows>
          <Row title="Processor and memory"><span className="font-mono text-[13px] text-gray-100">{vm.maxcpu || vm.cpus || '—'} vCPU, {vm.maxmem ? fmt(vm.maxmem) : '—'}</span></Row>
          {disks.map((disk) => (
            <Row key={disk.name} title={<>Disk <span className="font-mono">{disk.name}</span>{disk.boot && <Tag className="ml-2">boot</Tag>}</>} about={<span className="break-all font-mono">{disk.storage}</span>}>
              <span className="font-mono text-[13px] text-gray-100">{disk.size}</span>
              {vm.canGrowDisk && canGrow(disk) && <Button onClick={() => setGrowing(disk)} aria-label={`Grow disk ${disk.name}`}>Grow</Button>}
            </Row>
          ))}
        </Rows>
      </Section>
      {growing && <GrowDiskModal vm={vm} disk={growing} onClose={() => setGrowing(null)} onSaved={onDiskGrown} />}

      {(agent?.settings || canResetLogin) && (
        <Section title="Inside the VM">
          <Rows>
            {agent?.settings && (
              <Row title="Guest agent" about="Lets the host read disk space and addresses, and take consistent backups.">
                <Status tone={AGENT_STATES[agent.state]?.tone}>{AGENT_STATES[agent.state]?.label}</Status>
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
