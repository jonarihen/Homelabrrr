import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Page from '../../components/Page.jsx';
import Status, { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import VmOwners from '../../components/VmOwners.jsx';
import { Button, TextLink } from '../../components/sections.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useLinkedRow from '../../hooks/useLinkedRow.js';
import NetworkFirewallsModal from './vlans/NetworkFirewallsModal.jsx';
import NetworkFormModal from './vlans/NetworkFormModal.jsx';

// One range per firewall that has the network; they differ when firewalls use different schemes.
const subnetsOf = (v) => (!v.subnet ? '' : v.firewallSync.length > 0
  ? [...new Set(v.firewallSync.map((s) => s.subnet || v.subnet.network))].join(', ')
  : v.subnet.network);

export default function VLANsPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const linked = useLinkedRow('network');
  const [vlans, setVlans] = useState([]);
  const [firewalls, setFirewalls] = useState([]);
  const [usage, setUsage] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // { vlan }, without one for a new network
  const [onFirewalls, setOnFirewalls] = useState(null); // the network whose firewalls are open
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/vlans');
      setVlans(data);
      setError('');
      // Asks Proxmox, so the table does not wait for it.
      api.get('/admin/vlans/usage').then((r) => setUsage(r.data || {})).catch(() => {});
      try {
        setFirewalls((await api.get('/admin/firewalls')).data);
      } catch {
        // Only those who manage firewalls may list them. The ranges come with the networks.
        setFirewalls(data[0]?.firewallRanges || []);
      }
    } catch (e) {
      setError(e.response?.data?.error || 'The networks could not be loaded. Reload the page to try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const remove = async (vlan) => {
    const on = vlan.firewallSync.map((s) => s.firewallName).join(' and ');
    if (!await confirm({
      title: `Delete the network ${vlan.name}?`,
      message: `${on ? `Its interface, rules and port forwards are deleted on ${on}, and VMs in it lose their connection. ` : ''}Members can no longer use it. This cannot be undone.`,
      confirmLabel: 'Delete network', danger: true,
    })) return;
    setDeleting(vlan.id);
    try {
      await api.delete(`/admin/vlans/${vlan.id}`);
      toast.success(`The network ${vlan.name} is deleted.`);
      await load();
    } catch (e) {
      const left = (e.response?.data?.firewallCleanup || []).filter((f) => f.status !== 'ok');
      toast.error([
        e.response?.data?.error || `${vlan.name} could not be deleted. Try again.`,
        ...left.map((f) => `${f.firewall}: ${f.error || f.errors?.join(', ') || 'not finished'}`),
      ].join('\n'));
    } finally { setDeleting(null); }
  };

  const columns = [
    {
      key: 'name', title: 'Name', sort: (v) => v.name,
      render: (v) => <>{v.name}{v.description && <span className="mt-0.5 block text-xs font-normal text-gray-400">{v.description}</span>}</>,
    },
    { key: 'tag', title: 'Tag', mono: true, sort: (v) => Number(v.tag) },
    { key: 'subnet', title: 'Addresses', mono: true, className: 'md:whitespace-nowrap', render: subnetsOf },
    { key: 'use', title: 'Used by', className: 'md:inline-block md:min-w-36', render: (v) => <UsedBy use={usage[v.id]} /> },
    {
      key: 'firewall', title: 'Firewall',
      render: (v) => (v.firewallSync.length > 0 ? <Status tone="ok">On {v.firewallSync.map((s) => s.firewallName).join(', ')}</Status>
        : v.mode === 'tagged_only' ? <Tag title="The portal does not touch the firewall for this network">not by the portal</Tag>
          : <Status>Not on a firewall</Status>),
    },
  ];
  const canSync = (v) => v.mode !== 'tagged_only' && (v.firewallSync.length > 0 || firewalls.length > 0);

  return (
    <Page
      title="Networks"
      about="Separate parts of the lab. The hosts and the firewall know each by a number, its VLAN tag."
      actions={<Button kind="primary" onClick={() => setForm({})} disabled={loading}>New network</Button>}
    >
      <ErrorCallout error={error} />
      {loading ? <Loading label="Loading the networks…" /> : (
        <Table
          label="Networks" columns={columns} rows={vlans} rowProps={(v) => linked(v.id)}
          actions={(v) => <>
            {canSync(v) && <Button size="small" onClick={() => setOnFirewalls(v)}>{v.firewallSync.length > 0 ? 'Firewalls' : 'Put on firewall'}</Button>}
            <Button size="small" onClick={() => setForm({ vlan: v })}>Edit</Button>
            <Button size="small" kind="danger" onClick={() => remove(v)} busy={deleting === v.id}>Delete</Button>
          </>}
          empty={!error && (
            <Empty title="No networks yet">
              {user?.isAdmin ? 'Create one, then give it to the members who may use it.' : 'Create one, or ask an administrator to give you one.'}
            </Empty>
          )}
        />
      )}

      {form && <NetworkFormModal user={user} vlan={form.vlan} vlans={vlans} firewalls={firewalls} onClose={() => setForm(null)} onSaved={load} />}
      {onFirewalls && <NetworkFirewallsModal vlan={onFirewalls} firewalls={firewalls} onClose={() => setOnFirewalls(null)} onSaved={load} />}
    </Page>
  );
}

const SHOWN_VMS = 4;
// The members who may use a network and the VMs on it, each a link.
function UsedBy({ use }) {
  const { members = [], vms = [] } = use || {};
  if (!members.length && !vms.length) return use ? 'Nobody yet' : null;
  return (
    <span className="block space-y-1">
      {members.length > 0 && <span className="block"><VmOwners vm={{ owners: members }} /></span>}
      {vms.length > 0 && (
        <span className="block">{vms.length === 1 ? 'VM ' : 'VMs '}{vms.slice(0, SHOWN_VMS).map((vm, i) => (
          <span key={`${vm.node}/${vm.vmid}`}>{i > 0 && ', '}<TextLink to={`/vm/${vm.node}/${vm.vmid}`}>{vm.name}</TextLink></span>
        ))}{vms.length > SHOWN_VMS && ` and ${vms.length - SHOWN_VMS} more`}</span>
      )}
    </span>
  );
}
