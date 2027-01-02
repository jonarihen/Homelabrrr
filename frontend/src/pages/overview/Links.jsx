import { useState } from 'react';
import api from '../../api.js';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button, IconButton, Rows, Section } from '../../components/sections.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';

// Places outside the portal that an administrator wants people to find.
export default function Links({ links, isAdmin, onChanged }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [adding, setAdding] = useState(false);

  const remove = async (link) => {
    if (!await confirm({ title: 'Remove link', message: `Remove the link “${link.label}”?`, confirmLabel: 'Remove', danger: true })) return;
    try {
      await api.delete(`/portal/links/${link.id}`);
      onChanged();
    } catch (e) { toast.error(e.response?.data?.error || 'The link could not be removed. Try again.'); }
  };

  if (!links.length && !isAdmin) return null;
  return (
    <Section title="Links" about={links.length ? undefined : 'Your wiki, a status page, the house rules: what people should find from here.'} actions={isAdmin && <Button onClick={() => setAdding(true)}>Add link</Button>}>
      {links.length > 0 && (
        <Rows>
          {links.map((link) => (
            <div key={link.id} className="flex items-center">
              <a href={link.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 px-4 py-2.5 hover:bg-gray-700">
                <span className="block text-sm text-orange-400 wrap-anywhere">{link.label} <span aria-hidden="true">↗</span></span>
                <span className="block truncate text-xs text-gray-400">{link.description || link.url}</span>
              </a>
              {isAdmin && <IconButton label={`Remove link ${link.label}`} icon="M6 18L18 6M6 6l12 12" onClick={() => remove(link)} className="mr-1" />}
            </div>
          ))}
        </Rows>
      )}
      {adding && <AddLink onClose={() => setAdding(false)} onAdded={() => { setAdding(false); onChanged(); }} />}
    </Section>
  );
}

function AddLink({ onClose, onAdded }) {
  const [form, setForm] = useState({ label: '', url: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (key) => (event) => setForm((old) => ({ ...old, [key]: event.target.value }));
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api.post('/portal/links', form);
      onAdded();
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Modal title="Add link" size="sm" onClose={onClose} onSubmit={save} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Add link</Button></>}>
      <Field label="Name"><Input required value={form.label} onChange={set('label')} placeholder="Wiki" /></Field>
      <Field label="Address"><Input required mono inputMode="url" value={form.url} onChange={set('url')} placeholder="https://" /></Field>
      <Field label="Description" optional><Input value={form.description} onChange={set('description')} /></Field>
      <ErrorCallout error={error} fallback="The link could not be added. Try again." />
    </Modal>
  );
}
