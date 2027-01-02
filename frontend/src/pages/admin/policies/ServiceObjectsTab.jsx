import { useState } from 'react';
import api from '../../../api.js';
import { Empty, Loading } from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Input } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import Table from '../../../components/Table.jsx';
import { Button, Section } from '../../../components/sections.jsx';
import { useConfirm, useToast } from '../../../contexts/FeedbackContext.jsx';

const COLUMNS = [
  { key: 'name', title: 'Name', sort: (o) => o.name },
  { key: 'tcp', title: 'TCP ports', mono: true, render: (o) => o.tcpPortrange },
  { key: 'udp', title: 'UDP ports', mono: true, render: (o) => o.udpPortrange },
  { key: 'protocol', title: 'Protocol', sort: (o) => o.protocol },
];

// Named ports on the firewall: list, delete and the form for a new one.
export default function ServiceObjectsTab({ objects, selectedFw }) {
  const confirm = useConfirm();
  const toast = useToast();
  const { serviceObjects, objectsLoading, objectsError, loadObjects } = objects;
  const [adding, setAdding] = useState(false);

  const remove = async ({ name }) => {
    if (!await confirm({ title: `Delete the service ${name}?`, message: 'It goes from the firewall. The firewall refuses while one of its rules uses it.', confirmLabel: 'Delete service', danger: true })) return;
    try {
      await api.delete(`/admin/objects/services/${encodeURIComponent(name)}?firewallId=${selectedFw}`);
      loadObjects();
    } catch (err) {
      toast.error(err.response?.data?.error || `${name} could not be deleted. Try again.`);
    }
  };

  return (
    <Section title="Services" about="Names for ports, such as 25565 for Minecraft. What you add here can be chosen in a network rule." actions={<Button kind="primary" onClick={() => setAdding(true)}>New service</Button>}>
      <ErrorCallout error={objectsError} />
      {objectsLoading && !serviceObjects.length ? <Loading label="Loading the services…" /> : (
        <Table label="Services" columns={COLUMNS} rows={serviceObjects} rowKey="name"
          actions={(o) => <Button size="small" kind="danger" onClick={() => remove(o)}>Delete</Button>}
          empty={!objectsError && <Empty title="No services yet" />} />
      )}
      {adding && <ServiceModal firewallId={selectedFw} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); loadObjects(); }} />}
    </Section>
  );
}

function ServiceModal({ firewallId, onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', tcpPortrange: '', udpPortrange: '', comment: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const field = (key) => ({ value: form[key], onChange: (e) => setForm((old) => ({ ...old, [key]: e.target.value })) });
  const save = async () => {
    setSaving(true); setError('');
    try {
      await api.post('/admin/objects/services', { firewallId, ...form });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'The service could not be created. Try again.');
      setSaving(false);
    }
  };
  return (
    <Modal title="New service" size="sm" onClose={onClose} onSubmit={save} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>Create service</Button></>}>
      <Field label="Name"><Input required {...field('name')} placeholder="Minecraft" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="TCP ports" optional><Input mono required={!form.udpPortrange} {...field('tcpPortrange')} placeholder="25565" /></Field>
        <Field label="UDP ports" optional><Input mono {...field('udpPortrange')} placeholder="32410-32414" /></Field>
      </div>
      <p className="text-xs text-gray-400">One of the two at least: a port, or a range with a dash.</p>
      <Field label="Comment" optional><Input {...field('comment')} /></Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}
