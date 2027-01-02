import { useEffect, useState } from 'react';
import api from '../../api.js';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import Callout, { Loading } from '../Callout.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../Field.jsx';
import { Button, Panel, Row, Rows, Section } from '../sections.jsx';

const PROTON = { host: 'smtp.protonmail.ch', port: 587, security: 'starttls' };
const USUAL_PORT = { starttls: 587, tls: 465 };

/** The SMTP server the portal sends through. */
export default function MailServerSection() {
  const toast = useToast();
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [password, setPassword] = useState('');
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState({});

  const accept = (data) => {
    setSaved(data);
    setForm({ enabled: data.enabled, host: data.host, port: data.port, security: data.security, username: data.username, fromAddress: data.fromAddress, fromName: data.fromName });
    setPassword('');
  };
  useEffect(() => {
    let current = true;
    api.get('/notifications/mail').then(({ data }) => { if (current) accept(data); }, (err) => { if (current) setErrors({ load: err }); });
    return () => { current = false; };
  }, []);

  const act = async (what, request, done) => {
    setBusy(what);
    setErrors({});
    try { const { data } = await request(); toast.success(done); return data; }
    catch (err) { setErrors({ [what]: err }); return null; }
    finally { setBusy(''); }
  };
  const save = async (event) => {
    event.preventDefault();
    const data = await act('save', () => api.put('/notifications/mail', { ...form, port: Number(form.port), ...(password ? { password } : {}) }), 'Mail server saved.');
    if (data) accept(data);
  };
  const test = (event) => {
    event.preventDefault();
    const to = testTo.trim();
    act('test', () => api.post('/notifications/mail/test', { to }), `Sent to ${to}. Look in the spam folder if it does not arrive.`);
  };

  const input = (key, props) => <Input value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} autoComplete="off" {...props} />;
  const { queued = 0, failed = 0, lastError } = saved?.outbox || {};

  return (
    <Section
      title="Mail server" about="Members who confirm an address get maintenance and critical alerts by mail, and can choose more."
      actions={form && form.host !== PROTON.host && <Button onClick={() => setForm({ ...form, ...PROTON })}>Fill in Proton Mail</Button>}
    >
      <ErrorCallout error={errors.load} fallback="The mail settings could not be loaded." />
      {!form && !errors.load && <Loading label="Loading the mail settings…" rows={4} />}
      {(queued > 0 || failed > 0) && (
        <Callout tone={failed > 0 ? 'warning' : 'info'} title={`${[queued > 0 && `${queued} waiting to be sent`, failed > 0 && `${failed} not delivered in the last 7 days`].filter(Boolean).join(', ')}.`}>
          {lastError && `Last problem: ${lastError}`}
        </Callout>
      )}
      {form && (
        <Panel>
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
              <Field label="Server">{input('host', { required: true, mono: true, placeholder: 'smtp.example.com' })}</Field>
              <Field label="Port">{input('port', { required: true, type: 'number', min: 1, max: 65535 })}</Field>
              <Field label="Encryption">
                <Select value={form.security} onChange={(event) => setForm({ ...form, security: event.target.value, port: USUAL_PORT[event.target.value] })}>
                  <option value="starttls">STARTTLS</option>
                  <option value="tls">TLS</option>
                </Select>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="User name">{input('username', { placeholder: 'portal@example.com' })}</Field>
              <Field label="Password or token"><Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" placeholder={saved.hasPassword ? 'Saved, leave empty to keep it' : ''} /></Field>
              <Field label="Sender address">{input('fromAddress', { required: true, type: 'email', placeholder: 'portal@example.com' })}</Field>
              <Field label="Sender name">{input('fromName')}</Field>
            </div>
            {form.host === PROTON.host && (
              <p className="text-xs text-gray-400">
                Proton Mail needs a paid plan and an address on your own domain. Create a token in Proton&apos;s settings under IMAP/SMTP. That address is the user name and the sender, and the token is the password.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <Checkbox checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} label="Send mail" />
              <Button type="submit" kind="primary" busy={busy === 'save'} disabled={!!busy}>Save</Button>
            </div>
            <ErrorCallout error={errors.save} fallback="The mail server could not be saved." />
          </form>
        </Panel>
      )}
      {saved?.host && <>
        <Rows>
          <Row title="Try it" about="With the settings as they are saved.">
            <form onSubmit={test} className="flex flex-wrap gap-2">
              <Input type="email" aria-label="Send a test to" value={testTo} onChange={(event) => setTestTo(event.target.value)} placeholder="you@example.com" className="min-w-0 flex-1 sm:w-60" />
              <Button type="submit" busy={busy === 'test'} disabled={!!busy || !testTo.trim()}>Send a test</Button>
            </form>
          </Row>
        </Rows>
        <ErrorCallout error={errors.test} fallback="The mail server did not answer." />
      </>}
    </Section>
  );
}
