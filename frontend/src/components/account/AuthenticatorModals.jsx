import { useEffect, useState } from 'react';
import api from '../../api.js';
import { Loading } from '../Callout.jsx';
import CopyLine from '../CopyLine.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Input } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';

// Without a maxLength, which would cut a pasted "123 456" before the space is taken out.
function CodeField({ value, onChange, label = '6-digit code from the app' }) {
  return <Field label={label}><Input mono inputMode="numeric" autoComplete="one-time-code" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" required /></Field>;
}

// `request(code)` does it and answers what `onDone` gets.
function useCode(request, onDone, wrong) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setError(''); setBusy(true);
    try { const { data } = await request(code); onDone(data); } catch (e) { setError(e.response?.data?.error || wrong); setBusy(false); }
  };
  return { code, setCode, busy, error, submit, ready: code.length === 6 };
}

/** Scan, type the code, done. `onDone` gets the recovery codes. */
export function SetUpAuthenticator({ onClose, onDone }) {
  const [secret, setSecret] = useState(null); // { qrDataUrl, secret }
  const [failed, setFailed] = useState(null);
  useEffect(() => { api.post('/auth/2fa/setup').then(({ data }) => setSecret(data)).catch(setFailed); }, []);
  const { code, setCode, busy, error, submit, ready } = useCode((value) => api.post('/auth/2fa/enable', { code: value }), (data) => onDone(data.recoveryCodes || []), 'Two-factor authentication could not be switched on. Try again.');
  return (
    <Modal title="Set up an authenticator app" size="sm" onClose={onClose} onSubmit={submit} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ready || !secret}>Switch on</Button></>}>
      <p className="text-sm text-gray-400">Scan this with an app such as Google Authenticator, Aegis or your password manager. Then type the code it shows.</p>
      <ErrorCallout error={failed} fallback="The setup could not be started. Close this and try again." />
      {secret ? <>
        <img src={secret.qrDataUrl} alt="QR code for the authenticator app" className="h-44 w-44 bg-white p-2" />
        <details>
          <summary className="w-fit cursor-pointer text-[13px] text-gray-400 hover:text-gray-100">You cannot scan it?</summary>
          <p className="mb-1.5 mt-2 text-xs text-gray-400">Type this key into the app.</p>
          <CopyLine text={secret.secret} />
        </details>
        <CodeField value={code} onChange={setCode} />
      </> : !failed && <Loading rows={2} />}
      <ErrorCallout error={error} />
    </Modal>
  );
}

export function SwitchOffAuthenticator({ onClose, onDone }) {
  const { code, setCode, busy, error, submit, ready } = useCode((value) => api.post('/auth/2fa/disable', { code: value }), onDone, 'Two-factor authentication could not be switched off. Try again.');
  return (
    <Modal title="Switch off two-factor authentication" size="sm" onClose={onClose} onSubmit={submit} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="destroy" busy={busy} disabled={!ready}>Switch off</Button></>}>
      <p className="text-sm text-gray-400">After this, your password alone is enough to sign in to your account.</p>
      <CodeField value={code} onChange={setCode} />
      <ErrorCallout error={error} />
    </Modal>
  );
}
