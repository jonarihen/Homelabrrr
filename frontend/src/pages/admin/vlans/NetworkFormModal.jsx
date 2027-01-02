import { useEffect, useState } from 'react';
import api from '../../../api.js';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Radio } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button, Fact } from '../../../components/sections.jsx';
import { SubnetFacts, defaultSubnet, inRange, tagRange, useSubnetPreviews } from './subnets.jsx';

function findNextAvailableVlanTag(vlans, firewalls) {
  const usedTags = new Set(vlans.map((vlan) => parseInt(vlan.tag, 10)).filter(Number.isInteger));
  const ranges = firewalls.length > 0
    ? firewalls
      .map((firewall) => ({ start: firewall.vlan_range_start || 1001, end: firewall.vlan_range_end || 1999 }))
      .sort((a, b) => a.start - b.start || a.end - b.end)
    : [{ start: 1001, end: 1999 }];

  for (const range of ranges) {
    for (let tag = range.start; tag <= range.end; tag += 1) if (!usedTags.has(tag)) return tag;
  }
  for (let tag = 1; tag <= 4094; tag += 1) if (!usedTags.has(tag)) return tag;
  return null;
}

/** Make or change a network. `vlan` is the one to change. */
export default function NetworkFormModal({ user, vlan, vlans, firewalls, onClose, onSaved }) {
  const isAdmin = !!user?.isAdmin;
  // A non-admin only sees their own VLANs, so the next free tag has to come
  // from the server (it knows every tag in use). undefined = still asking,
  // null = none free or the lookup failed.
  const [serverTag, setServerTag] = useState(undefined);
  const [serverTagFailed, setServerTagFailed] = useState(false);
  const autoTag = !vlan && !isAdmin;
  const suggestedTag = vlan ? null : isAdmin ? findNextAvailableVlanTag(vlans, firewalls) : serverTag ?? null;
  const [form, setForm] = useState({
    name: vlan?.name || '',
    tag: vlan?.tag || (isAdmin ? suggestedTag : '') || '',
    mode: vlan?.mode || 'managed',
    subnetCidr: vlan?.subnet_cidr || '',
    description: vlan?.description || '',
  });
  const set = (values) => setForm((old) => ({ ...old, ...values }));
  const [syncToFw, setSyncToFw] = useState(!vlan && firewalls.length > 0);
  const [allowInternet, setAllowInternet] = useState(true);
  const [enableDhcp, setEnableDhcp] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(false); // made, but not on the firewall: nothing to press twice
  const isTaggedOnly = form.mode === 'tagged_only';

  useEffect(() => {
    if (!autoTag) return undefined;
    let stale = false;
    api.get('/admin/vlans/next-tag')
      .then(({ data }) => { if (stale) return; const tag = Number.isInteger(data?.tag) ? data.tag : null; setServerTag(tag); setForm((f) => ({ ...f, tag: tag ?? '' })); })
      .catch(() => { if (!stale) { setServerTag(null); setServerTagFailed(true); } });
    return () => { stale = true; };
  }, [autoTag]);

  // Each firewall may use its own subnet scheme: on create, preview what each
  // target would provision; on edit, show what each sync recorded (edits never reprovision).
  const tag = parseInt(form.tag, 10);
  const subnet = isTaggedOnly ? null : defaultSubnet(form.tag);
  const recorded = (vlan?.firewallSync || []).map((s) => ({ id: s.firewallId, name: s.firewallName, network: s.subnet }));
  const targets = vlan ? [] : firewalls.filter((fw) => inRange(fw, tag));
  const previews = useSubnetPreviews(tag, targets, !!subnet);
  const outOfRange = !!tag && targets.length === 0;
  const canSync = !vlan && !isTaggedOnly && firewalls.length > 0;
  const willSync = canSync && syncToFw && !outOfRange;

  useEffect(() => {
    if (isTaggedOnly) setSyncToFw(false);
    else if (!vlan && firewalls.length > 0) setSyncToFw(true);
  }, [firewalls.length, isTaggedOnly, vlan]);

  const submit = async () => {
    setSaving(true);
    setError('');
    const body = {
      name: form.name,
      description: form.description,
      ...(isAdmin ? { tag: form.tag, mode: form.mode, subnetCidr: isTaggedOnly ? form.subnetCidr : '' } : {}),
    };
    try {
      if (vlan) await api.put(`/admin/vlans/${vlan.id}`, body);
      else {
        const { data } = await api.post('/admin/vlans', body);
        if (willSync && data.id) {
          const synced = await api.post(`/admin/vlans/${data.id}/sync`, { allowInternet, enableDhcp });
          const failed = synced.data?.filter((r) => r.status === 'error' && !(targets.length && targets.every((fw) => fw.name !== r.firewall)));
          if (failed?.length > 0) {
            // Stay open, so that it is read.
            setError(`${form.name} was created, but it is not on the firewall. ${failed.map((r) => `${r.firewall}: ${r.error}`).join('. ')}`);
            setCreated(true);
            onSaved();
            return;
          }
        }
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(e.response?.data?.error || e.message || 'The network could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const tagHint = isTaggedOnly ? 'The number that the network has on your switches, from 1 to 4094.'
    : !vlan && suggestedTag && String(form.tag) === String(suggestedTag) ? 'The number that tells this network apart. This is the next free one.'
      : 'The number that tells this network apart. Use four digits, 1000 to 4094: its addresses are made from them.';

  return (
    <Modal
      title={vlan ? `Edit ${vlan.name}` : 'New network'} onClose={onClose} onSubmit={submit}
      actions={created ? <Button onClick={onClose}>Close</Button> : <>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" kind="primary" busy={saving}>{vlan ? 'Save changes' : 'Create network'}</Button>
      </>}
    >
      <Field label="Name">
        <Input required autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="games" />
      </Field>
      <Field label="Description" optional>
        <Input value={form.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>

      {isAdmin && (
        <fieldset className="space-y-3">
          <legend className="mb-2 text-xs text-gray-400">Kind of network</legend>
          <Radio name="mode" checked={!isTaggedOnly} onChange={() => set({ mode: 'managed', subnetCidr: '' })} label="Made by the portal" hint="Gets its addresses from its tag, and the portal can put it on the firewall." />
          <Radio name="mode" checked={isTaggedOnly} onChange={() => set({ mode: 'tagged_only' })} label="Exists already" hint="You give its tag and addresses. The portal uses it for VMs and never touches the firewall for it." />
        </fieldset>
      )}

      {isAdmin ? (
        <Field label="Tag" hint={tagHint}>
          <Input mono type="number" min="1" max="4094" required value={form.tag} onChange={(e) => set({ tag: e.target.value })} placeholder={isTaggedOnly ? '11' : '1126'} />
        </Field>
      ) : (
        <div>
          <dl><Fact label="Tag" mono>{form.tag || (autoTag && serverTag === undefined ? 'looking…' : 'chosen when you create it')}</Fact></dl>
          <p className="mt-1 text-xs text-gray-400">
            {autoTag && serverTagFailed ? 'The next free tag could not be looked up, so its addresses are not shown here. The network still gets a tag when you create it.'
              : autoTag && serverTag === null ? 'No tag is free for your networks. Ask an administrator to widen the range of the firewall.'
                : 'The number that tells this network apart. The portal chooses it.'}
          </p>
        </div>
      )}

      {isTaggedOnly && isAdmin && (
        <Field label="Addresses" hint="The range this network uses, in the form network/size.">
          <Input mono required value={form.subnetCidr} onChange={(e) => set({ subnetCidr: e.target.value })} placeholder="192.168.11.0/24" />
        </Field>
      )}

      {subnet && (recorded.length > 0 ? <SubnetFacts previews={recorded} />
        : targets.length > 0 ? <SubnetFacts previews={previews} />
          : (
            <dl>
              <Fact label="Addresses" mono>{subnet.network}</Fact>
              <Fact label="Gateway" mono>{subnet.gateway}</Fact>
              <Fact label="Given out (DHCP)" mono>{subnet.dhcp}</Fact>
            </dl>
          ))}

      {canSync && (outOfRange ? (
        <p className="text-xs text-yellow-400">No firewall takes the tag {tag}, so the network will not be on one. Their ranges: {firewalls.map((fw) => `${fw.name} ${tagRange(fw)}`).join(', ')}.</p>
      ) : (
        <fieldset className="space-y-3">
          <legend className="mb-2 text-xs text-gray-400">Firewall</legend>
          <Checkbox checked={syncToFw} onChange={(e) => setSyncToFw(e.target.checked)} label={targets.length ? `Put it on ${targets.map((fw) => fw.name).join(' and ')}` : 'Put it on the firewall'} hint="The firewall gives it its way out and its addresses." />
          {syncToFw && <FirewallChoices {...{ allowInternet, setAllowInternet, enableDhcp, setEnableDhcp }} className="ml-6" />}
        </fieldset>
      ))}

      <ErrorCallout error={error} />
    </Modal>
  );
}

/** What a network gets on a firewall, next to its addresses. */
export function FirewallChoices({ allowInternet, setAllowInternet, enableDhcp, setEnableDhcp, className = '' }) {
  return (
    <div className={`space-y-3 ${className}`}>
      <Checkbox checked={allowInternet} onChange={(e) => setAllowInternet(e.target.checked)} label="Let it reach the internet" />
      <Checkbox checked={enableDhcp} onChange={(e) => setEnableDhcp(e.target.checked)} label="Give out addresses" hint="VMs get one by themselves, from .10 to .254 (DHCP)." />
    </div>
  );
}
