import { useEffect, useState } from 'react';
import api from '../../../api.js';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select, Textarea } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button } from '../../../components/sections.jsx';
import { NodeOptions, StorageOptions, holding, useNodes, useStorages } from './download.jsx';

const gb = (mb) => Math.round(mb / 1024 * 10) / 10;

/** Offers a VM of Proxmox as a template, or changes what is offered. */
export default function TemplateModal({ template = null, onClose, onSaved }) {
  const nodes = useNodes();
  const [form, setForm] = useState({
    name: template?.name || '', description: template?.description || '',
    node: template?.nodeRef || template?.node || '', vmid: template?.vmid || '',
    defaultCores: template?.default_cores || 2,
    defaultMemoryGb: template ? gb(template.default_memory) : 2,
    defaultDiskGb: template?.default_disk_gb || 20,
    defaultStorage: template?.default_storage || 'local-lvm',
    cloudInit: template?.cloud_init || false,
    enabled: template?.enabled ?? true,
  });
  const storages = useStorages(form.node);
  const [vms, setVms] = useState(null); // those of the chosen node
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((old) => ({ ...old, ...patch }));
  const text = (key) => ({ value: form[key], onChange: (event) => set({ [key]: event.target.value }) });

  const { node } = form;
  useEffect(() => {
    if (!node || template) return undefined;
    let current = true;
    setVms(null);
    api.get(`/provision/admin/pve-vms/${node}`).then(({ data }) => { if (current) setVms(data); }).catch(() => { if (current) setVms([]); });
    return () => { current = false; };
  }, [node, template]);

  // The defaults come from the VM itself, as far as it can be read.
  const choose = async (vmid) => {
    set({ vmid });
    if (!vmid) return;
    const name = vms.find((vm) => String(vm.vmid) === vmid)?.name || `Template ${vmid}`;
    setReading(true);
    try {
      const { data: vm } = await api.get(`/provision/admin/pve-vms/${node}/${vmid}/config`);
      setForm((old) => ({
        ...old, vmid, name: old.name || vm.name || name, description: old.description || vm.description || '',
        defaultCores: vm.cores || old.defaultCores, defaultMemoryGb: vm.memoryMb ? gb(vm.memoryMb) : old.defaultMemoryGb,
        defaultDiskGb: vm.diskGb || old.defaultDiskGb, defaultStorage: vm.storage || old.defaultStorage, cloudInit: !!vm.cloudInit,
      }));
    } catch { setForm((old) => ({ ...old, vmid, name: old.name || name })); } finally { setReading(false); }
  };

  const save = async () => {
    setSaving(true); setError('');
    try {
      const { defaultMemoryGb, ...rest } = form;
      const payload = { ...rest, defaultMemory: Math.round(parseFloat(defaultMemoryGb) * 1024) };
      if (template) await api.put(`/provision/admin/templates/${template.id}`, payload);
      else await api.post('/provision/admin/templates', payload);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the template. Try again.');
      setSaving(false);
    }
  };

  const vmOptions = (list) => list.map((vm) => <option key={vm.vmid} value={vm.vmid}>{`${vm.name || `VM ${vm.vmid}`} (${vm.vmid})`}</option>);
  const ready = vms?.filter((vm) => vm.template) || [];
  const others = vms?.filter((vm) => !vm.template) || [];
  const disks = holding(storages, 'images');

  return (
    <Modal title={template ? `Edit template ${template.name}` : 'Add a template'} onClose={onClose} onSubmit={save} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving} disabled={!template && !!node && !vms?.length}>{template ? 'Save' : 'Add template'}</Button>
    </>}>
      {!template && <>
        <Field label="Node"><Select required value={node} onChange={(event) => set({ node: event.target.value, vmid: '' })}><option value="">Choose a node</option><NodeOptions nodes={nodes} /></Select></Field>
        {node && (
          <Field label="VM to copy from" hint={reading ? 'Reading its size and storage…' : 'Every new VM is a full copy of it.'}>
            <Select required disabled={!vms?.length} value={form.vmid} onChange={(event) => choose(event.target.value)}>
              <option value="">{!vms ? 'Loading the VMs…' : vms.length ? 'Choose a VM' : 'No VMs found on this node'}</option>
              {ready.length > 0 && <optgroup label="Templates in Proxmox">{vmOptions(ready)}</optgroup>}
              {others.length > 0 && <optgroup label="Other VMs">{vmOptions(others)}</optgroup>}
            </Select>
          </Field>
        )}
      </>}
      <Field label="Name"><Input required {...text('name')} placeholder="Ubuntu 24.04 server" /></Field>
      <Field label="Description" optional hint="Members read it when they choose a template."><Textarea rows={2} {...text('description')} /></Field>
      <div className="grid grid-cols-3 items-end gap-4">
        <Field label="Cores"><Input mono type="number" min="1" {...text('defaultCores')} /></Field>
        <Field label="Memory (GB)"><Input mono type="number" min="0.5" step="0.5" {...text('defaultMemoryGb')} /></Field>
        <Field label="Disk (GB)"><Input mono type="number" min="1" {...text('defaultDiskGb')} /></Field>
      </div>
      <Field label="Storage" hint="Size and storage are only filled in. They can be changed for each VM.">
        {storages?.length ? (
          <Select {...text('defaultStorage')}>
            {form.defaultStorage && !disks.some((storage) => storage.storage === form.defaultStorage) && <option value={form.defaultStorage}>{form.defaultStorage}</option>}
            <StorageOptions storages={disks} />
          </Select>
        ) : <Input mono {...text('defaultStorage')} placeholder="local-lvm" />}
      </Field>
      <Checkbox label="Uses cloud-init" hint="A new VM gets its user, SSH key and network from the portal on its first start." checked={form.cloudInit} onChange={(event) => set({ cloudInit: event.target.checked })} />
      {template && <Checkbox label="Offer it to members" hint="Without this nobody can make a VM from it. The template itself stays." checked={form.enabled} onChange={(event) => set({ enabled: event.target.checked })} />}
      <ErrorCallout error={error} />
    </Modal>
  );
}
