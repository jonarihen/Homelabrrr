import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api.js';
import AskButton from '../../components/requests/AskButton.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import VMIPManagementPanel from '../../components/VMIPManagementPanel.jsx';
import useSSHConfig from '../../hooks/useSSHConfig.js';
import { isInternalNic } from '../../utils/guestAgentView.js';
import { Button, Panel, Rows, Row, Section, TextLink } from '../../components/sections.jsx';
import { InputField } from './widgets.jsx';

const NOTHING = { addresses: [], portForwards: [], websites: [], publicIps: [], complete: false };

// Asks again when an address of the VM becomes known or is saved.
function Reachable({ vm, node, vmid, canForward, ip, saved }) {
  const [state, setState] = useState({ data: null, failed: false });
  useEffect(() => {
    let current = true;
    api.get(`/vms/${node}/${vmid}/exposure`)
      .then((r) => { if (current) setState({ data: { ...NOTHING, ...r.data }, failed: false }); })
      .catch(() => { if (current) setState({ data: NOTHING, failed: true }); });
    return () => { current = false; };
  }, [node, vmid, ip, saved]);
  const { data, failed } = state;
  const { addresses, portForwards, websites, publicIps, complete } = data || NOTHING;
  const empty = data && !portForwards.length && !websites.length && !publicIps.length;
  const nothing = failed ? 'Could not load this. Reload the page to try again.'
    : complete ? 'Nothing in the portal leads to this VM from outside.'
      : !addresses.length ? 'The portal does not know the address of this VM yet, so it cannot tell. Reserve one above, or enter it under SSH connection below.'
        : 'Nothing that you can see. Other port forwards or websites may still lead here; ask an administrator if you need to be sure.';

  return (
    <Section
      title="Reachable from outside"
      about="Port forwards, websites and public addresses that lead to this VM."
      actions={<>
        {canForward && <Link to={`/admin/port-forwarding?vm=${encodeURIComponent(`${node}/${vmid}`)}`} className="border border-gray-700 px-3 py-1.5 text-xs text-gray-200 hover:border-orange-600">New port forward</Link>}
        {!canForward && vm.canDelete !== false && <AskButton kind="port_forward" vm={{ node, vmid, name: vm.name || `VM ${vmid}` }}>Ask for a port forward</AskButton>}
        <Link to="/websites" className="border border-gray-700 px-3 py-1.5 text-xs text-gray-200 hover:border-orange-600">Websites</Link>
      </>}
    >
      {!data ? <div className="h-16 animate-pulse bg-gray-800/50" /> : empty ? (
        <Panel><p className="text-sm text-gray-400">{nothing}</p></Panel>
      ) : <>
        <Rows>
          {publicIps.map((item) => <Row key={`ip-${item.id}`} title={<span className="font-mono">{item.address}</span>} about={`Public address, leads to ${item.privateIp}`}><StatusBadge status={item.status === 'active' ? 'running' : item.status} /></Row>)}
          {portForwards.map((item) => (
            <Row key={`fw-${item.firewallId}-${item.name}`} about="Port forward"
              title={canForward ? <TextLink to={`/admin/port-forwarding?firewall=${item.firewallId}&forward=${encodeURIComponent(item.name)}`}>{item.name}</TextLink> : item.name}><span className="font-mono text-xs text-gray-200">{item.externalIp || 'WAN'}:{item.externalPort}/{item.protocol} → {item.targetIp}:{item.targetPort}</span></Row>
          ))}
          {websites.map((item) => (
            <Row key={`site-${item.id}`} title={<a href={`https://${item.domain}`} target="_blank" rel="noreferrer" className="hover:text-orange-400">{item.domain}</a>} about={`Website, ${item.status}`}><span className="font-mono text-xs text-gray-200">→ {item.targetIp}:{item.targetPort}</span></Row>
          ))}
        </Rows>
        {!complete && <p className="text-xs text-gray-400">There may be more that you cannot see. Ask an administrator if you need to be sure.</p>}
      </>}
    </Section>
  );
}

export default function NetworkingTab({ vm, node, vmid, ip, agent, canForward, onChangeVlan, reloadKey }) {
  const { sshCfg, setSshCfg, sshSaved, sshSavingError, scanningFingerprint, saveSshConfig, scanSshFingerprint } = useSSHConfig(node, vmid);
  const reported = (agent?.guest?.interfaces || []).filter((nic) => !isInternalNic(nic.name));
  const set = (key) => (value) => setSshCfg((current) => ({ ...current, [key]: value }));

  return (
    <div className="space-y-8">
      <VMIPManagementPanel
        key={reloadKey}
        node={node}
        vmid={vmid}
        currentSshHost={sshCfg.host}
        onSshHostUpdate={set('host')}
        onChangeVlan={onChangeVlan}
      />

      {reported.length > 0 && (
        <Section title="Addresses in the guest" about="What the operating system reports through the guest agent.">
          <Rows>
            {reported.map((nic) => (
              <Row key={nic.name} title={nic.name} about={<span className="font-mono">{nic.mac}</span>}>
                <span className="text-right font-mono text-xs text-gray-200">{nic.addresses.map(({ ip, prefix }) => <span key={ip} className="block select-all break-all">{ip}{prefix === null ? '' : `/${prefix}`}</span>)}</span>
              </Row>
            ))}
          </Rows>
        </Section>
      )}

      <Reachable vm={vm} node={node} vmid={vmid} canForward={canForward} ip={ip} saved={sshSaved} />

      <Section title="SSH connection" about="Where the console connects. Websites use the same address. Port forwards prefer the one your network has given to the VM.">
        <Panel>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <InputField label="Address" value={sshCfg.host} onChange={set('host')} placeholder="192.168.1.100" />
            <InputField label="Port" type="number" value={sshCfg.port} onChange={(value) => set('port')(Number.parseInt(value, 10) || 22)} />
            <InputField label="User name" value={sshCfg.username} onChange={set('username')} />
          </div>
          <div className="mt-4">
            <InputField label="Server key fingerprint" value={sshCfg.hostFingerprint} onChange={set('hostFingerprint')} placeholder="SHA256:…" />
            <p className="mt-1.5 text-xs text-gray-400">The console only connects to a server with this key.</p>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button kind="primary" onClick={saveSshConfig} disabled={!sshCfg.host || !sshCfg.hostFingerprint}>Save</Button>
            <Button onClick={scanSshFingerprint} disabled={scanningFingerprint || !sshCfg.host}>{scanningFingerprint ? 'Reading…' : 'Read key from server'}</Button>
            <span role="status" className="text-xs text-green-400">{sshSaved ? 'Saved' : ''}</span>
          </div>
          {sshSavingError && <p role="alert" className="mt-3 border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{sshSavingError}</p>}
        </Panel>
      </Section>
    </div>
  );
}
