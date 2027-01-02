import { useState, useEffect } from 'react';
import AskButton from './requests/AskButton.jsx';
import { Empty, Loading } from './Callout.jsx';
import ErrorCallout from './ErrorCallout.jsx';
import Field, { Checkbox, Radio, Select } from './Field.jsx';
import Modal from './Modal.jsx';
import { Button, Fact } from './sections.jsx';
import api from '../api.js';
import { routeNode } from '../utils/nodeRef.js';
import { useAuth } from '../contexts/AuthContext.jsx';

/** Moves a network card of a VM to another network: choose, then look at what changes. */
export default function VLANModal({ vm, netInterface = 'net0', onClose, onSaved }) {
  const vmNode = routeNode(vm);
  const { user } = useAuth();
  const isAdmin = !!user?.isAdmin;
  const [vlans, setVlans]           = useState([]);
  const [config, setConfig]         = useState(null);
  const [selectedTag, setSelectedTag] = useState('');
  const [netIface, setNetIface]     = useState(netInterface);
  const [reboot, setReboot]         = useState(false);
  const [loading, setLoading]       = useState(true);
  const [saving, setSaving]         = useState(false);
  const [error, setError]           = useState('');
  const [step, setStep]             = useState('form'); // 'form' | 'confirm'

  useEffect(() => {
    Promise.all([
      api.get('/vms/my-vlans'),
      api.get(`/vms/${vmNode}/${vm.vmid}/config`),
    ]).then(([vlanRes, cfgRes]) => {
      setVlans(vlanRes.data);
      setConfig(cfgRes.data);

      const netStr = cfgRes.data[netInterface] || '';
      const tagMatch = netStr.match(/tag=(\d+)/);
      if (tagMatch) setSelectedTag(tagMatch[1]);
    }).catch(e => setError(e.response?.data?.error || 'The networks could not be loaded. Close this and try again.')).finally(() => setLoading(false));
  }, [vmNode, vm.vmid, netInterface]);

  const netInterfaces = Object.keys(config || {}).filter(k => /^net\d+$/.test(k));
  const currentNetStr = config?.[netIface] || '';
  const currentTag = currentNetStr.match(/tag=(\d+)/)?.[1] || '';
  const named = (tag) => {
    const known = vlans.find(v => String(v.tag) === String(tag));
    return !tag ? 'without a tag' : known ? `${known.name} (VLAN ${tag})` : `VLAN ${tag}`;
  };

  const apply = async () => {
    setSaving(true);
    setError('');
    try {
      await api.put(`/vms/${vmNode}/${vm.vmid}/vlan`, {
        netInterface: netIface,
        vlanTag: selectedTag === '' ? null : parseInt(selectedTag),
      });
      if (reboot) {
        await api.post(`/vms/${vmNode}/${vm.vmid}/action`, { action: 'reboot' });
      }
      onSaved?.();
      onClose();
    } catch (e) {
      setError(e.response?.data?.error || 'The network could not be changed. Try again.');
      setStep('form');
    } finally {
      setSaving(false);
    }
  };

  const title = `Change the network of ${vm.name || `VM ${vm.vmid}`}`;

  if (step === 'confirm') {
    return (
      <Modal title={title} onClose={onClose} actions={<>
        <Button onClick={() => setStep('form')}>Back</Button>
        <Button kind="primary" onClick={apply} busy={saving}>{reboot ? 'Apply and reboot' : 'Apply'}</Button>
      </>}>
        <dl>
          <Fact label="Network card" mono>{netIface}</Fact>
          <Fact label="Now">{named(currentTag)}</Fact>
          <Fact label="After this">{named(selectedTag)}</Fact>
        </dl>
        <p className="text-sm text-gray-400">The VM moves right away: open connections break off, and it needs an address in the new network.</p>
        <Checkbox checked={reboot} onChange={e => setReboot(e.target.checked)} label="Reboot the VM afterwards" hint="Recommended. Otherwise the system inside may keep its old address until its network is restarted." />
      </Modal>
    );
  }

  return (
    <Modal title={title} onClose={onClose} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button kind="primary" onClick={() => setStep('confirm')} disabled={loading || vlans.length === 0 || (!isAdmin && selectedTag === '')}>Continue</Button>
    </>}>
      {loading ? <Loading label="Loading the networks…" /> : !config ? <ErrorCallout error={error} /> : <>
        <Field label="Network card" hint={currentNetStr && <span className="break-all font-mono">{currentNetStr}</span>}>
          <Select value={netIface} onChange={e => setNetIface(e.target.value)}>
            {netInterfaces.map(i => <option key={i} value={i}>{i}</option>)}
          </Select>
        </Field>

        {vlans.length === 0 ? (
          <Empty title="You have no network to choose from" action={<AskButton kind="access" wanted={{ what: 'network' }}>Ask for a network</AskButton>} />
        ) : (
          <fieldset className="space-y-3">
            <legend className="mb-2 text-xs text-gray-400">Network</legend>
            {vlans.map(v => (
              <Radio key={v.id} name="vlan" value={v.tag} checked={selectedTag === String(v.tag)} onChange={() => setSelectedTag(String(v.tag))}
                label={<>{v.name} <span className="text-gray-400">VLAN {v.tag}</span></>} hint={v.description} />
            ))}
            {/* Untagged drops the VM onto the native network — admin-only.
                The backend enforces this too (see utils/vlanAccess.js). */}
            {isAdmin && <Radio name="vlan" value="" checked={selectedTag === ''} onChange={() => setSelectedTag('')} label="Without a tag" hint="The VM joins whatever network the host itself is in." />}
          </fieldset>
        )}
        <ErrorCallout error={error} />
      </>}
    </Modal>
  );
}
