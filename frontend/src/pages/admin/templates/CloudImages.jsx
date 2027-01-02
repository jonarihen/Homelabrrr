import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../api.js';
import { Empty, Loading } from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Input, Select } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import Status from '../../../components/Status.jsx';
import Table from '../../../components/Table.jsx';
import { Button, Section } from '../../../components/sections.jsx';
import { useConfirm, useToast } from '../../../contexts/FeedbackContext.jsx';
import { displayNode } from '../../../utils/nodeRef.js';
import { DownloadFields, FileName, FileStatus, StorageOptions, fileSize, holding, useStorages } from './download.jsx';

const PRESETS = [
  { label: 'Ubuntu 24.04 LTS', name: 'Ubuntu 24.04', url: 'https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img' },
  { label: 'Ubuntu 22.04 LTS', name: 'Ubuntu 22.04', url: 'https://cloud-images.ubuntu.com/jammy/current/jammy-server-cloudimg-amd64.img' },
  { label: 'Debian 12', name: 'Debian 12', url: 'https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-genericcloud-amd64.qcow2' },
  { label: 'Rocky Linux 9', name: 'Rocky 9', url: 'https://download.rockylinux.org/pub/rocky/9/images/x86_64/Rocky-9-GenericCloud-Base.latest.x86_64.qcow2' },
];

// Where the disks of a VM made from the image go, per host if several can use it.
const targetOf = (image) => (image.deployTargets?.length > 1
  ? image.deployTargets.map((target) => `${target.hostName || displayNode(target.node)}: ${image.defaultStorageMap?.[target.hostId] || 'automatic'}`).join(', ')
  : image.default_storage || 'automatic');

function ConsoleFix({ image }) {
  const { console_patch_status: state, console_patch_detail: detail } = image;
  if (state === 'patching') return <span className="mt-1 block"><Status tone="busy">Fixing the console</Status></span>;
  if (state === 'patched') return <span title={detail} className="mt-0.5 block text-xs font-normal text-gray-400">Console fixed</span>;
  if (state === 'error') return <span className="mt-0.5 block text-xs font-normal text-red-400">The console could not be fixed: {detail}</span>;
  return null;
}

export default function CloudImages({ onTemplatesChanged }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [images, setImages] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null); // { what: 'add' | 'storage' | 'template', image }
  const before = useRef([]);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/cloud-images');
      // A template that was being made is done: the list above has one more.
      if (before.current.some((old) => old.status === 'templating' && data.some((image) => image.id === old.id && image.status !== 'templating'))) onTemplatesChanged();
      before.current = data;
      setImages(data); setError('');
    } catch (err) { setError(err.response?.data?.error || 'The cloud images could not be loaded.'); }
  }, [onTemplatesChanged]);
  useEffect(() => { load(); }, [load]);

  const working = images?.some((image) => image.status === 'downloading' || image.status === 'templating' || image.console_patch_status === 'patching');
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [working, load]);

  const remove = async (image) => {
    if (!await confirm({ title: `Remove ${image.name}?`, message: `The downloaded file is deleted from ${image.storage}. Templates and VMs made from it stay.`, confirmLabel: 'Remove', danger: true })) return;
    try { await api.delete(`/cloud-images/${image.id}`); load(); }
    catch (err) { toast.error(err.response?.data?.error || `Could not remove ${image.name}. Try again.`); }
  };

  // Patches the stored image so that VMs made from it get a clean Proxmox console
  // (disables the systemd v257+ OSC 3008 shell drop-in via virt-customize).
  const fixConsole = async (image) => {
    if (!await confirm({
      title: `Fix the console of ${image.name}?`,
      message: `Newer systems write stray characters into the Proxmox console. This changes the stored image on ${displayNode(image.node)}, so that VMs made from it later do not. VMs that exist stay as they are.\n\nIt needs SSH to the host, set under Proxmox hosts, and the package libguestfs-tools on it.`,
      confirmLabel: 'Fix console',
    })) return;
    try { await api.post(`/cloud-images/${image.id}/patch-console`); load(); }
    catch (err) { toast.error(err.response?.data?.error || 'Could not start with the console. Try again.'); }
  };

  const close = () => setOpen(null);
  const done = () => { close(); load(); };
  return (
    <Section title="Cloud images" about="Ready-made systems from their makers. A VM can be made from one directly, or from a template of it." actions={<Button onClick={() => setOpen({ what: 'add' })}>Add image</Button>}>
      <ErrorCallout error={error} />
      {!images && !error && <Loading label="Loading the cloud images…" rows={1} />}
      {images && (
        <Table
          label="Cloud images" rows={images}
          empty={<Empty title="No cloud images yet">Add Ubuntu, Debian or another system. Nothing has to be installed by hand.</Empty>}
          columns={[
            { key: 'name', title: 'Image', render: (image) => <FileName file={image}><ConsoleFix image={image} /></FileName> },
            { key: 'status', title: 'State', render: (image) => <FileStatus status={image.status} /> },
            { key: 'place', title: 'Stored on', mono: true, className: 'whitespace-nowrap', render: (image) => `${displayNode(image.node)} / ${image.storage}` },
            { key: 'size', title: 'Size', mono: true, className: 'whitespace-nowrap', render: (image) => fileSize(image.size) },
            { key: 'target', title: 'Disks of new VMs', render: targetOf },
          ]}
          actions={(image) => <>
            <Button size="small" disabled={image.status !== 'ready'} onClick={() => setOpen({ what: 'template', image })}>Make template</Button>
            <Button size="small" onClick={() => setOpen({ what: 'storage', image })} title="Where the disks of new VMs go">Storage</Button>
            <Button size="small" disabled={image.status !== 'ready' || image.console_patch_status === 'patching'} onClick={() => fixConsole(image)} title="Stops stray characters in the Proxmox console of new VMs">Fix console</Button>
            <Button size="small" kind="danger" disabled={image.status === 'templating'} onClick={() => remove(image)}>Remove</Button>
          </>}
        />
      )}
      {open?.what === 'add' && <AddModal onClose={close} onSaved={done} />}
      {open?.what === 'storage' && <StorageModal image={open.image} onClose={close} onSaved={done} />}
      {open?.what === 'template' && <MakeTemplateModal image={open.image} onClose={close} onStarted={done} />}
    </Section>
  );
}

// Where the disks of a VM made from the image go. An image on shared storage can be
// used by several hosts whose storages have different names, so each has its own. The
// choice is filled in when somebody makes a VM there; empty picks one at that moment.
// An image on local storage has a single host.
function StorageModal({ image, onClose, onSaved }) {
  const targets = useMemo(() => (image.deployTargets?.length
    ? image.deployTargets
    : [{ hostId: null, nodeRef: image.nodeRef || image.node, node: image.node, hostName: image.hostName || '' }]), [image]);
  const [storages, setStorages] = useState({}); // host id → storages
  const [values, setValues] = useState(() => Object.fromEntries(targets.map((target) => [target.hostId, image.defaultStorageMap?.[target.hostId] || (target.hostId === null && image.default_storage) || ''])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    Promise.all(targets.map((target) => api.get(`/provision/nodes/${target.nodeRef}/storages`)
      .then(({ data }) => [target.hostId, holding(data, 'images')], () => [target.hostId, []])))
      .then((pairs) => { if (current) setStorages(Object.fromEntries(pairs)); });
    return () => { current = false; };
  }, [targets]);

  const save = async () => {
    setSaving(true); setError('');
    try {
      // Without host ids (the image is not ready yet) there is only the older single value.
      const perHost = targets.every((target) => target.hostId !== null && target.hostId !== undefined);
      await api.put(`/cloud-images/${image.id}`, perHost
        ? { defaultStorageMap: Object.fromEntries(Object.entries(values).filter(([, value]) => value)) }
        : { defaultStorage: values[targets[0].hostId] || undefined });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save this. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal title={`Disks of VMs made from ${image.name}`} onClose={onClose} size="sm" onSubmit={save} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving}>Save</Button>
    </>}>
      <p className="text-sm text-gray-400">{targets.length > 1 ? 'Several hosts can use this image. Choose the storage on each of them that is filled in when somebody makes a VM there.' : 'The storage that is filled in when somebody makes a VM from this image.'}</p>
      {targets.map((target) => {
        const options = storages[target.hostId] || [];
        const value = values[target.hostId] || '';
        return (
          <Field key={String(target.hostId)} label={[target.hostName, displayNode(target.node)].filter(Boolean).join(' / ')}>
            <Select value={value} onChange={(event) => setValues((old) => ({ ...old, [target.hostId]: event.target.value }))}>
              <option value="">Automatic</option>
              {value && !options.some((storage) => storage.storage === value) && <option value={value}>{value}</option>}
              <StorageOptions storages={options} />
            </Select>
          </Field>
        );
      })}
      <ErrorCallout error={error} />
    </Modal>
  );
}

function AddModal({ onClose, onSaved }) {
  const [form, setForm] = useState({ preset: '', name: '', url: '', node: '', storage: '', checksum: '', defaultStorage: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const storages = useStorages(form.node);

  const submit = async () => {
    setSaving(true); setError('');
    try {
      await api.post('/cloud-images', { name: form.name, url: form.url, node: form.node, storage: form.storage, checksum: form.checksum || undefined, defaultStorage: form.defaultStorage || undefined });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not start the download. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal title="Add a cloud image" onClose={onClose} onSubmit={submit} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving} disabled={!form.node || !form.storage || !storages}>Download image</Button>
    </>}>
      <DownloadFields
        form={form} setForm={setForm} presets={PRESETS} storages={storages} content="import" contentName="Import" kind="cloud image"
        nameExample="Ubuntu 24.04" urlExample="https://cloud-images.ubuntu.com/…"
      >
        <Field label="Disks of new VMs" optional hint={<>Filled in when somebody makes a VM from it{form.node ? <> on <span className="text-gray-100">{displayNode(form.node)}</span></> : ''}. If other hosts can use the image too, set theirs with “Storage” after the download.</>}>
          <Select value={form.defaultStorage} onChange={(event) => setForm((old) => ({ ...old, defaultStorage: event.target.value }))}>
            <option value="">Automatic</option>
            <StorageOptions storages={holding(storages, 'images')} />
          </Select>
        </Field>
      </DownloadFields>
      <ErrorCallout error={error} />
    </Modal>
  );
}

function MakeTemplateModal({ image, onClose, onStarted }) {
  const node = image.nodeRef || image.node;
  const storages = useStorages(node);
  const usable = useMemo(() => holding(storages, 'images'), [storages]);
  const [bridges, setBridges] = useState([]);
  const [form, setForm] = useState({ name: `${image.name} (cloud-init)`, storage: '', diskGb: 10, cores: 2, memoryGb: 2, bridge: 'vmbr0' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const text = (key) => ({ value: form[key], onChange: (event) => setForm((old) => ({ ...old, [key]: event.target.value })) });

  useEffect(() => { api.get(`/provision/nodes/${node}/networks`).then(({ data }) => setBridges(data)).catch(() => {}); }, [node]);
  useEffect(() => {
    const first = [image.default_storage, 'local-lvm'].find((name) => usable.some((storage) => storage.storage === name)) || usable[0]?.storage || '';
    setForm((old) => ({ ...old, storage: old.storage || first }));
  }, [usable, image.default_storage]);

  const submit = async () => {
    setSaving(true); setError('');
    try {
      await api.post(`/cloud-images/${image.id}/template`, {
        name: form.name, storage: form.storage, bridge: form.bridge,
        diskGb: parseInt(form.diskGb, 10), cores: parseInt(form.cores, 10), memoryGb: parseFloat(form.memoryGb),
      });
      onStarted();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not start with the template. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal title={`Make a template of ${image.name}`} onClose={onClose} onSubmit={submit} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving} disabled={!form.storage}>Make template</Button>
    </>}>
      <p className="text-sm text-gray-400">The portal makes a VM of the image on {displayNode(image.node)}, prepares it for cloud-init and turns it into a template that VMs can be made from.</p>
      <Field label="Name"><Input required {...text('name')} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Storage for the disk"><Select required {...text('storage')}><option value="">{storages ? 'Choose a storage' : 'Loading…'}</option><StorageOptions storages={usable} /></Select></Field>
        <Field label="Network bridge"><Select {...text('bridge')}>{bridges.length ? bridges.map((bridge) => <option key={bridge.iface} value={bridge.iface}>{bridge.iface}</option>) : <option value="vmbr0">vmbr0</option>}</Select></Field>
      </div>
      <div className="grid grid-cols-3 items-end gap-4">
        <Field label="Disk (GB)"><Input mono type="number" min="3" {...text('diskGb')} /></Field>
        <Field label="Cores"><Input mono type="number" min="1" {...text('cores')} /></Field>
        <Field label="Memory (GB)"><Input mono type="number" min="0.5" step="0.5" {...text('memoryGb')} /></Field>
      </div>
      <ErrorCallout error={error} />
    </Modal>
  );
}
