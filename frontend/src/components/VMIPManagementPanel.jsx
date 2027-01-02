import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../api.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { makeCan } from '../utils/navSections.js';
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
      setError(e.response?.data?.error || 'Failed to load IP management');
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

      {loading ? (
        <div className="h-44 animate-pulse border border-gray-800 bg-gray-900" />
      ) : error ? (
        <p role="alert" className="border border-red-800/40 bg-red-900/20 p-4 text-sm text-red-300">{error}</p>
      ) : interfaces.length === 0 ? (
        <Panel><p className="text-sm text-gray-400">This VM has no network card.</p></Panel>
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
      setError(e.response?.data?.error || 'Failed to save reservation');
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
      setError(e.response?.data?.error || 'Failed to remove reservation');
    } finally {
      setSaving(false);
    }
  };

  const currentIp = selectedScope?.effectiveIp || '';
  const currentIpLabel = selectedScope?.reservation?.ip
    ? 'Reserved'
    : selectedScope?.currentLease?.ip
      ? 'Leased'
      : '';
  const sshMismatch = currentSshHost && currentIp && currentSshHost !== currentIp;

  const { user } = useAuth();
  const canOpenVlan = network.vlan?.id && makeCan(user)('canManageVlans');
  const vlan = network.vlanTag ? `${network.vlan?.name ? `${network.vlan.name}, ` : ''}tag ${network.vlanTag}` : 'Untagged';
  const managed = network.status === 'managed' && selectedScope && !selectedScope.error;

  return (
    <Panel>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-mono text-sm text-gray-100">{network.name}</h3>
        {onChangeVlan && <Button onClick={() => onChangeVlan(network.name)}>Change VLAN</Button>}
      </div>
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2">
        <dl>
          <Fact label="VLAN">{canOpenVlan ? <TextLink to={`/admin/vlans?network=${network.vlan.id}`}>{vlan}</TextLink> : vlan}</Fact>
          {managed && <Fact label="Address">{currentIp ? <><span className="select-all font-mono">{currentIp}</span>{currentIpLabel && <span className="text-gray-400"> ({currentIpLabel.toLowerCase()})</span>}</> : 'None from the firewall yet'}</Fact>}
          {managed && <Fact label="Subnet"><span className="font-mono">{selectedScope.subnet}</span></Fact>}
          {managed && <Fact label="Gateway">{selectedScope.gateway && <span className="font-mono">{selectedScope.gateway}</span>}</Fact>}
          {managed && <Fact label="DHCP range">{selectedScope.rangeStart && selectedScope.rangeEnd && <span className="font-mono">{selectedScope.rangeStart} – {selectedScope.rangeEnd}</span>}</Fact>}
          {managed && <Fact label="Name in DHCP">{selectedScope.currentLease?.hostname}</Fact>}
          <Fact label="MAC address"><span className="select-all font-mono">{network.mac || 'None'}</span></Fact>
          <Fact label="Bridge and model">{[network.bridge, network.model || network.guestName].filter(Boolean).join(', ')}</Fact>
        </dl>

        {network.status !== 'managed' ? (
          <p className="text-xs text-gray-400">{network.message}</p>
        ) : (
          <div className="space-y-3">
            {scopes.length > 1 && (
              <label className="block text-xs text-gray-400">
                Firewall
                <select value={selectedFirewallId} onChange={(e) => setSelectedFirewallId(e.target.value)} className="input mt-1.5">
                  {scopes.map((scope) => <option key={scope.firewallId} value={scope.firewallId}>{scope.firewallName} ({scope.interfaceName})</option>)}
                </select>
              </label>
            )}
            {!managed ? (
              <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{selectedScope?.error || 'No DHCP scope was found.'}</p>
            ) : (
              <>
                <p className="text-xs text-gray-400">Reserve an address, so the VM always gets the same one.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs text-gray-400">
                    Reserved address
                    <input type="text" value={reservationIp} onChange={(e) => setReservationIp(e.target.value)} placeholder={selectedScope.currentLease?.ip || '10.10.x.x'} className="input mt-1.5" />
                  </label>
                  <label className="block text-xs text-gray-400">
                    Description
                    <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" className="input mt-1.5" />
                  </label>
                </div>
                {sshMismatch && <p className="border border-yellow-600/40 bg-yellow-900/10 p-2.5 text-xs text-yellow-300">The SSH connection points at {currentSshHost}. Saving moves it to the reserved address.</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <Button kind="primary" onClick={saveReservation} disabled={saving || !reservationIp.trim()}>{saving ? 'Saving…' : selectedScope.reservation ? 'Update reservation' : 'Reserve address'}</Button>
                  {selectedScope.reservation && <Button onClick={removeReservation} disabled={saving}>Remove reservation</Button>}
                  <span role="status" className="text-xs text-green-400">{success}</span>
                </div>
                {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{error}</p>}
              </>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
