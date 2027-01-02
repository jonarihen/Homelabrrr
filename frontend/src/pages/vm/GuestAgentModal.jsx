import { useState } from 'react';
import api from '../../api.js';
import Callout from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Select } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import { AgentInstallHelp } from './GuestAgentSection.jsx';

export default function GuestAgentModal({ vm, node, vmid, agent, onClose, onSaved, onReboot }) {
  // Opened from an "off" state, the point is to turn it on.
  const [settings, setSettings] = useState({ ...agent.settings, enabled: agent.settings.enabled || agent.state === 'disabled' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const set = (change) => setSettings((current) => ({ ...current, ...change }));
  const changed = Object.keys(settings).some((key) => settings[key] !== agent.settings[key]);
  const flag = (key) => ({ checked: settings[key], onChange: (e) => set({ [key]: e.target.checked }) });

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await api.put(`/vms/${node}/${vmid}/guest-agent`, settings);
      onSaved();
      if (data.restartRequired) setSaved(data);
      else onClose();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  if (saved) {
    return (
      <Modal title="Guest agent" onClose={onClose} actions={<><Button onClick={onClose}>Later</Button><Button kind="primary" onClick={() => { onClose(); onReboot(); }}>Reboot now</Button></>}>
        <p className="text-sm text-gray-400">Saved. {vm.name || `VM ${vm.vmid}`} is running, so this takes effect after a reboot from the portal. A reboot from inside the VM is not enough.</p>
      </Modal>
    );
  }

  return (
    <Modal
      title="Guest agent" onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving} disabled={!changed}>Save</Button></>}
    >
      <Checkbox label="Use the QEMU guest agent" hint="Lets Proxmox read the system, disk space and addresses of the VM, and shut it down cleanly." {...flag('enabled')} />
      <div className="space-y-4 border-l border-gray-800 pl-4">
        <Checkbox disabled={!settings.enabled} label="Freeze file systems during backups and snapshots" hint="Keeps copies of a running VM consistent. Recommended." {...flag('freezeFs')} />
        <Checkbox disabled={!settings.enabled} label="Trim after a disk move or migration" hint="Gives unused space back to the storage." {...flag('fstrim')} />
        <Field label="Connection">
          <Select value={settings.type} disabled={!settings.enabled} onChange={(e) => set({ type: e.target.value })}>
            <option value="virtio">VirtIO (default)</option>
            <option value="isa">ISA serial, for systems without VirtIO drivers</option>
          </Select>
        </Field>
      </div>

      {settings.enabled && !agent.settings.enabled && (
        <Callout tone="warning" title="The agent must also be installed in the VM">
          <p>If it is on here but not running there, Shutdown and Reboot can time out.</p>
          <div className="mt-3"><AgentInstallHelp /></div>
        </Callout>
      )}
      <ErrorCallout error={error} fallback="Could not save the guest agent settings." />
    </Modal>
  );
}
