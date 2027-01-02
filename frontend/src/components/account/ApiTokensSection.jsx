import { useCallback, useEffect, useState } from 'react';
import api from '../../api.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import Callout, { Empty, Loading } from '../Callout.jsx';
import CopyLine from '../CopyLine.jsx';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button, Section } from '../sections.jsx';
import { Tag } from '../Status.jsx';
import Table from '../Table.jsx';
import When from '../When.jsx';
import ApiGuide, { SCOPE_LABELS, tryIt } from './ApiGuide.jsx';

const EXPIRY = { '': 'Never', 7: 'In 7 days', 30: 'In 30 days', 90: 'In 90 days', 365: 'In a year' };
const EXPIRY_ORDER = ['', '7', '30', '90', '365'];

/** Keys for scripts: which there are, a new one, and what one can do with it. */
export default function ApiTokensSection() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const [tokens, setTokens] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState(null); // { token, scopes }, with the plain text, shown once
  const scopes = Object.keys(SCOPE_LABELS).filter((scope) => scope !== 'admin' || user?.isAdmin);

  const load = useCallback(() => api.get('/auth/tokens').then(({ data }) => { setTokens(data); setError(null); }).catch(setError), []);
  useEffect(() => { load(); }, [load]);

  const revoke = async (token) => {
    if (!await confirm({ title: 'Revoke token', message: `Revoke “${token.name}”? Scripts that use it lose access at once.`, confirmLabel: 'Revoke', danger: true })) return;
    try {
      await api.delete(`/auth/tokens/${token.id}`);
      toast.success('The token is revoked.');
      load();
    } catch (e) { toast.error(e.response?.data?.error || 'The token could not be revoked. Try again.'); }
  };

  const columns = [
    { key: 'name', title: 'Name', render: (token) => <span className="flex flex-wrap items-center gap-2">{token.name}{token.expired && <Tag tone="danger">Expired</Tag>}</span> },
    { key: 'scopes', title: 'May', render: (token) => (token.scopes || ['read']).map((scope) => SCOPE_LABELS[scope] || scope).join(', ') },
    { key: 'lastUsedAt', title: 'Last used', render: (token) => <When at={token.lastUsedAt} /> },
    { key: 'expiresAt', title: 'Expires', render: (token) => <When at={token.expiresAt} /> },
    { key: 'createdAt', title: 'Created', hideOnPhone: true, render: (token) => <When at={token.createdAt} /> },
  ];

  return <>
    <Section
      title="API tokens" about="For scripts that use the portal as you. A token can never do more than you can."
      actions={<Button kind="primary" onClick={() => setCreating(true)}>New token</Button>}
    >
      {fresh && (
        <Callout tone="ok" title="Copy your new token now. It is not shown again." role="status">
          <div className="mt-2 space-y-3">
            <CopyLine text={fresh.token} label="Copy the token" />
            <p>Try it in a terminal. This lists your VMs:</p>
            <CopyLine text={tryIt(fresh.token)} label="Copy the command" />
            <Button onClick={() => setFresh(null)}>I have saved it, close this</Button>
          </div>
        </Callout>
      )}
      <ErrorCallout error={error} fallback="Your tokens could not be loaded. Reload the page to try again." />
      {!tokens ? !error && <Loading rows={2} /> : (
        <Table
          label="API tokens" columns={columns} rows={tokens} empty={!fresh && <Empty title="No tokens yet">Make one for a script, or for a program that should see your VMs.</Empty>}
          actions={(token) => <Button size="small" kind="danger" onClick={() => revoke(token)} aria-label={`Revoke ${token.name}`}>Revoke</Button>}
        />
      )}
    </Section>
    <Section title="Using the API" about={<>Send the token with every request, as <span className="font-mono text-gray-100">Authorization: Bearer &lt;token&gt;</span>.</>}>
      <ApiGuide scopes={fresh?.scopes || scopes} />
      <p className="text-xs text-gray-400">No token can change tokens, passwords or two-factor authentication.</p>
    </Section>
    {creating && <NewToken scopes={scopes} onClose={() => setCreating(false)} onCreated={(token) => { setCreating(false); setFresh(token); load(); }} />}
  </>;
}

function NewToken({ scopes, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState('');
  const [chosen, setChosen] = useState(['read']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const { data } = await api.post('/auth/tokens', { name: name.trim(), expiresInDays: expiry === '' ? null : Number(expiry), scopes: chosen });
      onCreated(data);
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Modal title="New token" onClose={onClose} onSubmit={create} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!name.trim()}>Create token</Button></>}>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <Field label="Name" hint="What it is for."><Input required maxLength={64} placeholder="backup-script" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Expires"><Select value={expiry} onChange={(e) => setExpiry(e.target.value)}>{EXPIRY_ORDER.map((value) => <option key={value} value={value}>{EXPIRY[value]}</option>)}</Select></Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-xs text-gray-400">It may</legend>
        {scopes.map((scope) => (
          <Checkbox key={scope} label={SCOPE_LABELS[scope]} checked={chosen.includes(scope)} disabled={scope === 'read'} onChange={(event) => setChosen((old) => (event.target.checked ? [...old, scope] : old.filter((other) => other !== scope)))} />
        ))}
      </fieldset>
      <ApiGuide scopes={chosen} only="calls" />
      <ErrorCallout error={error} fallback="The token could not be created. Try again." />
    </Modal>
  );
}
