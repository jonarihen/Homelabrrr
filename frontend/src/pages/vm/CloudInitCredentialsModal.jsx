import { useState, useEffect } from 'react';
import api from '../../api.js';
import Callout from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select, Textarea } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button, TextLink } from '../../components/sections.jsx';
import { Segmented } from '../../components/Tabs.jsx';

export default function CloudInitCredentialsModal({ vm, node, vmid, ciuser, onClose, onApplied }) {
  const [storedKeys, setStoredKeys] = useState([]);
  const [keyMode, setKeyMode] = useState('none'); // 'none' | 'stored' | 'paste'
  const [selectedKeyId, setSelectedKeyId] = useState('');
  const [pastedKey, setPastedKey] = useState('');
  const [password, setPassword] = useState('');
  const [reboot, setReboot] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null); // { what, rebooted, running } once applied

  useEffect(() => {
    api.get('/ssh/keys')
      .then(r => {
        const usable = (r.data || []).filter(k => k.public_key);
        setStoredKeys(usable);
      })
      .catch(() => setStoredKeys([]));
  }, []);

  const submit = async () => {
    setError('');
    const trimmedPw = password.trim();
    const wantsKey = keyMode !== 'none';
    if (!trimmedPw && !wantsKey) {
      setError('Enter a new password, choose an SSH key, or both.');
      return;
    }
    if (trimmedPw && trimmedPw.length < 12) {
      setError('The password needs at least 12 characters.');
      return;
    }
    const body = { reboot };
    if (trimmedPw) body.password = trimmedPw;
    if (keyMode === 'stored') {
      if (!selectedKeyId) { setError('Choose one of your SSH keys.'); return; }
      body.sshKeyId = selectedKeyId;
    } else if (keyMode === 'paste') {
      if (!pastedKey.trim()) { setError('Paste the public half of a key.'); return; }
      body.sshKey = pastedKey.trim();
    }

    setSubmitting(true);
    try {
      const r = await api.post(`/vms/${node}/${vmid}/cloudinit-credentials`, body);
      const bits = [];
      if (r.data?.changedPassword) bits.push('password');
      if (r.data?.changedSshKey) bits.push('SSH key');
      const what = bits.join(' and ') || 'sign-in details';
      setResult({ what, rebooted: !!r.data?.rebooted, running: vm?.status === 'running' });
      onApplied?.();
    } catch (e) {
      setError(e.response?.data?.error || 'Could not save this. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const name = vm?.name || `VM ${vmid}`;

  // The change only applies at the next boot, so say how that went before closing.
  if (result) {
    return (
      <Modal title="Password and SSH key" onClose={onClose} actions={<Button kind="primary" onClick={onClose}>Done</Button>}>
        {result.rebooted
          ? <Callout tone="ok" title="Saved">{name} is {result.running ? 'restarting' : 'starting'} with the new {result.what}.</Callout>
          : <Callout tone="warning" title="Saved, but not in use yet">{name} takes the new {result.what} at its next reboot.</Callout>}
      </Modal>
    );
  }

  return (
    <Modal
      title={`New password or SSH key for ${name}`} onClose={submitting ? () => {} : onClose} onSubmit={submit}
      actions={<><Button onClick={onClose} disabled={submitting}>Cancel</Button><Button type="submit" kind="primary" busy={submitting}>Save</Button></>}
    >
      <p className="text-[13px] text-gray-400">
        For signing in to {name}{ciuser ? <> as <span className="font-mono text-gray-100">{ciuser}</span></> : null}. Cloud-init sets them when the VM starts, so a reboot is needed. The portal does not keep the password.
      </p>

      <Field label="New password" optional hint="At least 12 characters. Empty keeps the one it has.">
        <Input type="password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" disabled={submitting} />
      </Field>

      <div>
        <p className="mb-1.5 text-xs text-gray-400">SSH key</p>
        <Segmented
          label="SSH key" value={keyMode} onChange={setKeyMode}
          options={[{ value: 'none', label: 'Keep' }, { value: 'stored', label: 'One of mine' }, { value: 'paste', label: 'Paste one' }]}
        />
      </div>
      {keyMode === 'stored' && (storedKeys.length === 0 ? (
        <Callout>You have no key with a public half. <TextLink to="/ssh-keys">Create or add one</TextLink>, or paste a key.</Callout>
      ) : (
        <Field label="Key">
          <Select value={selectedKeyId} onChange={(e) => setSelectedKeyId(e.target.value)} disabled={submitting}>
            <option value="">Choose a key…</option>
            {storedKeys.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </Select>
        </Field>
      ))}
      {keyMode === 'paste' && (
        <Field label="Public key">
          <Textarea mono rows={3} value={pastedKey} onChange={(e) => setPastedKey(e.target.value)} placeholder="ssh-ed25519 AAAA… user@host" disabled={submitting} />
        </Field>
      )}
      {keyMode !== 'none' && <p className="text-xs text-gray-400">It takes the place of the keys that cloud-init put on the VM before.</p>}

      <Checkbox label={vm?.status === 'running' ? 'Reboot now to apply' : 'Start the VM now to apply'} checked={reboot} onChange={(e) => setReboot(e.target.checked)} disabled={submitting} />
      <ErrorCallout error={error} />
    </Modal>
  );
}
