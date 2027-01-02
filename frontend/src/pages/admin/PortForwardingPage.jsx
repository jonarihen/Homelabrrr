import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api.js';
import FirewallSelect from '../../components/admin/FirewallSelect.jsx';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Page from '../../components/Page.jsx';
import PrereqCallout from '../../components/PrereqCallout.jsx';
import { Tag } from '../../components/Status.jsx';
import Table from '../../components/Table.jsx';
import VmOwners from '../../components/VmOwners.jsx';
import { Button, Row, Rows, TextLink } from '../../components/sections.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import useLinkedRow from '../../hooks/useLinkedRow.js';
import { routeNode } from '../../utils/nodeRef.js';
import PortForwardModal from './portForwards/PortForwardModal.jsx';
import PublicAddressModal from './portForwards/PublicAddressModal.jsx';

const protocolOf = (v) => (v.protocol || 'tcp').toLowerCase();

export default function PortForwardingPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const canManageAll = !!(user?.isAdmin || user?.permissions?.canManageFirewalls);

  const [firewalls, setFirewalls] = useState([]);
  const [selectedFw, setSelectedFw] = useState(null);
  const [vips, setVips] = useState([]);
  const [interfaces, setInterfaces] = useState([]);
  const [vmTargets, setVmTargets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingAddress, setEditingAddress] = useState(false);
  const [deleting, setDeleting] = useState(null);

  // The VM somebody came from: "<node>/<vmid>". Two clusters can use the same number.
  const [searchParams, setSearchParams] = useSearchParams();
  const wantedVm = searchParams.get('vm');

  const linked = useLinkedRow('forward');
  // A link to one forward names its firewall as well.
  const askedFw = Number(searchParams.get('firewall'));
  useEffect(() => {
    if (firewalls.some((fw) => fw.id === askedFw)) setSelectedFw(askedFw);
  }, [askedFw, firewalls]);

  useEffect(() => {
    api.get('/admin/firewalls')
      .then((r) => {
        setFirewalls(r.data);
        if (r.data.length > 0) setSelectedFw(r.data[0].id); // which loads its forwards
        else setLoading(false);
      })
      .catch(() => { setError('The firewalls could not be loaded. Reload the page to try again.'); setLoading(false); });
  }, []);

  const loadData = useCallback(async () => {
    if (!selectedFw) return;
    setLoading(true);
    setError('');
    try {
      const [vipsRes, ifacesRes, targetsRes] = await Promise.all([
        api.get(`/admin/firewalls/${selectedFw}/vips`),
        canManageAll ? api.get(`/admin/firewalls/${selectedFw}/root-interfaces`) : Promise.resolve({ data: [] }),
        api.get(`/admin/firewalls/${selectedFw}/vm-targets`),
      ]);
      setVips(vipsRes.data);
      setInterfaces(ifacesRes.data);
      setVmTargets(targetsRes.data.targets || []);
    } catch (err) {
      setError(err.response?.data?.error || 'The port forwards could not be loaded. Reload the page to try again.');
    } finally {
      setLoading(false);
    }
  }, [selectedFw, canManageAll]);

  useEffect(() => { loadData(); }, [loadData]);

  // Coming from a VM: open the form with it. On another firewall it may be ready when it is not on this one.
  const [triedFirewalls, setTriedFirewalls] = useState([]);
  const wanted = useMemo(() => {
    const [node, vmid] = (wantedVm || '').split('/');
    const same = vmTargets.filter((v) => vmid && String(v.vmid) === vmid);
    // An old link names the node without its host, which is clear only for one VM.
    const bare = same.filter((v) => v.node === node);
    return same.find((v) => routeNode(v) === node) ?? (bare.length === 1 ? bare[0] : null);
  }, [wantedVm, vmTargets]);
  useEffect(() => {
    if (!wanted || loading) return;
    const tried = [...triedFirewalls, selectedFw];
    const next = firewalls.find((f) => !tried.includes(f.id));
    setTriedFirewalls(tried);
    if (!wanted.eligible && next) { setSelectedFw(next.id); return; }
    setCreating(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per list of VMs
  }, [wanted, loading]);
  const closeCreate = () => {
    setCreating(false);
    if (wantedVm) setSearchParams({}, { replace: true }); // asked once, and not again after the next one
  };

  const fw = firewalls.find((f) => f.id === selectedFw);
  const publicAddress = fw?.external_ip || '';

  const remove = async (v) => {
    if (!await confirm({
      title: `Delete the port forward ${v.name}?`,
      message: `Port ${v.extport} of ${publicAddress || 'the firewall'} no longer leads to ${v.vms?.[0]?.name || v.mappedip}, and its rule on the firewall goes too.`,
      confirmLabel: 'Delete port forward', danger: true,
    })) return;
    setDeleting(v.name);
    try {
      await api.delete(`/admin/firewalls/${selectedFw}/vips/${encodeURIComponent(v.name)}`);
      toast.success(`The port forward ${v.name} is deleted.`);
      await loadData();
    } catch (err) {
      toast.error(err.response?.data?.error || `${v.name} could not be deleted. Try again.`);
    } finally {
      setDeleting(null);
    }
  };

  // Ours first, then by port.
  const sorted = useMemo(() => [...vips].sort((a, b) => (a.managed !== b.managed ? (a.managed ? -1 : 1) : parseInt(a.extport || 0, 10) - parseInt(b.extport || 0, 10))), [vips]);
  const columns = [
    { key: 'name', title: 'Name', sort: (v) => v.name },
    {
      key: 'outside', title: 'From outside', className: 'md:whitespace-nowrap', sort: (v) => parseInt(v.extport || 0, 10), mono: true,
      render: (v) => `${v.extip && v.extip !== '0.0.0.0' ? v.extip : publicAddress}:${v.extport}/${protocolOf(v)}`,
    },
    {
      key: 'inside', title: 'Leads to',
      render: (v) => <>
        <span className="font-mono">{v.mappedip}:{v.mappedport}</span>
        {v.vms?.map((vm) => (
          <span key={`${vm.node}/${vm.vmid}`} className="mt-0.5 block text-xs text-gray-400">
            <TextLink to={`/vm/${vm.node}/${vm.vmid}`}>{vm.name}</TextLink>
            {vm.owners && <>, belongs to <VmOwners vm={vm} /></>}
          </span>
        ))}
      </>,
    },
  ];
  const foreign = vips.filter((v) => !v.managed).length;

  return (
    <Page
      title="Port forwards"
      about={canManageAll ? 'Each makes one port of a VM reachable from the internet.' : 'Each makes one port of a VM in your networks reachable from the internet.'}
      actions={<>
        <FirewallSelect firewalls={firewalls} value={selectedFw} onChange={(id) => { setSelectedFw(id); setCreating(false); }} />
        {publicAddress && <Button kind="primary" onClick={() => setCreating(true)} disabled={loading}>New port forward</Button>}
      </>}
    >
      <ErrorCallout error={error} />

      {fw && (publicAddress ? (
        <Rows>
          <Row title="Public address" about={<>What people on the internet connect to, at <span className="font-mono">{fw.root_wan_zone || 'underlay'}</span> of {fw.name}.</>}>
            <span className="select-all font-mono text-[13px] text-gray-100">{publicAddress}</span>
            {canManageAll && <Button size="small" onClick={() => setEditingAddress(true)}>Edit</Button>}
          </Row>
        </Rows>
      ) : (
        <PrereqCallout
          title={`The portal does not know the public address of ${fw.name}`}
          detail={canManageAll ? 'Port forwards need the address that people on the internet connect to.' : 'Ask somebody who manages the firewalls to enter it here. Port forwards work after that.'}
          onAction={canManageAll ? () => setEditingAddress(true) : undefined} actionLabel="Enter it"
        />
      ))}

      {loading ? <Loading label="Loading the port forwards…" /> : publicAddress ? (
        <Table
          label="Port forwards" columns={columns} rows={sorted} rowKey={(v) => `${v.name}-${v.protocol}-${v.extport}`} rowProps={(v) => linked(v.name)}
          actions={(v) => (v.managed ? <Button size="small" kind="danger" onClick={() => remove(v)} busy={deleting === v.name}>Delete</Button> : <Tag title="It was not made in the portal">made on the firewall</Tag>)}
          empty={!error && <Empty title="No port forwards yet">Make one when something outside your home has to reach a VM, such as friends on a game server.</Empty>}
        >
          {foreign > 0 && 'What was made on the firewall itself can only be changed there.'}
        </Table>
      ) : !fw && !error && (
        <Empty title="No firewall yet" action={canManageAll && <Button to="/admin/firewalls">Go to Firewalls</Button>}>Port forwards are made on a firewall. {canManageAll ? 'Add one first.' : 'Ask an administrator to add one.'}</Empty>
      )}

      {creating && publicAddress && (
        <PortForwardModal
          key={selectedFw} firewallId={selectedFw} publicAddress={publicAddress} targets={vmTargets} forwards={vips} interfaces={interfaces} canManageAll={canManageAll} asked={wanted}
          onClose={closeCreate}
          onCreated={(message) => { closeCreate(); toast.success(message); loadData(); }}
        />
      )}
      {editingAddress && fw && (
        <PublicAddressModal
          firewall={fw} onClose={() => setEditingAddress(false)}
          onSaved={(values) => { setEditingAddress(false); setFirewalls((prev) => prev.map((f) => (f.id === fw.id ? { ...f, ...values } : f))); toast.success('The public address is saved.'); }}
        />
      )}
    </Page>
  );
}
