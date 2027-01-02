import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../api.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { makeCan } from '../utils/navSections.js';
import Callout, { Empty, Loading } from './Callout.jsx';
import ErrorCallout from './ErrorCallout.jsx';
import Field, { Input, Select } from './Field.jsx';
import { Button, Fact, Panel, Section, TextLink } from './sections.jsx';

export default function VMIPManagementPanel({ node, vmid, currentSshHost = '', onSshHostUpdate, onChangeVlan }) {
  const [interfaces, setInterfaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await api.get(`/vms/${node}/${vmid}/ip-management`);
      setInterfaces(response.data.interfaces || []);
      setError('');
    } catch (e) {
      setError(e.response?.data?.error || 'Could not load the interfaces. Try Refresh.');
    } finally {
      setLoading(false);
    }
  }, [node, vmid]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  return (
    <Section title="Interfaces" about="The VM's network cards, their VLAN, and the address the firewall gives them." actions={<Button onClick={load}>Refresh</Button>}>
      {loading ? <Loading label="Loading the interfaces…" rows={4} /> : error ? <ErrorCallout error={error} /> : interfaces.length === 0 ? (
        <Empty title="This VM has no network card" />
      ) : interfaces.map((network) => (
        <IPInterfaceCard
          key={network.name}
          network={network}
          node={node}
          vmid={vmid}
          currentSshHost={currentSshHost}
          onReload={load}
          onSshHostUpdate={onSshHostUpdate}
          onChangeVlan={onChangeVlan}
        />
      ))}
    </Section>
  );
}

function IPInterfaceCard({ network, node, vmid, currentSshHost, onReload, onSshHostUpdate, onChangeVlan }) {
  const scopes = useMemo(() => network.dhcpScopes || [], [network.dhcpScopes]);
  const defaultScopeId = useMemo(() => {
    const preferred = scopes.find((scope) => !scope.error);
    return preferred ? String(preferred.firewallId) : (scopes[0] ? String(scopes[0].firewallId) : '');
  }, [scopes]);

  const [selectedFirewallId, setSelectedFirewallId] = useState(defaultScopeId);
  const selectedScope = useMemo(() => (
    scopes.find((scope) => String(scope.firewallId) === String(selectedFirewallId)) || scopes[0] || null
  ), [scopes, selectedFirewallId]);

  const [reservationIp, setReservationIp] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    setSelectedFirewallId((current) => current || defaultScopeId);
  }, [defaultScopeId]);

  useEffect(() => {
    setReservationIp(selectedScope?.reservation?.ip || selectedScope?.effectiveIp || '');
    setDescription(selectedScope?.reservation?.description || '');
    setError('');
    setSuccess('');
  }, [selectedScope?.firewallId, selectedScope?.reservation?.ip, selectedScope?.effectiveIp, selectedScope?.reservation?.description]);

  const saveReservation = async () => {
    if (!selectedScope || selectedScope.error) return;

    setSaving(true);
    setError('');
    setSuccess('');

    try {
      const { data } = await api.put(`/vms/${node}/${vmid}/ip-management/${encodeURIComponent(network.name)}/reservation`, {
        firewallId: selectedScope.firewallId,
        ip: reservationIp,
        description,
      });

      if (data.sshConfigHost) {
        onSshHostUpdate?.(data.sshConfigHost);
      }

      setSuccess(data.sshConfigHost
        ? 'Reservation saved and SSH target updated'
        : 'Reservation saved');
      await onReload?.();
    } catch (e) {
      setError(e.response?.data?.error || 'Could not save the reservation. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const removeReservation = async () => {
    if (!selectedScope || selectedScope.error || !selectedScope.reservation) return;

    setSaving(true);
    setError('');
    setSuccess('');

    try {
      await api.delete(`/vms/${node}/${vmid}/ip-management/${encodeURIComponent(network.name)}/reservation`, {
        data: { firewallId: selectedScope.firewallId },
      });
      setSuccess('Reservation removed');
      await onReload?.();
    } catch (e) {
      setError(e.response?.data?.error || 'Could not remove the reservation. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const currentIp = selectedScope?.effectiveIp || '';
  const currentIpLabel = selectedScope?.reservation?.ip
    ? 'reserved'
    : selectedScope?.currentLease?.ip
      ? 'leased'
      : '';
  const sshMismatch = currentSshHost && currentIp && currentSshHost !== currentIp;

  const { user } = useAuth();
  const canOpenVlan = network.vlan?.id && makeCan(user)('canManageVlans');
  const vlan = network.vlanTag ? `${network.vlan?.name ? `${network.vlan.name}, ` : ''}tag ${network.vlanTag}` : 'Untagged';
  const managed = network.status === 'managed' && selectedScope && !selectedScope.error;

  return (
    <Panel title={<span className="font-mono">{network.name}</span>} actions={onChangeVlan && <Button size="small" onClick={() => onChangeVlan(network.name)}>Change network</Button>}>
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2">
        <dl>
          <Fact label="VLAN">{canOpenVlan ? <TextLink to={`/admin/vlans?network=${network.vlan.id}`}>{vlan}</TextLink> : vlan}</Fact>
          {managed && <Fact label="Address">{currentIp ? <><span className="select-all font-mono">{currentIp}</span>{currentIpLabel && <span className="text-gray-400"> ({currentIpLabel})</span>}</> : 'None from the firewall yet'}</Fact>}
          {managed && <Fact label="Subnet" mono>{selectedScope.subnet}</Fact>}
          {managed && <Fact label="Gateway" mono>{selectedScope.gateway}</Fact>}
          {managed && <Fact label="DHCP range" mono>{selectedScope.rangeStart && selectedScope.rangeEnd && `${selectedScope.rangeStart} – ${selectedScope.rangeEnd}`}</Fact>}
          {managed && <Fact label="Name in DHCP">{selectedScope.currentLease?.hostname}</Fact>}
          <Fact label="MAC address" mono><span className="select-all">{network.mac || 'None'}</span></Fact>
          <Fact label="Bridge and model">{[network.bridge, network.model || network.guestName].filter(Boolean).join(', ')}</Fact>
        </dl>

        {network.status !== 'managed' ? (
          <p className="text-[13px] text-gray-400">{network.message}</p>
        ) : (
          <div className="space-y-4">
            {scopes.length > 1 && (
              <Field label="Firewall">
                <Select value={selectedFirewallId} onChange={(e) => setSelectedFirewallId(e.target.value)}>
                  {scopes.map((scope) => <option key={scope.firewallId} value={scope.firewallId}>{scope.firewallName} ({scope.interfaceName})</option>)}
                </Select>
              </Field>
            )}
            {!managed ? <ErrorCallout error={selectedScope?.error || 'No DHCP scope was found.'} /> : (
              <>
                <p className="text-xs text-gray-400">Reserve an address, so the VM always gets the same one.</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Reserved address"><Input mono value={reservationIp} onChange={(e) => setReservationIp(e.target.value)} placeholder={selectedScope.currentLease?.ip || '10.10.x.x'} /></Field>
                  <Field label="Description" optional><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
                </div>
                {sshMismatch && <Callout tone="warning">The SSH connection points at {currentSshHost}. Saving moves it to the reserved address.</Callout>}
                <div className="flex flex-wrap items-center gap-2">
                  <Button onClick={saveReservation} busy={saving} disabled={!reservationIp.trim()}>{selectedScope.reservation ? 'Update reservation' : 'Reserve address'}</Button>
                  {selectedScope.reservation && <Button kind="quiet" onClick={removeReservation} disabled={saving}>Remove reservation</Button>}
                  <span role="status" className="text-xs text-green-400">{success}</span>
                </div>
                <ErrorCallout error={error} />
              </>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
