import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { Loading } from '../Callout.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { FieldGroup, Input } from '../Field.jsx';
import { Button, Row, Rows } from '../sections.jsx';
import Status, { Tag } from '../Status.jsx';
import When from '../When.jsx';

const why = (err) => err.response?.data?.error || 'The server did not answer. Try again.';

/** How a member signs in. Everything here takes effect at once, next to the draft in the other tabs. */
export default function MemberAccount({ user, name, pending, isAdmin, onRenamed }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [username, setUsername] = useState(name);
  const [password, setPassword] = useState('');
  const [twoFactor, setTwoFactor] = useState(!!user.twoFactorEnabled);
  const [tokensGone, setTokensGone] = useState(0); // both of the actions below delete them
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState({});

  const act = async (what, request, done) => {
    setBusy(what);
    setErrors((current) => ({ ...current, [what]: '' }));
    try {
      await request();
      toast.success(done);
      return true;
    } catch (err) {
      setErrors((current) => ({ ...current, [what]: why(err) }));
      return false;
    } finally { setBusy(''); }
  };

  const rename = async (event) => {
    event.preventDefault();
    if (pending && !await confirm({ title: 'Change the user name now?', message: `It changes at once, and the ${pending === 1 ? 'change' : `${pending} changes`} you have not saved ${pending === 1 ? 'is' : 'are'} discarded.`, confirmLabel: 'Change and discard', danger: true })) return;
    if (await act('username', () => api.put(`/admin/users/${user.id}/username`, { username }), 'User name changed.')) onRenamed();
  };
  const changePassword = async (event) => {
    event.preventDefault();
    if (await act('password', () => api.put(`/admin/users/${user.id}/password`, { password }), `${name} has a new password.`)) { setPassword(''); setTokensGone((n) => n + 1); }
  };
  const turnOffTwoFactor = async () => {
    if (!await confirm({ title: `Turn off two-factor sign-in for ${name}?`, message: 'They are signed out everywhere, and their passkeys, recovery codes and API tokens are deleted. Until they set it up again, their password alone is enough to sign in.', confirmLabel: 'Turn off', danger: true })) return;
    if (await act('twoFactor', () => api.post(`/admin/users/${user.id}/reset-2fa`), `Two-factor sign-in is off for ${name}.`)) { setTwoFactor(false); setTokensGone((n) => n + 1); }
  };

  return <>
    <p className="text-xs text-gray-400">What you do here takes effect at once.</p>
    <form onSubmit={rename}>
      <Field label="User name" error={errors.username}>
        <div className="flex gap-2">
          <Input value={username} onChange={(event) => setUsername(event.target.value)} required autoComplete="off" autoCapitalize="none" spellCheck="false" />
          <Button type="submit" className="shrink-0" busy={busy === 'username'} disabled={username === name}>Change name</Button>
        </div>
      </Field>
    </form>
    <form onSubmit={changePassword}>
      <Field label="New password" hint="At least 12 characters. They are signed out everywhere, their API tokens are deleted, and you tell them the new password yourself." error={errors.password}>
        <div className="flex gap-2">
          <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={12} autoComplete="new-password" />
          <Button type="submit" className="shrink-0" busy={busy === 'password'} disabled={!password}>Set password</Button>
        </div>
      </Field>
    </form>
    <FieldGroup title="Two-factor sign-in">
      <Rows>
        <Row title={<Status tone={twoFactor ? 'ok' : 'off'}>{twoFactor ? 'On' : 'Off'}</Status>}
          about={!twoFactor ? 'They have not set it up.' : isAdmin ? 'Turn it off when they have lost their phone.' : 'Only an administrator can turn it off for them.'}>
          {twoFactor && isAdmin && <Button kind="danger" onClick={turnOffTwoFactor} busy={busy === 'twoFactor'}>Turn off</Button>}
        </Row>
      </Rows>
      <ErrorCallout error={errors.twoFactor} />
    </FieldGroup>
    <Tokens key={tokensGone} user={user} name={name} />
  </>;
}

function Tokens({ user, name }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [tokens, setTokens] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setTokens((await api.get(`/admin/users/${user.id}/tokens`)).data); setError(''); }
    catch (err) { setError(why(err)); }
  }, [user.id]);
  useEffect(() => { load(); }, [load]);

  const revoke = async (token) => {
    if (!await confirm({ title: `Revoke ${token.name}?`, message: `It belongs to ${name}. Every script that uses it loses access at once.`, confirmLabel: 'Revoke', danger: true })) return;
    try {
      await api.delete(`/admin/tokens/${token.id}`);
      toast.success(`Revoked ${token.name}.`);
      load();
    } catch (err) { setError(why(err)); }
  };

  return (
    <FieldGroup title="API tokens" about="Made by them for their own scripts.">
      <ErrorCallout error={error} />
      {!tokens && !error && <Loading label="Loading the API tokens…" rows={1} />}
      {tokens?.length === 0 && <p className="text-[13px] text-gray-400">They have none.</p>}
      {tokens?.length > 0 && (
        <Rows>
          {tokens.map((token) => (
            <Row key={token.id} title={<><span className="font-mono">{token.name}</span>{token.expired && <Tag className="ml-2">expired</Tag>}</>}
              about={<>Made <When at={token.createdAt} />, last used <When at={token.lastUsedAt} never="never" />, {token.expired ? 'expired' : 'expires'} <When at={token.expiresAt} never="never" /></>}>
              <Button size="small" kind="danger" onClick={() => revoke(token)} aria-label={`Revoke ${token.name}`}>Revoke</Button>
            </Row>
          ))}
        </Rows>
      )}
    </FieldGroup>
  );
}
