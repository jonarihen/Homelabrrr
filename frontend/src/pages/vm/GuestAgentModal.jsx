import { useId, useState } from 'react';
import api from '../../api.js';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { AgentInstallHelp } from './GuestAgentSection.jsx';

function Option({ label, help, checked, onChange, disabled }) {
  const id = useId();
  return (
    <div className={`flex items-start gap-3 ${disabled ? 'opacity-50' : ''}`}>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-describedby={`${id}-help`} className="mt-0.5 h-4 w-4 accent-orange-600" />
      <div>
        <label htmlFor={id} className="text-sm text-gray-100">{label}</label>
        <p id={`${id}-help`} className="mt-0.5 text-xs text-gray-400">{help}</p>
      </div>
    </div>
  );
}

export default function GuestAgentModal({ vm, node, vmid, agent, onClose, onSaved, onReboot }) {
  // Opened from an "off" state, the point is to turn it on.
  const [settings, setSettings] = useState({ ...agent.settings, enabled: agent.settings.enabled || agent.state === 'disabled' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const set = (key) => (value) => setSettings((current) => ({ ...current, [key]: value }));
  const changed = Object.keys(settings).some((key) => settings[key] !== agent.settings[key]);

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
      <Modal title="Guest agent" onClose={onClose}>
        <div className="space-y-4 px-5 py-5 text-sm text-gray-300">
          <p>Saved. {vm.name || `VM ${vm.vmid}`} is running, so this takes effect after a reboot from the portal. A reboot from inside the guest is not enough.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="border border-gray-700 px-4 py-2 text-sm text-gray-200 hover:border-gray-500">Later</button>
            <button type="button" onClick={() => { onClose(); onReboot(); }} className="btn-primary px-4 py-2 text-sm font-medium">Reboot now</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Guest agent" onClose={onClose}>
      <div className="space-y-5 px-5 py-5">
        <Option label="Use the QEMU guest agent" help="Lets Proxmox read the guest's OS, disk space and addresses, and shut it down cleanly." checked={settings.enabled} onChange={set('enabled')} />
        <div className="space-y-4 border-l border-gray-800 pl-4">
          <Option disabled={!settings.enabled} label="Freeze filesystems during backups and snapshots" help="Keeps copies of a running VM consistent. Recommended." checked={settings.freezeFs} onChange={set('freezeFs')} />
          <Option disabled={!settings.enabled} label="Trim after a disk move or migration" help="Returns unused space to thin-provisioned storage." checked={settings.fstrim} onChange={set('fstrim')} />
          <Field label="Connection">
            <select value={settings.type} disabled={!settings.enabled} onChange={(e) => set('type')(e.target.value)} className="input disabled:opacity-50">
              <option value="virtio">VirtIO (default)</option>
              <option value="isa">ISA serial, for guests without VirtIO drivers</option>
            </select>
          </Field>
        </div>

        {settings.enabled && !agent.settings.enabled && (
          <div className="space-y-3 border border-yellow-700/40 bg-yellow-900/15 p-3">
            <p className="text-xs text-yellow-300">The agent must also be installed inside the guest. If it is on here but not running there, Shutdown and Reboot can time out.</p>
            <AgentInstallHelp />
          </div>
        )}
        <ErrorCallout error={error} fallback="Could not save the guest agent settings." />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="border border-gray-700 px-4 py-2 text-sm text-gray-200 hover:border-gray-500">Cancel</button>
          <button type="button" onClick={save} disabled={saving || !changed} className="btn-primary px-4 py-2 text-sm font-medium">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Modal>
  );
}
