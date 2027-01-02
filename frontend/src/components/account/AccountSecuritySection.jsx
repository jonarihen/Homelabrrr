import { useCallback, useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import api from '../../api.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { browserName } from '../../utils/browserName.js';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Input } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button, Row, Rows, Section } from '../sections.jsx';
import Status, { Tag } from '../Status.jsx';
import When from '../When.jsx';
import { SetUpAuthenticator, SwitchOffAuthenticator } from './AuthenticatorModals.jsx';
import RecentReauthDialog from './RecentReauthDialog.jsx';
import RecoveryCodes from './RecoveryCodes.jsx';

/** The second thing to sign in with, and where one is signed in. `setupOnly`: until that is set up, the rest is refused. */
export default function AccountSecuritySection({ setupOnly = false }) {
  const { user, setUser } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const [passkeys, setPasskeys] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [recovery, setRecovery] = useState({ remaining: null });
  const [newCodes, setNewCodes] = useState([]);
  const [dialog, setDialog] = useState(''); // 'on', 'off' or 'passkey'
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [reauth, setReauth] = useState(null);
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState('');

  const load = useCallback(async () => {
    try {
      const [passkeyResult, recoveryResult, sessionResult] = await Promise.all([
        api.get('/auth/passkeys'), api.get('/auth/recovery-codes'), api.get('/auth/sessions'),
      ]);
      setPasskeys(passkeyResult.data);
      setRecovery(recoveryResult.data);
      setSessions(sessionResult.data);
    } catch (err) { setError(err.response?.data?.error || 'Your passkeys and sessions could not be loaded. Reload the page to try again.'); }
  }, []);
  // Turning 2FA on makes new recovery codes and ends the other sessions.
  useEffect(() => { if (!setupOnly) load(); }, [load, setupOnly, user?.twoFactorEnabled]);

  const run = async (key, action) => {
    setBusy(key); setError('');
    try { await action(); await load(); }
    catch (err) {
      if (err.response?.data?.code === 'REAUTHENTICATION_REQUIRED') {
        setReauth({ key, action });
        setReauthError('');
        return;
      }
      setError(err.response?.data?.error || err.message || 'That did not work. Try again.');
    } finally { setBusy(''); }
  };
  const confirmReauth = async (credentials) => {
    setReauthBusy(true); setReauthError('');
    try {
      await api.post('/auth/reauthenticate', credentials);
      const pending = reauth;
      setReauth(null);
      await run(pending.key, pending.action);
      return true;
    } catch (err) {
      setReauthError(err.response?.data?.error || 'You could not be confirmed. Try again.');
      return false;
    } finally { setReauthBusy(false); }
  };

  const addPasskey = (name) => run('passkey', async () => {
    const { data: optionsJSON } = await api.post('/auth/passkeys/register/options');
    const credential = await startRegistration({ optionsJSON });
    await api.post('/auth/passkeys/register/verify', { name: name.trim() || 'Passkey', credential });
    toast.success('The passkey is added.');
  });
  const removePasskey = async (passkey) => {
    if (!await confirm({
      title: `Remove the passkey ${passkey.name}?`, message: 'You can no longer sign in with it. To use it again, add it once more.', confirmLabel: 'Remove passkey', danger: true,
    })) return;
    run(`passkey-${passkey.id}`, () => api.delete(`/auth/passkeys/${encodeURIComponent(passkey.id)}`));
  };

  const generateCodes = async () => {
    const { remaining } = recovery; // null when the count could not be loaded: ask then too
    if (remaining !== 0 && !await confirm({
      title: 'Replace your recovery codes?',
      message: `${remaining == null ? 'The codes you have now stop' : remaining === 1 ? 'Your unused code stops' : `Your ${remaining} unused codes stop`} working at once, also if you saved or printed them. You get ten new ones to save.`,
      confirmLabel: 'Replace codes',
      danger: true,
    })) return;
    run('codes', async () => {
      const { data } = await api.post('/auth/recovery-codes');
      setNewCodes(data.codes);
      setRecovery({ remaining: data.codes.length, createdAt: new Date().toISOString() });
    });
  };

  const switchedOn = (codes) => {
    setDialog(''); setNewCodes(codes);
    setUser((old) => ({ ...old, twoFactorEnabled: true, twoFactorSetupRequired: false }));
    toast.success('Two-factor authentication is on.');
  };
  const switchedOff = () => {
    setDialog('');
    setUser((old) => ({ ...old, twoFactorEnabled: false }));
    toast.success('Two-factor authentication is off.');
  };

  const on = !!user?.twoFactorEnabled;
  const others = sessions.filter((session) => !session.current);
  return <>
    <RecentReauthDialog open={!!reauth} busy={reauthBusy} error={reauthError} onCancel={() => setReauth(null)} onConfirm={confirmReauth} />
    {dialog === 'on' && <SetUpAuthenticator onClose={() => setDialog('')} onDone={switchedOn} />}
    {dialog === 'off' && <SwitchOffAuthenticator onClose={() => setDialog('')} onDone={switchedOff} />}
    {dialog === 'passkey' && <PasskeyName onClose={() => setDialog('')} onAdd={(name) => { setDialog(''); addPasskey(name); }} />}

    <Section title="Two-factor authentication" about="A second thing to sign in with, so that your password alone is not enough.">
      <ErrorCallout error={error} />
      {newCodes.length > 0 && <RecoveryCodes codes={newCodes} onSaved={() => setNewCodes([])} />}
      <Rows>
        <Row title="Authenticator app" about={on && user.require2fa ? 'Your administrator requires it, so it cannot be switched off.' : 'An app on your phone that shows a new code every 30 seconds.'}>
          <Status tone={on ? 'ok' : user?.require2fa ? 'warning' : 'off'}>{on ? 'On' : 'Off'}</Status>
          {on ? !user.require2fa && <Button onClick={() => setDialog('off')}>Switch off</Button>
            : <Button kind={newCodes.length ? 'plain' : 'primary'} onClick={() => setDialog('on')}>Set up</Button>}
        </Row>
        {!setupOnly && <>
          {passkeys.map((passkey) => (
            <Row key={passkey.id} title={<>{passkey.name} <Tag className="ml-1">Passkey</Tag></>} about={<>Added <When at={passkey.createdAt} />, {passkey.lastUsedAt ? <>last used <When at={passkey.lastUsedAt} /></> : 'never used'}</>}>
              <Button disabled={!!busy} busy={busy === `passkey-${passkey.id}`} onClick={() => removePasskey(passkey)} aria-label={`Remove passkey ${passkey.name}`}>Remove</Button>
            </Row>
          ))}
          <Row title="Passkeys and security keys" about="Use your fingerprint, your face or a key in the USB port in place of a code.">
            <Button disabled={!!busy} busy={busy === 'passkey'} onClick={() => setDialog('passkey')}>{busy === 'passkey' ? 'Waiting for your device' : 'Add passkey'}</Button>
          </Row>
          <Row title="Recovery codes" about={recovery.remaining == null ? 'Each works once if you lose your device.' : `${recovery.remaining} unused ${recovery.remaining === 1 ? 'code' : 'codes'}. Each works once if you lose your device.`}>
            <Button disabled={!!busy} busy={busy === 'codes'} onClick={generateCodes}>Generate new codes</Button>
          </Row>
        </>}
      </Rows>
    </Section>

    {!setupOnly && sessions.length > 0 && (
      <Section title="Where you are signed in" about="Sign out what you do not recognise, and change your password." actions={others.length > 0 && <Button disabled={!!busy} busy={busy === 'all-sessions'} onClick={() => run('all-sessions', () => api.delete('/auth/sessions'))}>Sign out everywhere else</Button>}>
        <Rows>
          {sessions.map((session) => (
            <Row key={session.id} title={<span title={session.userAgent}>{browserName(session.userAgent)}</span>} about={<><span className="font-mono">{session.ip || 'unknown address'}</span>, last seen <When at={session.lastSeenAt} never="some time ago" /></>}>
              {session.current ? <Status tone="ok">This device</Status>
                : <Button disabled={!!busy} busy={busy === `session-${session.id}`} onClick={() => run(`session-${session.id}`, () => api.delete(`/auth/sessions/${encodeURIComponent(session.id)}`))} aria-label={`Sign out ${browserName(session.userAgent)}, ${session.ip || 'unknown address'}`}>Sign out</Button>}
            </Row>
          ))}
        </Rows>
      </Section>
    )}
  </>;
}

function PasskeyName({ onClose, onAdd }) {
  const [name, setName] = useState('My passkey');
  return (
    <Modal title="Add a passkey" size="sm" onClose={onClose} onSubmit={() => onAdd(name)} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary">Continue</Button></>}>
      <Field label="Name" hint="So that you know later which one it is, such as the name of the device. Your browser asks for the rest."><Input value={name} maxLength={64} onChange={(event) => setName(event.target.value)} /></Field>
    </Modal>
  );
}
