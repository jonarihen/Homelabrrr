import { useState, useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import api from '../../api.js';
import FirewallSelect from '../../components/admin/FirewallSelect.jsx';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Page from '../../components/Page.jsx';
import Tabs from '../../components/Tabs.jsx';
import { Button } from '../../components/sections.jsx';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { usePhone } from '../../utils/touchDevice.js';
import usePoliciesData from './policies/usePoliciesData.js';
import usePolicyObjects from './policies/usePolicyObjects.js';
import usePolicyMesh from './policies/usePolicyMesh.js';
import PolicyMeshCanvas from './policies/PolicyMeshCanvas.jsx';
import PolicyList from './policies/PolicyList.jsx';
import PolicyRulesTab from './policies/PolicyRulesTab.jsx';
import AddressObjectsTab from './policies/AddressObjectsTab.jsx';
import ServiceObjectsTab from './policies/ServiceObjectsTab.jsx';
import CreatePolicyModal from './policies/CreatePolicyModal.jsx';
import { describeServices } from './policies/services.js';

const BASE = '/admin/policies';

export default function PoliciesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const { tab = 'map' } = useParams();
  const { firewalls, selectedFw, setSelectedFw, vlans, policies, loading, policiesLoading, error: loadError, loadData } = usePoliciesData();

  const [srcVlan, setSrcVlan] = useState(null);
  const [dstVlan, setDstVlan] = useState(null);
  const [fromList, setFromList] = useState(false); // where the open form was asked for
  const [selectedServices, setSelectedServices] = useState(new Set(['ALL']));
  const [bidirectional, setBidirectional] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  // Too little room for the mesh: only the list. The canvas mounts again when the
  // phone is no longer one, or its tab is open, so the mesh sets itself up like after loading.
  const phone = usePhone();
  const tabs = [
    { key: 'map', label: phone ? 'By network' : 'Map' },
    { key: 'rules', label: 'All rules', count: policies.length || undefined },
    // Only administrators may change what rules are made of.
    ...(user?.isAdmin ? [{ key: 'addresses', label: 'Addresses' }, { key: 'services', label: 'Services' }] : []),
  ];
  const objects = usePolicyObjects({ selectedFw, open: !!user?.isAdmin && (tab === 'addresses' || tab === 'services') });
  const mesh = usePolicyMesh({ vlans, policies, srcVlan, loading: loading || phone || tab !== 'map' || vlans.length === 0 });
  const { dragRef, setDragOverrides, linePopover, setLinePopover } = mesh;

  // Esc walks back one step: line popover → source selection. Dialogs keep the key to themselves.
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (linePopover) { setLinePopover(null); return; }
      if (srcVlan) cancelSelection();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleCardClick = (vlan) => {
    // Ignore click if user was dragging the node
    if (dragRef.current?.moved) return;
    if (!srcVlan) {
      setSrcVlan(vlan);
      setDragOverrides({});
      return;
    }
    if (srcVlan.tag === vlan.tag) {
      cancelSelection();
      return;
    }
    startCreate(vlan, false);
  };

  const startCreate = (vlan, list) => {
    setDstVlan(vlan);
    setFromList(list);
    setSelectedServices(new Set(['ALL']));
    setBidirectional(false);
    setError('');
  };

  const cancelSelection = () => {
    setSrcVlan(null);
    setDstVlan(null);
    setError('');
    setDragOverrides({});
  };

  // The list keeps its network, so the next rule from there is one tap away. On
  // the map the next click is a new beginning.
  const closeCreate = () => {
    if (!fromList) { cancelSelection(); return; }
    setDstVlan(null);
    setError('');
  };

  const createPolicy = async () => {
    setCreating(true);
    setError('');
    try {
      await api.post('/admin/policies', {
        firewallId: selectedFw,
        srcVlanTag: srcVlan.tag,
        dstVlanTag: dstVlan.tag,
        services: Array.from(selectedServices),
        action: 'accept',
        bidirectional,
      });
      toast.success(`${srcVlan.name} may now reach ${dstVlan.name}.`);
      closeCreate();
      loadData();
    } catch (err) {
      setError(err.response?.data?.error || 'The rule could not be created. Try again.');
    } finally {
      setCreating(false);
    }
  };

  const deletePolicy = async (policyId) => {
    const policy = policies.find((p) => p.policyid === policyId);
    const from = policy?.srcVlan?.name || policy?.srcintf;
    const to = policy?.isInternet ? 'the internet' : policy?.dstVlan?.name || policy?.dstintf;
    if (!await confirm({
      title: `Delete the rule from ${from} to ${to}?`,
      message: `It ${policy?.action === 'accept' ? 'allows' : 'blocks'} ${describeServices(policy?.service)} from ${from} to ${to}, and stops doing so right away.`,
      confirmLabel: 'Delete rule',
      danger: true,
    })) return;
    try {
      await api.delete(`/admin/policies/${policyId}?firewallId=${selectedFw}`);
      setLinePopover(null);
      toast.success(`The rule from ${from} to ${to} is deleted.`);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.error || 'The rule could not be deleted. Try again.');
    }
  };

  if (!tabs.some((item) => item.key === tab)) return <Navigate to={BASE} replace />;

  const list = <PolicyList vlans={vlans} policies={policies} srcVlan={srcVlan} hint={phone ? 'Choose one to see what it may reach.' : 'Choose one here or on the map to see what it may reach. A click on a line shows its rule.'} onSource={(vlan) => { setSrcVlan(vlan); setDragOverrides({}); }} onAllow={(vlan) => startCreate(vlan, true)} onDelete={deletePolicy} />;

  return (
    <Page
      title="Network rules" width={tab === 'map' ? 'wide' : 'page'}
      about="What each network may reach in the others. Without a rule, which a firewall calls a policy, nothing gets through."
      actions={<FirewallSelect firewalls={firewalls} value={selectedFw} onChange={(id) => { setSelectedFw(id); cancelSelection(); }} />}
      tabs={<Tabs label="Parts of the network rules" items={tabs.map((item) => ({ to: item.key === 'map' ? BASE : `${BASE}/${item.key}`, label: item.label, count: item.count, end: item.key === 'map' }))} />}
    >
      <ErrorCallout error={loadError} />
      {loading ? <Loading label="Loading the rules…" /> : firewalls.length === 0 ? !loadError && (
        <Empty title="No firewall yet">Rules are kept by a firewall. Once one is added and has networks on it, they show up here.</Empty>
      ) : tab === 'rules' ? (policiesLoading && !policies.length ? <Loading label="Loading the rules…" /> : !loadError && <PolicyRulesTab policies={policies} onDelete={deletePolicy} />)
        : tab === 'addresses' ? <AddressObjectsTab objects={objects} selectedFw={selectedFw} />
          : tab === 'services' ? <ServiceObjectsTab objects={objects} selectedFw={selectedFw} />
            : vlans.length === 0 ? (policiesLoading ? <Loading label="Loading the networks…" /> : !loadError && (
              <Empty title="No networks on this firewall yet" action={(user?.isAdmin || user?.permissions?.canManageVlans) && <Button to="/admin/vlans">Go to Networks</Button>}>A rule goes from one network to another, and both have to be on the firewall.</Empty>
            )) : phone ? list : (
              <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
                <PolicyMeshCanvas
                  mesh={mesh}
                  vlans={vlans}
                  srcVlan={srcVlan}
                  dstVlan={dstVlan}
                  policiesLoading={policiesLoading}
                  onCardClick={handleCardClick}
                  onDeletePolicy={deletePolicy}
                />
                {list}
              </div>
            )}

      {srcVlan && dstVlan && (
        <CreatePolicyModal
          firewallId={selectedFw}
          srcVlan={srcVlan}
          dstVlan={dstVlan}
          selectedServices={selectedServices}
          setSelectedServices={setSelectedServices}
          bidirectional={bidirectional}
          setBidirectional={setBidirectional}
          creating={creating}
          error={error}
          onCancel={closeCreate}
          onCreate={createPolicy}
        />
      )}
    </Page>
  );
}
