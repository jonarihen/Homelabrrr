import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { startAuthentication } from '@simplewebauthn/browser';
import { useAuth } from '../contexts/AuthContext.jsx';
import api from '../api.js';
import AuthScreen from '../components/AuthScreen.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Field, { Input } from '../components/Field.jsx';
import { Button } from '../components/sections.jsx';

export default function Login() {
  const { login, verifyTwoFactor, setUser } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState('credentials');
  const [form, setForm] = useState({ username: '', password: '' });
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(''); // what is being checked
  const [methods, setMethods] = useState([]);
  const codeRef = useRef(null);

  useEffect(() => {
    if (step !== 'credentials') codeRef.current?.focus();
  }, [step]);

  const go = (next) => { setStep(next); setCode(''); setError(''); };
  // `check` signs in or throws; `wrong` is for a server that does not say why.
  const attempt = async (what, check, wrong) => {
    setError(''); setBusy(what);
    try { await check(); } catch (e) {
      setError(e.response?.data?.error || (what === 'passkey' && e.message) || wrong);
      if (what === 'code') { setCode(''); codeRef.current?.focus(); }
    } finally { setBusy(''); }
  };
  const welcome = () => navigate('/welcome', { replace: true });

  const signIn = (e) => {
    e.preventDefault();
    attempt('password', async () => {
      const result = await login(form.username, form.password);
      if (result.requiresTwoFactor) { setMethods(result.methods || ['totp']); go('totp'); }
      else if (result.twoFactorSetupRequired) navigate('/account', { replace: true });
      else welcome();
    }, 'You could not be signed in. Try again.');
  };

  const usePasskey = () => attempt('passkey', async () => {
    const { data: optionsJSON } = await api.post('/auth/passkeys/authentication/options');
    const credential = await startAuthentication({ optionsJSON });
    const { data } = await api.post('/auth/passkeys/authentication/verify', { credential });
    setUser(data);
    welcome();
  }, 'The passkey could not be checked. Try again.');

  const sendRecoveryCode = (e) => {
    e.preventDefault();
    attempt('code', async () => {
      const { data } = await api.post('/auth/verify-recovery-code', { code });
      setUser(data);
      welcome();
    }, 'This recovery code is not right.');
  };

  const sendCode = (e) => {
    e.preventDefault();
    attempt('code', async () => { await verifyTwoFactor(code); welcome(); }, 'This code is not right.');
  };

  if (step === 'credentials') {
    return (
      <AuthScreen title="Sign in">
        <form onSubmit={signIn} className="space-y-4">
          <Field label="Username"><Input id="login-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} required autoFocus /></Field>
          <Field label="Password"><Input id="login-password" name="password" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required /></Field>
          <ErrorCallout error={error} />
          <Button type="submit" kind="primary" busy={busy === 'password'} className="w-full">Sign in</Button>
        </form>
      </AuthScreen>
    );
  }

  const recovery = methods.includes('recovery');
  if (step === 'recovery') {
    return (
      <AuthScreen title="Use a recovery code" about="Each of your codes works once.">
        <form onSubmit={sendRecoveryCode} className="space-y-4">
          <Field label="Recovery code"><Input mono ref={codeRef} value={code} onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 19))} autoComplete="one-time-code" placeholder="ABCD-EF12-3456-7890" required /></Field>
          <ErrorCallout error={error} />
          <Button type="submit" kind="primary" busy={busy === 'code'} disabled={code.length < 16} className="w-full">Sign in</Button>
          <Button kind="quiet" className="w-full" onClick={() => go('totp')}>Back</Button>
        </form>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title="Confirm that it is you" about="Your account has two-factor authentication.">
      <form onSubmit={sendCode} className="space-y-4">
        {/* So that a password manager knows whose code it is, and can offer to save the password. */}
        <Input type="hidden" name="username" autoComplete="username" value={form.username} />
        <Input type="hidden" name="password" autoComplete="current-password" value={form.password} />
        {/* No maxLength: it would cut a pasted "123 456" before the space is taken out. */}
        <Field label="6-digit code from your authenticator app">
          <Input mono ref={codeRef} id="otp-code" name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" required />
        </Field>
        <ErrorCallout error={error} />
        <Button type="submit" kind="primary" busy={busy === 'code'} disabled={code.length !== 6 || !!busy} className="w-full">Sign in</Button>
        {methods.includes('passkey') && <Button className="w-full" busy={busy === 'passkey'} disabled={!!busy} onClick={usePasskey}>Use a passkey or security key</Button>}
        <div className="border-t border-gray-800 pt-3 text-xs text-gray-400">
          <p>Lost your device? {recovery ? 'Use one of your recovery codes, or ask' : 'Ask'} an administrator to reset your two-factor authentication.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {recovery && <Button size="small" onClick={() => go('recovery')}>Use a recovery code</Button>}
            <Button size="small" kind="quiet" onClick={() => go('credentials')}>Back to sign-in</Button>
          </div>
        </div>
      </form>
    </AuthScreen>
  );
}
