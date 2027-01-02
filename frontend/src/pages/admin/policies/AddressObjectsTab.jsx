import { useState } from 'react';
import api from '../../../api.js';
import { Empty, Loading } from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Input } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import Table from '../../../components/Table.jsx';
import { Button, Section } from '../../../components/sections.jsx';
import { useConfirm, useToast } from '../../../contexts/FeedbackContext.jsx';

const KINDS = { ipmask: 'network', iprange: 'range', fqdn: 'domain name', geography: 'country' };
const COLUMNS = [
  { key: 'name', title: 'Name', sort: (o) => o.name },
  { key: 'address', title: 'Address', mono: true, render: (o) => o.subnet || o.fqdn },
  { key: 'type', title: 'Kind', sort: (o) => KINDS[o.type] || o.type, render: (o) => KINDS[o.type] || o.type },
];

// Named addresses on the firewall: list, delete and the form for a new one.
export default function AddressObjectsTab({ objects, selectedFw }) {
  const confirm = useConfirm();
  const toast = useToast();
  const { addressObjects, objectsLoading, objectsError, loadObjects } = objects;
  const [adding, setAdding] = useState(false);

  const remove = async ({ name }) => {
    if (!await confirm({ title: `Delete the address ${name}?`, message: 'It goes from the firewall. The firewall refuses while one of its rules uses it.', confirmLabel: 'Delete address', danger: true })) return;
    try {
      await api.delete(`/admin/objects/addresses/${encodeURIComponent(name)}?firewallId=${selectedFw}`);
      loadObjects();
    } catch (err) {
      toast.error(err.response?.data?.error || `${name} could not be deleted. Try again.`);
    }
  };

  return (
    <Section title="Named addresses" about="Names for networks and machines, for rules that you write on the firewall itself. A FortiGate calls them address objects." actions={<Button kind="primary" onClick={() => setAdding(true)}>New address</Button>}>
      <ErrorCallout error={objectsError} />
      {objectsLoading && !addressObjects.length ? <Loading label="Loading the addresses…" /> : (
        <Table label="Named addresses" columns={COLUMNS} rows={addressObjects} rowKey="name"
          actions={(o) => <Button size="small" kind="danger" onClick={() => remove(o)}>Delete</Button>}
          empty={!objectsError && <Empty title="No named addresses yet" />} />
      )}
      {adding && <AddressModal firewallId={selectedFw} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); loadObjects(); }} />}
    </Section>
  );
}

function AddressModal({ firewallId, onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', subnet: '', comment: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const field = (key) => ({ value: form[key], onChange: (e) => setForm((old) => ({ ...old, [key]: e.target.value })) });
  const save = async () => {
    setSaving(true); setError('');
    try {
      await api.post('/admin/objects/addresses', { firewallId, ...form });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'The address could not be created. Try again.');
      setSaving(false);
    }
  };
  return (
    <Modal title="New address" size="sm" onClose={onClose} onSubmit={save} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>Create address</Button></>}>
      <Field label="Name"><Input required {...field('name')} placeholder="office" /></Field>
      <Field label="Address" hint="A network and its mask, as the firewall writes it."><Input mono required {...field('subnet')} placeholder="10.10.5.0 255.255.255.0" /></Field>
      <Field label="Comment" optional><Input {...field('comment')} /></Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}
