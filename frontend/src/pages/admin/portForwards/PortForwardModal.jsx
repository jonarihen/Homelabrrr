import { useEffect, useMemo, useState } from 'react';
import api from '../../../api.js';
import AskButton from '../../../components/requests/AskButton.jsx';
import Callout from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Input, Select } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button, Fact } from '../../../components/sections.jsx';
import { displayNode, routeNode } from '../../../utils/nodeRef.js';
import { PORT_FORWARD_NAME_MAX, shortenVipName } from '../../../utils/vipName.js';

const SERVICE_PRESETS = [
  { label: 'SSH',    port: 22,   protocol: 'tcp' },
  { label: 'HTTP',   port: 80,   protocol: 'tcp' },
  { label: 'HTTPS',  port: 443,  protocol: 'tcp' },
  { label: 'RDP',    port: 3389, protocol: 'tcp' },
  { label: 'Custom', port: null, protocol: 'tcp' },
];

// Headline for the "every VM is blocked the same way" callout. The per-VM
// message the backend sends is singular, so the heading carries the count.
const BLOCK_TITLES = {
  no_ip: (n) => (n === 1 ? 'The address of your VM is not known yet' : 'The addresses of your VMs are not known yet'),
  untagged: (n) => (n === 1 ? 'Your VM is in no network' : 'Your VMs are in no network'),
  vlan_not_synced: () => 'Their network is not on this firewall',
  vlan_not_assigned: () => 'Their network is not yours',
  contested_ip: (n) => (n === 1 ? 'Its address is also known for another VM' : 'Their addresses are also known for other VMs'),
  untrusted_ip: (n) => (n === 1 ? 'Its address is outside your networks' : 'Their addresses are outside your networks'),
};

// Used when several VMs are blocked by the same code but for different networks,
// so no single backend message describes all of them.
const BLOCK_SUMMARIES = {
  no_ip: (n) => `The portal does not know the address of any of your ${n} VMs yet.`,
  untagged: (n) => `None of your ${n} VMs has a network tag, so the firewall has no way to them.`,
  vlan_not_synced: (n) => `The networks of your ${n} VMs are not on this firewall yet.`,
  vlan_not_assigned: (n) => `The networks of your ${n} VMs are not assigned to you.`,
  untrusted_ip: (n) => `The known addresses of your ${n} VMs are not in a network or address that is assigned to you.`,
};

// Where the backend found the internal IP (target.ipSource).
const IP_SOURCE_LABELS = {
  ssh_config: 'saved for the SSH console',
  assigned: 'assigned by an administrator',
  dhcp_reservation: 'from DHCP reservation',
  dhcp_lease: 'from DHCP lease',
};

function buildRuleName(vmName, service, port, protocol) {
  const vm = String(vmName || '').trim();
  if (!vm) return '';
  const number = String(port || '').trim();
  const raw = service === 'Custom' ? `${vm} - Custom${number ? ` ${number}/${String(protocol || 'tcp').toLowerCase()}` : ''}` : `${vm} - ${service}`;
  // Shorten to FortiGate's limit so the previewed name matches what the backend
  // persists (the backend re-applies the same shortener as a hard guard).
  return shortenVipName(raw, PORT_FORWARD_NAME_MAX);
}

const keyOf = (vm) => `${routeNode(vm)}/${vm.vmid}`;
const withVm = (form, vm) => ({
  ...form, vmKey: keyOf(vm), mappedIp: vm.ip, dstInterface: vm.dstInterface || form.dstInterface, vlanInterface: vm.vlanInterface || '',
  name: buildRuleName(vm.name, form.service, form.mappedPort, form.customProtocol),
});
const EMPTY = { vmKey: '', service: 'SSH', protocol: 'tcp', extPort: '', mappedPort: '22', name: '', dstInterface: '', vlanInterface: '', mappedIp: '', customProtocol: 'tcp' };

/**
 * A new port forward. `targets` are the VMs of this person with whether each can
 * get one on this firewall, `asked` is the VM they came from.
 */
export default function PortForwardModal({ firewallId, publicAddress, targets, forwards, interfaces, canManageAll, asked, onClose, onCreated }) {
  const [form, setForm] = useState(() => (asked && (asked.eligible || asked.overridable) ? withVm(EMPTY, asked) : EMPTY));
  const [extPortTyped, setExtPortTyped] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const set = (values) => setForm((old) => ({ ...old, ...values }));

  const selectedVm = useMemo(() => targets.find((v) => keyOf(v) === form.vmKey) || null, [form.vmKey, targets]);

  // The backend returns every VM the user can see, annotated with `eligible` and a
  // structured `blocked` reason. Privileged users can still pick a VLAN-blocked VM
  // and choose the destination interface by hand (`overridable`).
  const selectable = targets.filter((v) => v.eligible || v.overridable);
  const blocked = targets.filter((v) => !v.eligible && !v.overridable);

  // When nothing is selectable and every blocked VM shares one cause, promote that
  // cause to a callout with the fix (and a link to it, when there is one place to go).
  const allBlocked = useMemo(() => {
    const first = blocked[0]?.blocked;
    if (selectable.length > 0 || !first || !blocked.every((v) => v.blocked?.code === first.code)) return null;
    const same = (key) => blocked.every((v) => (v.blocked?.[key] || '') === (first[key] || ''));
    return {
      code: first.code,
      title: (BLOCK_TITLES[first.code] || (() => 'These VMs cannot get a port forward yet'))(blocked.length),
      message: same('message') ? first.message : (BLOCK_SUMMARIES[first.code] || (() => first.message))(blocked.length),
      action: first.action || '',
      href: same('href') ? first.href || '' : '',
    };
  }, [selectable, blocked]);

  const chooseVm = (key) => {
    const vm = targets.find((v) => keyOf(v) === key);
    setForm((old) => (vm ? withVm(old, vm) : { ...old, vmKey: '', mappedIp: '', dstInterface: '', name: '' }));
  };

  const custom = form.service === 'Custom';
  const protocol = custom ? form.customProtocol : form.protocol;
  // A free outside port is suggested until somebody types one.
  useEffect(() => {
    if (extPortTyped || !(Number(form.mappedPort) > 0)) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      api.get(`/admin/firewalls/${firewallId}/free-port`, { params: { protocol, port: form.mappedPort } })
        .then(({ data }) => { if (current && data?.port) setForm((old) => ({ ...old, extPort: String(data.port) })); })
        .catch(() => {});
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [extPortTyped, firewallId, form.mappedPort, protocol]);

  const chooseService = (service) => {
    const preset = SERVICE_PRESETS.find((s) => s.label === service);
    setForm((old) => ({
      ...old, service,
      ...(preset?.port ? { protocol: preset.protocol } : {}),
      mappedPort: preset?.port ? String(preset.port) : '',
      name: buildRuleName(selectedVm?.name, service, preset?.port || old.mappedPort, preset?.port ? preset.protocol : old.customProtocol) || old.name,
    }));
  };
  // A custom forward is named after its port.
  const setCustom = (values) => setForm((old) => {
    const next = { ...old, ...values };
    return { ...next, name: custom ? buildRuleName(selectedVm?.name, next.service, next.mappedPort, next.customProtocol) : next.name };
  });

  const taken = form.extPort ? forwards.find((v) => String(v.extport) === String(form.extPort) && (v.protocol || 'tcp') === protocol) : null;
  const missing = [
    !form.vmKey && 'the VM', !form.extPort && 'the port from outside', !form.mappedPort && 'the port in the VM', !form.mappedIp && 'the address of the VM',
    !form.dstInterface && 'the interface of the firewall', !form.name && 'a name', taken && 'a port that is free',
  ].filter(Boolean);

  const create = async () => {
    setAttempted(true);
    if (missing.length > 0) return;
    setCreating(true);
    setError('');
    try {
      await api.post(`/admin/firewalls/${firewallId}/vips`, {
        node: selectedVm?.nodeRef || selectedVm?.node,
        vmid: selectedVm?.vmid,
        name: form.name,
        protocol,
        extPort: parseInt(form.extPort, 10),
        mappedIp: form.mappedIp,
        mappedPort: parseInt(form.mappedPort, 10),
        dstInterface: form.dstInterface,
        vlanInterface: form.vlanInterface,
        srcAddresses: ['all'],
      });
      onCreated(`${publicAddress}:${form.extPort} now leads to ${selectedVm?.name}.`);
    } catch (err) {
      setError(err.response?.data?.error || 'The port forward could not be created. Try again.');
      setCreating(false);
    }
  };

  return (
    <Modal
      title="New port forward" onClose={onClose} onSubmit={create}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={creating}>Create port forward</Button></>}
    >
      {allBlocked && (
        <Callout tone="warning" title={allBlocked.title} actions={allBlocked.href ? <Button to={allBlocked.href}>{allBlocked.action || 'Fix this'}</Button>
          : allBlocked.code === 'vlan_not_assigned' && <AskButton kind="access" wanted={{ what: 'network' }}>Ask for the network</AskButton>}>
          <p>{allBlocked.message}</p>
          {!allBlocked.href && allBlocked.code !== 'vlan_not_assigned' && allBlocked.action && <p>{allBlocked.action}</p>}
        </Callout>
      )}
      {asked?.blocked && !asked.overridable && !allBlocked && (
        <Callout tone="warning" role="alert" title={`${asked.name} cannot get a port forward yet`} actions={asked.blocked.href && <Button to={asked.blocked.href}>{asked.blocked.action || 'Fix this'}</Button>}>
          <p>{asked.blocked.message}</p>
          {!asked.blocked.href && <p>{asked.blocked.action}</p>}
        </Callout>
      )}

      <Field
        label="VM" hint={targets.length === 0 ? (canManageAll ? 'No VMs were found on any host.' : 'No VMs are assigned to you yet. Ask for one under Requests.')
          : selectable.length > 0 && blocked.length > 0 && `${blocked.length === 1 ? 'One VM cannot' : `${blocked.length} VMs cannot`} be chosen yet. The list says why.`}
      >
        <Select required value={form.vmKey} onChange={(e) => chooseVm(e.target.value)}>
          <option value="">Choose a VM…</option>
          {selectable.map((v) => <option key={keyOf(v)} value={keyOf(v)}>{v.name}{v.ip ? ` (${v.ip})` : ''}, {v.vmid} on {displayNode(v.node)}</option>)}
          {/* Ineligible VMs stay visible but unselectable, with the reason
              inline, so the user can see their VM exists and learn why. */}
          {blocked.length > 0 && (
            <optgroup label="Something is missing first">
              {blocked.map((v) => <option key={keyOf(v)} value={keyOf(v)} disabled>{v.name}: {v.blocked?.short || 'not ready'}</option>)}
            </optgroup>
          )}
        </Select>
      </Field>
      {selectedVm?.blocked && <Callout tone="warning" role="alert">{selectedVm.blocked.message}</Callout>}

      <div className={`grid gap-4 ${custom ? 'sm:grid-cols-2' : ''}`}>
        <Field label="Service">
          <Select value={form.service} onChange={(e) => chooseService(e.target.value)}>
            {SERVICE_PRESETS.map((s) => <option key={s.label} value={s.label}>{s.port ? s.label : 'Something else'}</option>)}
          </Select>
        </Field>
        {custom && (
          <Field label="Protocol">
            <Select value={form.customProtocol} onChange={(e) => setCustom({ customProtocol: e.target.value })}>
              <option value="tcp">TCP</option>
              <option value="udp">UDP</option>
            </Select>
          </Field>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Port from outside" error={taken && `“${taken.name}” uses this port already.`}>
          <Input mono type="number" required min="1" max="65535" value={form.extPort} onChange={(e) => { setExtPortTyped(true); set({ extPort: e.target.value }); }} placeholder="2222" />
        </Field>
        <Field label="Port in the VM" hint={!custom && 'The usual one for this service.'}>
          <Input mono type="number" required min="1" max="65535" value={form.mappedPort} onChange={(e) => setCustom({ mappedPort: e.target.value })} placeholder={custom ? '8080' : ''} readOnly={!custom} />
        </Field>
      </div>

      {selectedVm && <>
        <Field label="Name"><Input required value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={PORT_FORWARD_NAME_MAX} /></Field>
        {!selectedVm.dstInterface && canManageAll && (
          <Field label="Interface of the firewall" hint={!selectedVm.blocked && 'It could not be found by the network of the VM.'}>
            <Select value={form.dstInterface} onChange={(e) => set({ dstInterface: e.target.value })}>
              <option value="">Choose an interface…</option>
              {interfaces.map((i) => <option key={i.name} value={i.name}>{i.name}</option>)}
            </Select>
          </Field>
        )}
        {!selectedVm.dstInterface && !canManageAll && !selectedVm.blocked && <Callout tone="warning">This VM is not in a network of yours that is on this firewall.</Callout>}
        <dl>
          <Fact label="Address of the VM">
            <span className="font-mono">{form.mappedIp || 'not known'}</span>
            {selectedVm.ipSource && <span className="block text-xs text-gray-400">{IP_SOURCE_LABELS[selectedVm.ipSource] || selectedVm.ipSource}</span>}
          </Fact>
          {selectedVm.dstInterface && <Fact label="Interface of the firewall" mono>{form.dstInterface}</Fact>}
        </dl>
        {form.extPort && form.mappedPort && !taken && (
          <Callout title={<><span className="font-mono">{publicAddress}:{form.extPort}</span> will lead to port <span className="font-mono">{form.mappedPort}</span> of {selectedVm.name}</>}>
            Anybody on the internet can try to connect there, so what answers needs a good password or a key.
          </Callout>
        )}
      </>}

      {attempted && missing.length > 0 && <Callout tone="warning" role="alert">Still missing: {missing.join(', ')}.</Callout>}
      <ErrorCallout error={error} />
    </Modal>
  );
}
