import { useState } from 'react';
import api from '../../../api.js';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Input } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button } from '../../../components/sections.jsx';

/** Keeps new VMs away from a node for a while. What runs there keeps running. */
export default function MaintenanceModal({ node, nodeRef, onClose, onStarted }) {
  const [form, setForm] = useState({ reason: '', until: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const start = async () => {
    setSaving(true); setError('');
    try {
      await api.post('/admin/node-maintenance', { node: nodeRef, reason: form.reason, until: form.until ? new Date(form.until).toISOString() : null });
      onStarted();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not start the maintenance. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal title={`Maintenance on ${node}`} onClose={onClose} size="sm" onSubmit={start} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="primary" busy={saving}>Start maintenance</Button>
    </>}>
      <p className="text-sm text-gray-400">No new VMs are placed on this node, and everybody sees a notice on the overview. The VMs that run there keep running.</p>
      <Field label="Reason" optional hint="Everybody can read it in the notice.">
        <Input value={form.reason} onChange={(event) => setForm((old) => ({ ...old, reason: event.target.value }))} placeholder="Kernel upgrade and a reboot" />
      </Field>
      <Field label="Expected end" optional hint="The maintenance ends by itself at this time. Without one, you end it here.">
        <Input type="datetime-local" value={form.until} onChange={(event) => setForm((old) => ({ ...old, until: event.target.value }))} />
      </Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}
