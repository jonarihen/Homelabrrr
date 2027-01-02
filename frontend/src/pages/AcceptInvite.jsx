import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../api.js';
import AuthScreen from '../components/AuthScreen.jsx';
import ErrorCallout from '../components/ErrorCallout.jsx';
import Field, { Input } from '../components/Field.jsx';
import { Button, Fact } from '../components/sections.jsx';
import When from '../components/When.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';

const names = (list) => list?.map((item) => item.name).join(', ');

export default function AcceptInvite() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { setUser } = useAuth();

  const [invite, setInvite] = useState(null);
  const [invalid, setInvalid] = useState(''); // why the link cannot be used
  const [form, setForm] = useState({ username: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  useEffect(() => {
    let cancelled = false;
    api.get(`/auth/invite/${encodeURIComponent(token)}`)
      .then((r) => { if (!cancelled) { setInvite(r.data); setForm((f) => ({ ...f, username: f.username || r.data.preset?.username || '' })); } })
      .catch((e) => { if (!cancelled) setInvalid(e.response?.data?.error || 'This invite is not valid.'); });
    return () => { cancelled = true; };
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.password.length < 12) { setError('The password needs at least 12 characters.'); return; }
    if (form.password !== form.confirm) { setError('The two passwords are not the same.'); return; }
    setBusy(true);
    try {
      const r = await api.post(`/auth/invite/${encodeURIComponent(token)}`, { username: form.username, password: form.password });
      setUser(r.data);
      navigate(r.data.twoFactorSetupRequired ? '/account' : '/welcome', { replace: true });
    } catch (err) {
      const message = err.response?.data?.error;
      // The invite was used, or ran out, while this page was open.
      if ([404, 410].includes(err.response?.status)) setInvalid(message || 'This invite is no longer valid.');
      else setError(message || 'Your account could not be created. Try again.');
      setBusy(false);
    }
  };

  if (invalid) {
    return (
      <AuthScreen title="This invite does not work">
        <div className="space-y-4">
          <ErrorCallout error={invalid} />
          <p className="text-[13px] text-gray-400">Invite links work once, and only for some time. Ask the administrator who invited you for a new one. If you already have an account, sign in.</p>
          <Button kind="primary" className="w-full" onClick={() => navigate('/login', { replace: true })}>Go to sign-in</Button>
        </div>
      </AuthScreen>
    );
  }
  if (!invite) return <AuthScreen title="You are invited"><p role="status" className="text-sm text-gray-400">Checking the invite…</p></AuthScreen>;

  const { role, isAdmin, grantedPermissions, vlans, vms, quotas = {} } = invite.preset || {};
  const limits = [
    quotas?.maxCores != null && `${quotas.maxCores} ${quotas.maxCores === 1 ? 'core' : 'cores'}`,
    quotas?.maxMemoryGb != null && `${quotas.maxMemoryGb} GB memory`,
    quotas?.maxStorageGb != null && `${quotas.maxStorageGb} GB storage`,
  ].filter(Boolean).join(', ');
  return (
    <AuthScreen title="You are invited" about="Choose a name and a password, and you are in.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username"><Input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={form.username} onChange={set('username')} required autoFocus /></Field>
        <Field label="Password" hint="At least 12 characters."><Input name="new-password" type="password" minLength={12} autoComplete="new-password" value={form.password} onChange={set('password')} required /></Field>
        <Field label="The same password again"><Input name="confirm-password" type="password" minLength={12} autoComplete="new-password" value={form.confirm} onChange={set('confirm')} required /></Field>
        {invite.requires2fa && <p className="text-xs text-gray-400">After that you set up two-factor authentication, which your account needs.</p>}
        <ErrorCallout error={error} />
        <Button type="submit" kind="primary" busy={busy} className="w-full">Create account</Button>
        <dl className="border-t border-gray-800 pt-2">
          <Fact label="Role">{isAdmin ? 'Administrator' : role?.name || 'Member'}</Fact>
          <Fact label="Permissions">{grantedPermissions?.length > 0 && grantedPermissions.length}</Fact>
          <Fact label={vms?.length === 1 ? 'VM' : 'VMs'}>{names(vms)}</Fact>
          <Fact label={vlans?.length === 1 ? 'Network' : 'Networks'}>{names(vlans)}</Fact>
          <Fact label="Limits">{limits}</Fact>
          <Fact label="The link works until">{invite.expiresAt && <When exact at={invite.expiresAt} />}</Fact>
        </dl>
      </form>
    </AuthScreen>
  );
}
