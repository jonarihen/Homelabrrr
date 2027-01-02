import { useEffect, useState } from 'react';
import api from '../../api.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { Loading } from '../Callout.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Input, Switch } from '../Field.jsx';
import AskButton from '../requests/AskButton.jsx';
import { Button, Panel, Row, Rows, Section, TextLink } from '../sections.jsx';

const failure = (err, fallback) => err.response?.data?.error || fallback;

export default function NotificationsSection() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api.get('/notifications/preferences')
      .then((r) => { if (current) setData(r.data); })
      .catch((err) => { if (current) setError(failure(err, 'Could not load your notification settings')); });
    return () => { current = false; };
  }, []);

  const save = async (changes) => {
    setError('');
    try { setData((await api.put('/notifications/preferences', changes)).data); }
    catch (err) { setError(failure(err, 'Could not save')); }
  };

  if (!data) return error ? <ErrorCallout error={error} /> : <Loading label="Loading your notification settings…" />;
  const { mail, topics, optOut } = data;
  const everything = topics.every(({ key }) => mail.topics[key]);

  return (
    <>
      <ErrorCallout error={error} />

      <Section title="Mail" about="Only you get these. Your address is not shown to other users.">
        {!mail.available && (
          <Panel><div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-100">Mail is not set up on this portal yet. {user?.isAdmin
            ? <TextLink to="/admin/notifications">Set up a mail server</TextLink>
            : <AskButton kind="other" wanted={{ subject: 'Mail from the portal' }}>Ask for it</AskButton>}</div></Panel>
        )}
        {(mail.available || mail.address) && <Address mail={mail} onChanged={setData} />}
        {(mail.available || mail.address) && (
          <Rows>
            {topics.map((topic) => (
              <Row key={topic.key} title={topic.label} about={topic.about}>
                <Switch aria-label={`Mail: ${topic.label}`} checked={mail.topics[topic.key]} disabled={!mail.address} onChange={(e) => save({ topics: { [topic.key]: e.target.checked } })} />
              </Row>
            ))}
            <Row about={mail.address ? 'You set the alarms themselves on the Alarms tab of each VM.' : 'These take effect once you have confirmed an address.'}>
              <Button disabled={!mail.address || everything} onClick={() => save({ topics: Object.fromEntries(topics.map(({ key }) => [key, true])) })}>Turn everything on</Button>
            </Row>
          </Rows>
        )}
      </Section>

      <Section title="Discord" about="Administrators can post portal events to Discord. Those channels are shared: everyone on the server can read them.">
        <Rows>
          <Row title="Include my VMs" about="Your deployments and backups may be mentioned there, with your user name.">
            <Switch aria-label="Discord: include my VMs" checked={!optOut} onChange={(e) => save({ optOut: !e.target.checked })} />
          </Row>
        </Rows>
      </Section>
    </>
  );
}

// An address is used only after the code sent to it was typed in here.
function Address({ mail, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const run = async (request, fallback) => {
    setBusy(true);
    setError('');
    setNote('');
    try { onChanged((await request()).data); return true; }
    catch (err) { setError(failure(err, fallback)); return false; }
    finally { setBusy(false); }
  };
  const sendCode = async (to) => { if (await run(() => api.post('/notifications/mail/address', { address: to }), 'Could not send the code')) { setCode(''); setEditing(false); setNote('Code sent.'); } };
  const confirm = async (event) => {
    event.preventDefault();
    if (await run(() => api.post('/notifications/mail/address/confirm', { code }), 'Could not confirm the address')) { setCode(''); setNote('Address confirmed.'); }
  };

  return (
    <Panel>
      {mail.pending ? (
        <form onSubmit={confirm}>
          <p className="text-sm text-gray-100">Type the code we sent to <span className="font-mono">{mail.pending}</span></p>
          <p className="mt-0.5 text-xs text-gray-400">It works for 30 minutes. {mail.address ? `Until then, mail goes to ${mail.address}.` : 'Look in the spam folder if it is not there.'}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Input mono aria-label="Code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="000000" className="w-32!" />
            <Button type="submit" kind="primary" busy={busy} disabled={code.replace(/\s/g, '').length !== 6}>Confirm</Button>
            <Button disabled={busy} onClick={() => sendCode(mail.pending)}>Send again</Button>
            <Button disabled={busy} onClick={() => run(() => api.delete('/notifications/mail/address?pending=1'), 'Could not cancel')}>Cancel</Button>
          </div>
        </form>
      ) : mail.address && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-100">Mail goes to <span className="font-mono">{mail.address}</span></p>
          <div className="flex gap-2">
            {mail.available && <Button disabled={busy} onClick={() => { setAddress(''); setNote(''); setEditing(true); }}>Change</Button>}
            <Button disabled={busy} onClick={() => run(() => api.delete('/notifications/mail/address'), 'Could not remove the address')}>Remove</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); sendCode(address); }}>
          <Field label="Your mail address"><Input type="email" required value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="email" placeholder="you@example.com" /></Field>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" kind="primary" busy={busy} disabled={!address.trim()}>Send code</Button>
            {editing && <Button onClick={() => setEditing(false)}>Cancel</Button>}
          </div>
        </form>
      )}
      <ErrorCallout error={error} className="mt-3" />
      <p role="status" className={`text-[13px] text-green-400 ${note ? 'mt-3' : ''}`}>{note}</p>
    </Panel>
  );
}
