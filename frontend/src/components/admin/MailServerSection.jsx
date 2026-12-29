import { useEffect, useState } from 'react';
import api from '../../api.js';
import { Button, Panel, Section } from '../sections.jsx';

const PROTON = { host: 'smtp.protonmail.ch', port: 587, security: 'starttls' };
const USUAL_PORT = { starttls: 587, tls: 465 };
const failure = (err, fallback) => err.response?.data?.error || fallback;

// The SMTP server the portal sends through.
export default function MailServerSection() {
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [password, setPassword] = useState('');
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState({ ok: '', error: '' });

  const accept = ({ data }) => {
    setSaved(data);
    setForm({ enabled: data.enabled, host: data.host, port: data.port, security: data.security, username: data.username, fromAddress: data.fromAddress, fromName: data.fromName });
    setPassword('');
  };
  useEffect(() => {
    let current = true;
    api.get('/notifications/mail').then((r) => { if (current) accept(r); }).catch((err) => { if (current) setResult({ ok: '', error: failure(err, 'Could not load the mail settings') }); });
    return () => { current = false; };
  }, []);

  const act = async (name, request, ok, fallback) => {
    setBusy(name);
    setResult({ ok: '', error: '' });
    try { const reply = await request(); setResult({ ok, error: '' }); return reply; }
    catch (err) { setResult({ ok: '', error: failure(err, fallback) }); return null; }
    finally { setBusy(''); }
  };
  const save = async (event) => {
    event.preventDefault();
    const reply = await act('save', () => api.put('/notifications/mail', { ...form, port: Number(form.port), ...(password ? { password } : {}) }), 'Saved.', 'Could not save');
    if (reply) accept(reply);
  };
  const test = () => act('test', () => api.post('/notifications/mail/test', { to: testTo.trim() }), `Sent to ${testTo.trim()}. Look in the spam folder if it does not arrive.`, 'The mail server did not answer');

  const message = <>
    {result.error && <p role="alert" className="break-words border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{result.error}</p>}
    <p role="status" className="text-xs text-green-400">{result.ok}</p>
  </>;
  if (!form) return <Section title="Mail server">{message}</Section>;

  const field = (key, label, props = {}) => (
    <label className="block text-xs text-gray-400">
      {label}
      <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} autoComplete="off" className="input mt-1.5" {...props} />
    </label>
  );
  const { queued, failed, lastError } = saved.outbox;

  return (
    <Section
      title="Mail server"
      about="Users who confirm an address get maintenance and critical alerts by mail, and can choose more."
      actions={form.host !== PROTON.host && <Button onClick={() => setForm({ ...form, ...PROTON })}>Fill in Proton Mail</Button>}
    >
      <Panel>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[2fr_1fr_1fr]">
            {field('host', 'Server', { required: true, placeholder: 'smtp.example.com' })}
            {field('port', 'Port', { required: true, type: 'number', min: 1, max: 65535 })}
            <label className="block text-xs text-gray-400">
              Encryption
              <select value={form.security} onChange={(e) => setForm({ ...form, security: e.target.value, port: USUAL_PORT[e.target.value] })} className="input mt-1.5">
                <option value="starttls">STARTTLS</option>
                <option value="tls">TLS</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {field('username', 'User name', { placeholder: 'portal@example.com' })}
            <label className="block text-xs text-gray-400">
              Password or token
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder={saved.hasPassword ? 'Saved, leave empty to keep it' : ''} className="input mt-1.5" />
            </label>
            {field('fromAddress', 'Sender address', { required: true, type: 'email', placeholder: 'portal@example.com' })}
            {field('fromName', 'Sender name')}
          </div>
          {form.host === PROTON.host && (
            <p className="text-xs text-gray-400">
              Proton Mail needs a paid plan and an address on your own domain. Create a token in Proton&apos;s settings under IMAP/SMTP. That address is the user name and the sender, and the token is the password.
            </p>
          )}
          <label className="flex items-center gap-3 text-sm text-gray-200">
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="accent-orange-600" />
            Send mail
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" kind="primary" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save'}</Button>
            {saved.host && <>
              <input type="email" aria-label="Send a test to" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com" className="input !w-56 !py-1.5 !text-xs sm:ml-4" />
              <Button onClick={test} disabled={!!busy || !testTo.trim()}>{busy === 'test' ? 'Sending…' : 'Send a test'}</Button>
            </>}
          </div>
          {message}
        </form>
      </Panel>
      {(queued > 0 || failed > 0) && (
        <p className="text-xs text-gray-400">
          {[queued > 0 && `${queued} waiting to be sent`, failed > 0 && `${failed} not delivered in the last 7 days`].filter(Boolean).join(', ')}.
          {lastError && <> Last problem: <span className="break-words text-yellow-300">{lastError}</span></>}
        </p>
      )}
    </Section>
  );
}
