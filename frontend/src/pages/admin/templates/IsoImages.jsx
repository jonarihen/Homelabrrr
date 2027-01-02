import { useCallback, useEffect, useState } from 'react';
import api from '../../../api.js';
import { Empty, Loading } from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Modal from '../../../components/Modal.jsx';
import Table from '../../../components/Table.jsx';
import { Button, Section } from '../../../components/sections.jsx';
import { useConfirm, useToast } from '../../../contexts/FeedbackContext.jsx';
import { displayNode } from '../../../utils/nodeRef.js';
import { DownloadFields, FileName, FileStatus, fileSize, useStorages } from './download.jsx';

const PRESETS = [
  { label: 'Debian 12 netinst (amd64)', name: 'Debian 12 netinst', url: 'https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/debian-12.11.0-amd64-netinst.iso' },
  { label: 'Ubuntu 24.04 Live Server', name: 'Ubuntu 24.04 Server', url: 'https://releases.ubuntu.com/24.04/ubuntu-24.04.2-live-server-amd64.iso' },
  { label: 'Rocky Linux 9 (minimal)', name: 'Rocky 9 minimal', url: 'https://download.rockylinux.org/pub/rocky/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso' },
  { label: 'AlmaLinux 9 (minimal)', name: 'AlmaLinux 9 minimal', url: 'https://repo.almalinux.org/almalinux/9/isos/x86_64/AlmaLinux-9-latest-x86_64-minimal.iso' },
];

export default function IsoImages() {
  const confirm = useConfirm();
  const toast = useToast();
  const [isos, setIsos] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try { const { data } = await api.get('/isos'); setIsos(data); setError(''); }
    catch (err) { setError(err.response?.data?.error || 'The ISO images could not be loaded.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const working = isos?.some((iso) => iso.status === 'downloading');
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [working, load]);

  const remove = async (iso) => {
    if (!await confirm({ title: `Remove ${iso.name}?`, message: `The downloaded file is deleted from ${iso.storage}.`, confirmLabel: 'Remove', danger: true })) return;
    try { await api.delete(`/isos/${iso.id}`); load(); }
    catch (err) { toast.error(err.response?.data?.error || `Could not remove ${iso.name}. Try again.`); }
  };

  return (
    <Section title="ISO images" about="Installation discs, for a VM whose system you install yourself." actions={<Button onClick={() => setAdding(true)}>Add ISO</Button>}>
      <ErrorCallout error={error} />
      {!isos && !error && <Loading label="Loading the ISO images…" rows={1} />}
      {isos && (
        <Table
          label="ISO images" rows={isos}
          empty={<Empty title="No ISO images yet">Add one by its address. Proxmox downloads it onto a storage.</Empty>}
          columns={[
            { key: 'name', title: 'ISO', render: (iso) => <FileName file={iso} /> },
            { key: 'status', title: 'State', render: (iso) => <FileStatus status={iso.status} /> },
            { key: 'place', title: 'Stored on', mono: true, className: 'whitespace-nowrap', render: (iso) => `${displayNode(iso.node)} / ${iso.storage}` },
            { key: 'size', title: 'Size', mono: true, className: 'whitespace-nowrap', render: (iso) => fileSize(iso.size) },
          ]}
          actions={(iso) => <Button size="small" kind="danger" disabled={iso.status === 'downloading'} onClick={() => remove(iso)}>Remove</Button>}
        />
      )}
      {adding && <AddModal onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </Section>
  );
}

function AddModal({ onClose, onSaved }) {
  const [form, setForm] = useState({ preset: '', name: '', url: '', node: '', storage: '', checksum: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const storages = useStorages(form.node);

  const submit = async () => {
    setSaving(true); setError('');
    try {
      await api.post('/isos', { name: form.name, url: form.url, node: form.node, storage: form.storage, checksum: form.checksum || undefined });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not start the download. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal title="Add an ISO image" onClose={onClose} onSubmit={submit} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving} disabled={!form.node || !form.storage || !storages}>Download ISO</Button>
    </>}>
      <DownloadFields
        form={form} setForm={setForm} presets={PRESETS} storages={storages} content="iso" contentName="ISO image" kind="ISO image"
        nameExample="Debian 12 netinst" urlExample="https://cdimage.debian.org/…/debian-12-amd64-netinst.iso"
      />
      <ErrorCallout error={error} />
    </Modal>
  );
}
