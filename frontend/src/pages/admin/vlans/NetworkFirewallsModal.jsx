import { useState } from 'react';
import api from '../../../api.js';
import Callout from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Modal from '../../../components/Modal.jsx';
import Status from '../../../components/Status.jsx';
import { Button, Row, Rows } from '../../../components/sections.jsx';
import { useConfirm, useToast } from '../../../contexts/FeedbackContext.jsx';
import { FirewallChoices } from './NetworkFormModal.jsx';
import { SubnetFacts, inRange, tagRange, useSubnetPreviews } from './subnets.jsx';

const RESULTS = { ok: 'ok', already_synced: 'off' };

/** Which firewalls carry a network: put it on more, or take it off. */
export default function NetworkFirewallsModal({ vlan, firewalls, onClose, onSaved }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [syncs, setSyncs] = useState(vlan.firewallSync || []);
  const [syncing, setSyncing] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const [allowInternet, setAllowInternet] = useState(true);
  const [enableDhcp, setEnableDhcp] = useState(true);

  const without = firewalls.filter((fw) => !syncs.find((s) => s.firewallId === fw.id));
  const targets = without.filter((fw) => inRange(fw, vlan.tag));
  const outside = without.filter((fw) => !inRange(fw, vlan.tag));
  // Each target may use its own scheme: show what it would provision before pushing.
  const previews = useSubnetPreviews(vlan.tag, targets, true);

  const add = async () => {
    setSyncing(true); setError(''); setResults(null);
    try {
      const { data } = await api.post(`/admin/vlans/${vlan.id}/sync`, { allowInternet, enableDhcp });
      setResults(data);
      onSaved();
      const now = await api.get(`/admin/vlans/${vlan.id}/sync`);
      setSyncs(now.data.map((s) => ({ firewallId: s.firewall_id, firewallName: s.firewall_name, interfaceName: s.interface_name, subnet: s.subnet_cidr || '' })));
    } catch (e) {
      setError(e.response?.data?.error || 'The network could not be put on the firewall. Try again.');
    } finally { setSyncing(false); }
  };

  const remove = async (firewallId) => {
    const firewall = firewalls.find((fw) => fw.id === firewallId)?.name || 'the firewall';
    if (!await confirm({
      title: `Remove ${vlan.name} from ${firewall}?`,
      message: `The interface of VLAN ${vlan.tag}, its DHCP server, its rules and its port forwards are deleted on ${firewall}. VMs in this network lose their connection.`,
      confirmLabel: 'Remove from firewall', danger: true,
    })) return;
    setRemoving(firewallId);
    try {
      await api.delete(`/admin/vlans/${vlan.id}/sync/${firewallId}`);
      setSyncs((old) => old.filter((s) => s.firewallId !== firewallId));
      toast.success(`${vlan.name} is no longer on ${firewall}.`);
      onSaved();
    } catch (e) {
      toast.error(e.response?.data?.error || `${vlan.name} could not be removed from ${firewall}. Try again.`);
    } finally { setRemoving(null); }
  };

  return (
    <Modal
      title={`Firewalls of ${vlan.name}`} onClose={onClose}
      actions={<>
        <Button onClick={onClose}>Close</Button>
        {targets.length > 0 && <Button kind="primary" onClick={add} busy={syncing}>Put on {targets.map((fw) => fw.name).join(' and ')}</Button>}
      </>}
    >
      {syncs.length > 0 && (
        <Rows>
          {syncs.map((s) => (
            <Row key={s.firewallId} title={s.firewallName} about={<span className="font-mono">{[s.interfaceName, s.subnet].filter(Boolean).join(', ')}</span>}>
              <Button kind="danger" size="small" onClick={() => remove(s.firewallId)} busy={removing === s.firewallId}>Remove</Button>
            </Row>
          ))}
        </Rows>
      )}

      {outside.length > 0 && (
        <Callout tone="warning">{vlan.name} has the tag {vlan.tag}, which {outside.map((fw) => `${fw.name} does not take (${tagRange(fw)})`).join(', and ')}.</Callout>
      )}

      {targets.length > 0 && <>
        <SubnetFacts previews={previews} />
        <FirewallChoices {...{ allowInternet, setAllowInternet, enableDhcp, setEnableDhcp }} />
      </>}

      {results && (
        <ul role="status" className="space-y-2">
          {results.map((r) => (
            <li key={r.firewall}>
              <Status tone={RESULTS[r.status] || 'danger'} className="whitespace-normal!">
                {r.firewall}: {r.status === 'ok' ? <span>created <span className="font-mono">{r.interfaceName}</span> with <span className="font-mono">{r.subnet?.network}</span>{r.subnetRecorded ? '' : ', the default, which is not recorded'}</span>
                  : r.status === 'already_synced' ? 'had it already' : r.error}
              </Status>
            </li>
          ))}
        </ul>
      )}

      <ErrorCallout error={error} />
    </Modal>
  );
}
