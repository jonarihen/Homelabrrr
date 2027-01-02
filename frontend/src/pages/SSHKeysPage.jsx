import { useState, useEffect } from 'react';
import Layout from '../components/Layout.jsx';
import useCreateSshKey from '../hooks/useCreateSshKey.js';
import api from '../api.js';
import { isUsableKey, unusableKeyReason, NO_PUBLIC_KEY_LABEL } from '../utils/cloudInitCredentials.js';
import { saveText } from '../utils/sshKeys.js';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import Callout, { Empty, Loading } from '../components/Callout.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Field, { FileButton, Input, Textarea } from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Page from '../components/Page.jsx';
import { Button } from '../components/sections.jsx';
import Table from '../components/Table.jsx';
import When from '../components/When.jsx';

export default function SSHKeysPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const [keys, setKeys] = useState(null); // null until loaded
  const [error, setError] = useState(null);
  const [addOpen, setAddOpen] = useState(false);

  const load = () => api.get('/ssh/keys').then((r) => { setKeys(r.data); setError(null); }, setError);
  useEffect(() => { load(); }, []);

  const { creating, create } = useCreateSshKey((key) => {
    toast.success(`${key.name} is ready. New VMs can get it, and the SSH button puts it on a VM that does not have it yet.`);
    load();
  });

  const copy = async (key) => {
    try { await navigator.clipboard.writeText(key.public_key.trim()); toast.success('Public key copied.'); }
    catch { toast.error('The browser did not allow copying.'); }
  };
  const download = async (key) => {
    try {
      const { data } = await api.post(`/ssh/keys/${key.id}/private-key`);
      saveText(key.name.replace(/[^\w.@-]+/g, '-'), data.privateKey);
      toast.success('Downloaded. Keep the file to yourself: whoever has it can sign in to your VMs.');
    } catch (err) {
      if (err.response?.data?.code !== 'REAUTHENTICATION_REQUIRED') toast.error(err.response?.data?.error || 'Could not download the key. Try again.');
    }
  };
  const remove = async (key) => {
    const message = `The console can no longer sign in with ${key.name}. It is not taken off your VMs.${key.created_here ? ' Unless you downloaded it, nobody has a copy.' : ''}`;
    if (!await confirm({ title: 'Delete SSH key?', message, confirmLabel: 'Delete', danger: true })) return;
    try {
      await api.delete(`/ssh/keys/${key.id}`);
      load();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not delete the key. Try again.'); }
  };

  return (
    <Layout>
      <Page
        title="SSH keys" about="The SSH console and the file browser sign in to your VMs with these, instead of a password."
        actions={<>
          <Button onClick={() => setAddOpen(true)}>Add a key you have</Button>
          <Button kind="primary" onClick={create} busy={creating}>Create a key</Button>
        </>}
      >
        <ErrorCallout error={error} fallback="Could not load your SSH keys. Reload the page." />
        {!keys ? !error && <Loading label="Loading your keys…" /> : (
          <Table
            label="SSH keys" rows={keys}
            columns={[
              { key: 'name', title: 'Name' },
              { key: 'public_key', title: 'Public key', render: (key) => (isUsableKey(key) ? <span className="block max-w-56 truncate font-mono" title={key.public_key}>{key.public_key}</span>
                // Said on the row, because the warning from when it was added is long gone.
                : <span className="block max-w-64 text-yellow-400">{NO_PUBLIC_KEY_LABEL}, so it cannot be put on a VM. {unusableKeyReason(key)}</span>) },
              { key: 'created_at', title: 'Added', render: (key) => <><When at={key.created_at} />{key.created_here && ', made here'}</> },
            ]}
            actions={(key) => <>
              {isUsableKey(key) && <Button size="small" aria-label={`Copy public key of ${key.name}`} onClick={() => copy(key)}>Copy public key</Button>}
              {key.created_here && <Button size="small" aria-label={`Download private key of ${key.name}`} onClick={() => download(key)}>Download private key</Button>}
              <Button size="small" kind="danger" aria-label={`Delete ${key.name}`} onClick={() => remove(key)}>Delete</Button>
            </>}
            empty={<Empty title="No keys yet">A key has two halves. The public one goes on your VMs, and the private one stays here, encrypted. Create one and choose it when you make a VM, or press SSH on a VM you have: the portal then offers to put it there.</Empty>}
          />
        )}
      </Page>

      {addOpen && <AddKeyModal onClose={() => setAddOpen(false)} onAdded={load} />}
    </Layout>
  );
}

function AddKeyModal({ onClose, onAdded }) {
  const [form, setForm] = useState({ name: '', privateKey: '', publicKey: '', passphrase: '' });
  const isPPK = form.privateKey.includes('PuTTY-User-Key-File');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    setError('');
    setWarning('');
    try {
      const r = await api.post('/ssh/keys', form);
      onAdded();
      // Without a usable public half it cannot be put on a VM: stay open to say so.
      if (r.data?.warning) {
        setWarning(r.data.warning);
      } else {
        onClose();
      }
    } catch (e) {
      setError(e.response?.data?.error || 'Could not add the key. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const readInto = (key) => ([file]) => { file.text().then(set(key)); };
  const typed = (key) => ({ value: form[key], onChange: (e) => set(key)(e.target.value) });

  if (warning) {
    return (
      <Modal title="Key added, but the public half is missing" onClose={onClose} actions={<Button kind="primary" onClick={onClose}>Done</Button>}>
        <Callout tone="warning">{warning}</Callout>
      </Modal>
    );
  }

  return (
    <Modal
      title="Add an SSH key" onClose={onClose} onSubmit={submit}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>Add key</Button></>}
    >
      <Field label="Name"><Input required {...typed('name')} placeholder="my laptop" autoFocus /></Field>
      <div>
        <Field label="Private key" hint="In the format of OpenSSH, PEM or PuTTY. It is kept encrypted."><Textarea mono required rows={6} {...typed('privateKey')} placeholder={'-----BEGIN OPENSSH PRIVATE KEY-----\n…'} spellCheck="false" /></Field>
        <FileButton className="mt-2" aria-label="Upload a private key file" accept=".pem,.key,.ppk,*" onFiles={readInto('privateKey')} />
      </div>
      {isPPK && (
        <Field label="Passphrase of the PuTTY key, if it has one" hint="The key is converted to the OpenSSH format."><Input type="password" {...typed('passphrase')} autoComplete="off" /></Field>
      )}
      <div>
        <Field label="Public key" optional hint="This half goes on your VMs. Without it, the portal works it out from the private key if it can."><Textarea mono rows={3} {...typed('publicKey')} placeholder="ssh-ed25519 AAAA…" spellCheck="false" /></Field>
        <FileButton className="mt-2" aria-label="Upload a public key file" onFiles={readInto('publicKey')} />
      </div>
      <ErrorCallout error={error} />
    </Modal>
  );
}
