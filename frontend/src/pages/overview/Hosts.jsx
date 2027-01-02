import { Section } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';

// For administrators: the Proxmox hosts behind the portal, and what runs on them.
export default function Hosts({ status }) {
  if (!status?.hosts?.length) return null;
  return (
    <Section title="Hosts" about={`${status.runningVms} of ${status.totalVms} VMs running`}>
      <Table
        label="Hosts"
        rows={status.hosts}
        columns={[
          { key: 'name', title: 'Name' },
          { key: 'online', title: 'State', render: (host) => (host.online ? <Status tone="ok">Online</Status> : <Status tone="danger">Offline</Status>) },
          { key: 'version', title: 'Proxmox', mono: true, render: (host) => host.online && host.version },
          { key: 'vms', title: 'Running', align: 'right', mono: true, render: (host) => host.online && `${host.runningVms} of ${host.vmCount}` },
        ]}
      />
    </Section>
  );
}
