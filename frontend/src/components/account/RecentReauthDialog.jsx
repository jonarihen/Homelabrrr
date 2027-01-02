import { useState } from 'react';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Input } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';

/** Asks who is there before something sensitive: the password, and a code if there is an app for it. */
export default function RecentReauthDialog({ open, onConfirm, onCancel, busy = false, error = '' }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  if (!open) return null;
  const forget = () => { setPassword(''); setCode(''); };
  const submit = async () => { if (await onConfirm({ password, code })) forget(); };
  const cancel = () => { forget(); onCancel(); };
  return (
    <Modal title="Confirm your identity" size="sm" onClose={cancel} onSubmit={submit} actions={<><Button onClick={cancel}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Confirm & continue</Button></>}>
      <p className="text-sm text-gray-400">This change is sensitive, so sign in once more.</p>
      <Field label="Current password"><Input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} autoFocus /></Field>
      <Field label="6-digit code" hint="Only if you use an authenticator app."><Input mono inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" /></Field>
      <ErrorCallout error={error} />
    </Modal>
  );
}
