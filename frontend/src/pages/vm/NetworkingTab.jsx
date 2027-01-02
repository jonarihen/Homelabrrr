import { useEffect, useState } from 'react';
import api from '../../api.js';
import AskButton from '../../components/requests/AskButton.jsx';
import VMIPManagementPanel from '../../components/VMIPManagementPanel.jsx';
import useSSHConfig from '../../hooks/useSSHConfig.js';
import { isInternalNic } from '../../utils/guestAgentView.js';
import { Empty, Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input } from '../../components/Field.jsx';
import { Button, Panel, Section, TextLink } from '../../components/sections.jsx';
import Table from '../../components/Table.jsx';

// What to add to a way in that does not simply work.
const trouble = (status, good) => (status === good ? '' : { error: 'does not work', blocked: 'does not work', conflict: 'does not work', warning: 'has a problem' }[status] || 'not ready yet');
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
  const nothing = complete ? 'Nothing in the portal leads to this VM from outside.'
    : !addresses.length ? 'The portal does not know the address of this VM yet, so it cannot tell. Reserve one above, or enter it under SSH connection below.'
      : 'Nothing that you can see. Other port forwards or websites may still lead here; ask an administrator if you need to be sure.';

  // One list: what somebody outside types, and where it ends up.
  const ways = [
    ...publicIps.map((item) => ({ id: `ip-${item.id}`, name: <span className="font-mono">{item.address}</span>, kind: 'Public address', note: trouble(item.status, 'active'), leads: item.privateIp })),
    ...portForwards.map((item) => ({
      id: `fw-${item.firewallId}-${item.name}`, kind: 'Port forward',
      name: canForward ? <TextLink to={`/admin/port-forwarding?firewall=${item.firewallId}&forward=${encodeURIComponent(item.name)}`}>{item.name}</TextLink> : item.name,
      leads: `${item.externalIp || 'WAN'}:${item.externalPort}/${item.protocol} → ${item.targetIp}:${item.targetPort}`,
    })),
    ...websites.map((item) => ({
      id: `site-${item.id}`, kind: 'Website', note: trouble(item.status, 'live'), leads: `${item.targetIp}:${item.targetPort}`,
      name: <a href={`https://${item.domain}`} target="_blank" rel="noreferrer" className="text-orange-400 underline-offset-2 hover:underline">{item.domain}</a>,
    })),
  ];

  return (
    <Section
      title="Reachable from outside"
      about="Port forwards, websites and public addresses that lead to this VM."
      actions={<>
        <Button to="/websites">Websites</Button>
        {canForward && <Button to={`/admin/port-forwarding?vm=${encodeURIComponent(`${node}/${vmid}`)}`}>New port forward</Button>}
        {!canForward && vm.canDelete !== false && <AskButton kind="port_forward" vm={{ node, vmid, name: vm.name || `VM ${vmid}` }}>Ask for a port forward</AskButton>}
      </>}
    >
      {!data ? <Loading label="Looking for what leads here…" rows={1} /> : failed ? <ErrorCallout error="Could not load this. Reload the page to try again." /> : <>
        <Table
          label="Reachable from outside" rows={ways}
          columns={[
            { key: 'name', title: 'Name' },
            { key: 'kind', title: 'Kind', render: (way) => [way.kind, way.note].filter(Boolean).join(', ') },
            { key: 'leads', title: 'Leads to', mono: true },
          ]}
          empty={<Empty title={nothing} />}
        />
        {!complete && ways.length > 0 && <p className="text-xs text-gray-400">There may be more that you cannot see. Ask an administrator if you need to be sure.</p>}
      </>}
    </Section>
  );
}

export default function NetworkingTab({ vm, node, vmid, ip, agent, canForward, onChangeVlan, reloadKey }) {
  const { sshCfg, setSshCfg, sshSaved, sshSavingError, scanningFingerprint, saveSshConfig, scanSshFingerprint } = useSSHConfig(node, vmid);
  const reported = (agent?.guest?.interfaces || []).filter((nic) => !isInternalNic(nic.name));
  const change = (key, value) => setSshCfg((current) => ({ ...current, [key]: value }));
  const set = (key) => (event) => change(key, event.target.value);

  return (
    <div className="space-y-6">
      <VMIPManagementPanel
        key={reloadKey}
        node={node}
        vmid={vmid}
        currentSshHost={sshCfg.host}
        onSshHostUpdate={(host) => change('host', host)}
        onChangeVlan={onChangeVlan}
      />

      {reported.length > 0 && (
        <Section title="Addresses in the VM" about="What the operating system reports through the guest agent.">
          <Table
            label="Addresses in the VM" rows={reported} rowKey="name"
            columns={[
              { key: 'name', title: 'Interface', mono: true },
              { key: 'addresses', title: 'Addresses', mono: true, render: (nic) => nic.addresses.map(({ ip, prefix }) => <span key={ip} className="block select-all text-gray-100">{ip}{prefix === null ? '' : `/${prefix}`}</span>) },
              { key: 'mac', title: 'MAC address', mono: true },
            ]}
          />
        </Section>
      )}

      <Reachable vm={vm} node={node} vmid={vmid} canForward={canForward} ip={ip} saved={sshSaved} />

      <Section title="SSH connection" about="Where the console connects. Websites use the same address. Port forwards prefer the one your network has given to the VM.">
        <Panel className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Address"><Input mono value={sshCfg.host} onChange={set('host')} placeholder="192.168.1.100" /></Field>
            <Field label="Port"><Input type="number" value={sshCfg.port} onChange={(e) => change('port', Number.parseInt(e.target.value, 10) || 22)} /></Field>
            <Field label="User name"><Input value={sshCfg.username} onChange={set('username')} /></Field>
          </div>
          <Field label="Server key fingerprint" hint="The console only connects to a server with this key."><Input mono value={sshCfg.hostFingerprint} onChange={set('hostFingerprint')} placeholder="SHA256:…" /></Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button kind={vm.status === 'running' ? 'primary' : 'plain'} onClick={saveSshConfig} disabled={!sshCfg.host || !sshCfg.hostFingerprint}>Save</Button>
            <Button onClick={scanSshFingerprint} busy={scanningFingerprint} disabled={!sshCfg.host}>{scanningFingerprint ? 'Reading…' : 'Read key from server'}</Button>
            <span role="status" className="text-xs text-green-400">{sshSaved ? 'Saved' : ''}</span>
          </div>
          <ErrorCallout error={sshSavingError} />
        </Panel>
      </Section>
    </div>
  );
}
