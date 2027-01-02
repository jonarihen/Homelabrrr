import { useState, useEffect } from 'react';
import Layout from '../components/Layout.jsx';
import Modal from '../components/Modal.jsx';
import useDocumentTitle from '../hooks/useDocumentTitle.js';
import useCreateSshKey from '../hooks/useCreateSshKey.js';
import api from '../api.js';
import { isUsableKey, unusableKeyReason, NO_PUBLIC_KEY_LABEL } from '../utils/cloudInitCredentials.js';
import { saveText } from '../utils/sshKeys.js';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Field from '../components/Field.jsx';
import { Button, Panel, Row, Rows } from '../components/sections.jsx';

const date = (value) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function SSHKeysPage() {
  const confirm = useConfirm();
  const toast = useToast();
  useDocumentTitle('SSH keys');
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
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:px-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-gray-100">SSH keys</h1>
            <p className="mt-1 max-w-2xl text-sm text-gray-300">The SSH console and the file browser sign in to your VMs with these, instead of a password.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAddOpen(true)}>Add a key you have</Button>
            <Button kind="primary" onClick={create} disabled={creating}>{creating ? 'Creating…' : 'Create a key'}</Button>
          </div>
        </header>

        {error && <ErrorCallout error={error} fallback="Could not load your SSH keys. Reload the page." />}
        {!keys && !error && <div role="status" aria-label="Loading" className="h-32 animate-pulse border border-gray-800 bg-gray-900" />}
        {keys?.length === 0 && (
          <Panel title="No keys yet">
            <p className="max-w-2xl text-sm text-gray-300">A key has two halves. The public one goes on your VMs, and the private one stays here, encrypted. Create one and choose it when you make a VM, or press SSH on a VM you have: the portal then offers to put it there.</p>
          </Panel>
        )}
        {keys?.length > 0 && (
          <Rows>
            {keys.map((key) => (
              <Row key={key.id} title={<span className="break-words">{key.name}</span>} about={<>
                {isUsableKey(key) ? <span className="block truncate font-mono" title={key.public_key}>{key.public_key}</span>
                  // Said on the row, because the warning from when it was added is long gone.
                  : <span className="block text-yellow-500">{NO_PUBLIC_KEY_LABEL}, so it cannot be put on a VM. {unusableKeyReason(key)}</span>}
                <span className="mt-0.5 block">{key.created_here ? 'Created here' : 'Added'} on {date(key.created_at)}</span>
              </>}>
                {isUsableKey(key) && <Button onClick={() => copy(key)}>Copy public key</Button>}
                {key.created_here && <Button onClick={() => download(key)}>Download private key</Button>}
                <Button kind="danger" aria-label={`Delete ${key.name}`} onClick={() => remove(key)}>Delete</Button>
              </Row>
            ))}
          </Rows>
        )}

        {addOpen && <AddKeyModal onClose={() => setAddOpen(false)} onAdded={load} />}
      </div>
    </Layout>
  );
}

function AddKeyModal({ onClose, onAdded }) {
  const [form, setForm] = useState({ name: '', privateKey: '', publicKey: '', passphrase: '' });
  const isPPK = form.privateKey.includes('PuTTY-User-Key-File');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setWarning('');
    try {
      const r = await api.post('/ssh/keys', form);
      onAdded();
      // If the key has no usable public key, keep the dialog open to tell the
      // user it won't work for cloud-init provisioning; otherwise we're done.
      if (r.data?.warning) {
        setWarning(r.data.warning);
      } else {
        onClose();
      }
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to add key');
    } finally {
      setSaving(false);
    }
  };

  if (warning) {
    return (
      <Modal title="Key added, but the public half is missing" onClose={onClose} size="md">
        <div className="p-5 space-y-4">
          <div className="flex gap-3 text-sm text-amber-300 bg-amber-900/20 border border-amber-800/40 rounded-lg p-3">
            <svg className="w-5 h-5 flex-shrink-0 text-amber-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
            </svg>
            <p>{warning}</p>
          </div>
          <button onClick={onClose} className={btnCls}>Done</button>
        </div>
      </Modal>
    );
  }

  const handleFileUpload = (field) => (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setForm(f => ({ ...f, [field]: reader.result }));
    reader.readAsText(file);
  };

  return (
    <Modal title="Add an SSH key" onClose={onClose} size="md">
      <form onSubmit={submit} className="p-5 space-y-4">
        <Field label="Name">
          <input
            type="text"
            required
            value={form.name}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            className="input"
            placeholder="my-server-key"
            autoFocus
          />
        </Field>

        <Field label="Private key (OpenSSH, PEM or PuTTY)">
          <textarea
            required
            value={form.privateKey}
            onChange={e => setForm(f => ({ ...f, privateKey: e.target.value }))}
            className={`input font-mono text-xs h-32 resize-none`}
            placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;…"
          />
          <label className={uploadCls}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
            </svg>
            Upload file
            <input type="file" aria-label="Upload a private key file" className="sr-only" accept=".pem,.key,.ppk,*" onChange={handleFileUpload('privateKey')} />
          </label>
        </Field>

        {isPPK && (
          <Field label="Passphrase of the PuTTY key, if it has one">
            <input
              type="password"
              value={form.passphrase}
              onChange={e => setForm(f => ({ ...f, passphrase: e.target.value }))}
              className="input"
              placeholder="Leave empty if the key is not encrypted"
            />
            <p className="text-xs text-gray-500 mt-1">PuTTY keys are converted to the OpenSSH format.</p>
          </Field>
        )}

        <Field label="Public key">
          <p className="text-xs text-gray-500 -mt-1 mb-1.5">
            This half goes on your VMs. Leave it empty and the portal works it out from the private key if it can.
          </p>
          <textarea
            value={form.publicKey}
            onChange={e => setForm(f => ({ ...f, publicKey: e.target.value }))}
            className={`input font-mono text-xs h-16 resize-none`}
            placeholder="ssh-ed25519 AAAA…"
          />
          <label className={uploadCls}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
            </svg>
            Upload file
            <input type="file" aria-label="Upload a public key file" className="sr-only" onChange={handleFileUpload('publicKey')} />
          </label>
        </Field>

        {error && <p role="alert" className="text-xs text-red-400 bg-red-900/20 rounded p-2">{error}</p>}
        <button type="submit" disabled={saving} className={btnCls}>
          {saving ? 'Adding…' : 'Add key'}
        </button>
      </form>
    </Modal>
  );
}

// The field itself is hidden from view only, so Tab finds it; the label shows the focus.
const uploadCls = 'relative mt-1.5 inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 cursor-pointer transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-orange-600';
const btnCls = 'w-full btn-primary rounded-lg py-2.5 text-sm font-medium';
