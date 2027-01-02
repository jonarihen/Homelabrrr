import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api.js';
import { useConsoleSettings } from '../../contexts/ConsoleSettingsContext.jsx';
import useCreateSshKey from '../../hooks/useCreateSshKey.js';
import { CONNECTING, CONNECTION_ERROR } from '../../utils/consoleStatus.js';
import { routeNode } from '../../utils/nodeRef.js';
import ErrorCallout from '../ErrorCallout.jsx';
import Field, { Input, Select } from '../Field.jsx';
import { Button, TextButton } from '../sections.jsx';
import PutKeyOnVm from './PutKeyOnVm.jsx';

const IP_SOURCES = { dhcp_reservation: 'DHCP reservation', guest_agent: 'guest agent', cloud_init: 'cloud-init', dhcp_lease: 'DHCP lease' };

// A fingerprint belongs to one host and port; changing either makes it unknown.
function retarget(form, changes) {
  const next = { ...form, ...changes };
  return next.host === form.host && next.port === form.port ? next : { ...next, hostFingerprint: '', newFingerprint: false };
}

/**
 * Sign in to a VM over SSH. With saved details and a key that needs no
 * passphrase it connects by itself; otherwise it asks only for what is missing
 * and looks up the address and server key itself.
 *
 * onConnect(token, { mintToken, keyId, passphrase, target }): `mintToken` gets a
 * fresh token with the same details, so a dropped console can reconnect. The
 * passphrase never leaves this closure except to the portal.
 *
 * `review` shows the form even when it could connect by itself. `putKey` starts
 * with getting the key onto the VM, after the VM has turned it down.
 *
 * With `onSaved` it stops once the details are stored, before connecting, and
 * hands over { keyId, passphrase, notice }. Given to another sign-in as `login`,
 * those connect without asking again.
 */
export default function SshSignIn({ vm, onConnect, onSaved, login, review = false, putKey = false, problem = '', workspaceServer, onStatus, focused = true }) {
  const { settings, loaded: settingsLoaded } = useConsoleSettings();
  const vmNode = routeNode(vm);
  const base = `${vmNode}/${vm.vmid}`;
  const [keys, setKeys] = useState(null); // null while loading
  const [form, setForm] = useState({ host: '', port: 22, username: 'root', hostFingerprint: '', newFingerprint: false, keyId: null, passphrase: '' });
  const [candidates, setCandidates] = useState([]);
  const [looking, setLooking] = useState(''); // '' | 'address' | 'key'
  // A changed server key is settled among the details, so open them for that.
  const [advanced, setAdvanced] = useState(/host key|fingerprint/i.test(problem));
  const [connecting, setConnecting] = useState(false);
  const [auto, setAuto] = useState(false);
  const [error, setError] = useState(putKey ? '' : problem);
  const [placing, setPlacing] = useState(putKey);
  const { creating, create } = useCreateSshKey((key) => { setKeys([key]); setForm((current) => ({ ...current, keyId: key.id })); setPlacing(true); });
  const generation = useRef(0);
  const passphraseRef = useRef(null);
  useEffect(() => {
    onStatus?.(error ? CONNECTION_ERROR : connecting || !keys ? CONNECTING : 'Sign in');
  }, [connecting, error, keys, onStatus]);

  const connect = useCallback(async (details, { saved = false, notice = '' } = {}) => {
    const mine = ++generation.current;
    setError('');
    setConnecting(true);
    try {
      if (!saved) {
        const { host, port, username, hostFingerprint } = details;
        await api.put(`/ssh/config/${base}`, { host, port, username, hostFingerprint });
        if (mine !== generation.current) return;
      }
      const { keyId, passphrase } = details;
      if (onSaved) { await onSaved({ keyId, passphrase, notice }); return; }
      const request = async (resume) => (await api.post('/ssh/connect', { node: vmNode, vmid: vm.vmid, keyId, passphrase, workspaceServer, resume })).data;
      const { token, identity } = await request();
      // `resume` is a console that lost its connection, to go on with its shells.
      const mintToken = async (resume) => {
        const fresh = await request(resume);
        if (fresh.identity !== identity) throw new Error('The SSH login changed. Check the sign-in details.');
        return fresh.token;
      };
      if (mine !== generation.current) return;
      onConnect(token, { mintToken, keyId, passphrase, identity, notice, target: `${details.username}@${details.host}` });
    } catch (err) {
      if (mine !== generation.current) return;
      setError(err.response?.data?.error || 'Could not connect');
      setConnecting(false);
      setAuto(false);
    }
  }, [base, vmNode, vm.vmid, onConnect, onSaved, workspaceServer]);

  // Read the server's key, so its identity can be checked on every later visit.
  const readServerKey = useCallback(async (host, port, isCurrent) => {
    setLooking('key');
    try {
      const { data } = await api.post(`/ssh/config/${base}/scan-fingerprint`, { host, port });
      if (!isCurrent()) return '';
      setForm((current) => (current.host === host && current.port === port ? { ...current, hostFingerprint: data.hostFingerprint || '', newFingerprint: true } : current));
      return data.hostFingerprint || '';
    } catch (err) {
      if (isCurrent()) setError(err.response?.data?.error || 'Could not reach SSH on this address');
      return '';
    } finally {
      if (isCurrent()) setLooking('');
    }
  }, [base]);

  useEffect(() => {
    if (!settingsLoaded) return undefined;
    let current = true;
    const isCurrent = () => current;
    (async () => {
      try {
        const [keysReply, configReply] = await Promise.all([api.get('/ssh/keys'), api.get(`/ssh/config/${base}`)]);
        if (!current) return;
        const list = Array.isArray(keysReply.data) ? keysReply.data : [];
        const config = configReply.data || {};
        const key = [login?.keyId, config.keyId, settings.defaultKeyId, list[0]?.id].map((id) => list.find((item) => item.id === id)).find(Boolean);
        const details = {
          host: config.host || '', port: config.port || 22, username: config.username || 'root',
          hostFingerprint: config.hostFingerprint || '', newFingerprint: false, keyId: key?.id ?? null, passphrase: login?.passphrase || '',
        };
        setForm(details);
        setKeys(list);
        if (config.complete && key && !review && (login || (!key.encrypted && settings.autoConnect))) {
          setAuto(true);
          connect(details, { saved: true, notice: login?.notice });
          return;
        }
        if (details.host) {
          if (!details.hostFingerprint) readServerKey(details.host, details.port, isCurrent);
          return;
        }
        // Nothing saved: the portal usually knows the address already.
        setLooking('address');
        const { data } = await api.get(`/vms/${base}/detected-ips`).catch(() => ({ data: null }));
        if (!current) return;
        setLooking('');
        const found = Array.isArray(data?.candidates) ? data.candidates : [];
        setCandidates(found);
        if (!found.length) return;
        let accepted = false;
        setForm((now) => { accepted = !now.host; return accepted ? retarget(now, { host: found[0].ip }) : now; });
        readServerKey(found[0].ip, details.port, isCurrent);
      } catch (err) {
        if (!current) return;
        setKeys((now) => now ?? []);
        setError(err.response?.data?.error || 'Could not load the SSH details');
      }
    })();
    // Also drops a sign-in that is still waiting for its token.
    return () => { current = false; generation.current += 1; };
    // Runs once per VM; later settings changes must not restart a sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, settingsLoaded]);

  const key = keys?.find((item) => item.id === form.keyId);
  const needsPassphrase = !!key?.encrypted;
  useEffect(() => {
    const pane = passphraseRef.current?.closest('[data-workspace-pane]');
    if (focused && needsPassphrase && form.host && !pane?.contains(document.activeElement) && !document.querySelector('[role="dialog"]')) {
      passphraseRef.current?.focus();
    }
  }, [needsPassphrase, form.host, focused]);

  if (keys === null) return <Card vm={vm}><p role="status" className="text-sm text-gray-400">Loading…</p></Card>;
  if (auto) {
    return (
      <Card vm={vm}>
        <p role="status" className="text-sm text-gray-400">Connecting as <span className="font-mono text-gray-100">{form.username}@{form.host}</span>…</p>
        <Button className="mt-4" onClick={() => { generation.current += 1; setAuto(false); setConnecting(false); }}>Change details</Button>
      </Card>
    );
  }
  if (keys.length === 0) {
    return (
      <Card vm={vm}>
        <p className="text-sm text-gray-400">SSH signs in with a key instead of a password, and you have none yet. The portal can make one and keep it for you.</p>
        <ErrorCallout error={error} className="mt-3" />
        <Button kind="primary" onClick={create} busy={creating} className="mt-4 w-full">Create a key for me</Button>
        <Button to="/ssh-keys" className="mt-2 w-full">Add a key you already have</Button>
      </Card>
    );
  }
  if (placing && key && !connecting) {
    return (
      <Card vm={vm}>
        <PutKeyOnVm vm={vm} sshKey={key} username={form.username} host={form.host} port={form.port} onBack={() => setPlacing(false)}
          onDone={({ notice, problem: trouble = '', ...changes }) => {
            const details = { ...form, ...changes, newFingerprint: false };
            setPlacing(false);
            setForm(details);
            setError(trouble);
            if (details.hostFingerprint && !key.encrypted) connect(details, { notice });
          }} />
      </Card>
    );
  }

  const change = (changes) => setForm((current) => retarget(current, changes));
  const submit = async (event) => {
    event.preventDefault();
    let details = form;
    if (!details.host) { setError('Enter the address of the VM'); return; }
    if (!details.hostFingerprint) {
      const mine = generation.current; // moves on when the form is left
      const hostFingerprint = await readServerKey(details.host, details.port, () => true);
      if (!hostFingerprint || mine !== generation.current) return;
      details = { ...details, hostFingerprint };
    }
    connect(details);
  };
  const others = candidates.filter((candidate) => candidate.ip !== form.host);

  return (
    <Card vm={vm}>
      <form onSubmit={submit} className="space-y-3">
        <div className="flex items-end gap-2">
          <div className="w-28 shrink-0">
            <Field label="User"><Input mono value={form.username} onChange={(event) => change({ username: event.target.value })} autoComplete="off" autoCapitalize="off" spellCheck="false" required /></Field>
          </div>
          <span aria-hidden="true" className="pb-2.5 text-gray-500">@</span>
          <div className="min-w-0 flex-1">
            <Field label="Address"><Input mono value={form.host} onChange={(event) => change({ host: event.target.value.trim() })} placeholder={looking === 'address' ? 'Looking for it…' : 'IP or host name'} autoComplete="off" autoCapitalize="off" spellCheck="false" /></Field>
          </div>
        </div>
        {others.length > 0 && (
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
            Also found:
            {others.map((candidate) => (
              <button key={`${candidate.ip}-${candidate.source}`} type="button" title={IP_SOURCES[candidate.source] || candidate.source} onClick={() => change({ host: candidate.ip })} className="border border-gray-700 px-1.5 py-0.5 font-mono text-gray-100 hover:bg-gray-700 pointer-coarse:min-h-11">{candidate.ip}</button>
            ))}
          </p>
        )}

        <Field label="Key">
          <Select value={form.keyId ?? ''} onChange={(event) => change({ keyId: Number(event.target.value), passphrase: '' })}>
            {keys.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </Field>
        <TextButton onClick={() => setPlacing(true)} className="block text-xs pointer-coarse:min-h-10">Is this key not on the VM yet?</TextButton>
        {needsPassphrase && (
          <Field label="Key passphrase">
            <Input ref={passphraseRef} type="password" value={form.passphrase} onChange={(event) => change({ passphrase: event.target.value })} autoComplete="off" required />
          </Field>
        )}

        {form.newFingerprint && form.hostFingerprint && (
          <p className="break-all text-xs text-gray-400">First visit. The server's key is <span className="font-mono text-gray-100">{form.hostFingerprint}</span>. Later visits are checked against it.</p>
        )}
        <ErrorCallout error={error} />

        <Button type="submit" kind="primary" busy={connecting} disabled={!!looking} className="w-full">
          {connecting ? 'Connecting…' : looking === 'key' ? 'Checking the server…' : 'Connect'}
        </Button>

        <div>
          <TextButton aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)} className="text-xs">{advanced ? 'Hide details' : 'Port and server key'}</TextButton>
          {advanced && (
            <div className="mt-2 space-y-3 border-l border-gray-800 pl-3">
              <Field label="Port"><Input type="number" min="1" max="65535" value={form.port} onChange={(event) => change({ port: Number.parseInt(event.target.value, 10) || 22 })} /></Field>
              <Field label="Server key fingerprint"><Input mono value={form.hostFingerprint} onChange={(event) => change({ hostFingerprint: event.target.value.trim() })} placeholder="SHA256:…" /></Field>
              <Button size="small" disabled={!form.host || !!looking} onClick={() => { setError(''); readServerKey(form.host, form.port, () => true); }}>Read the key from the server again</Button>
              <p className="text-xs text-gray-400">The address is shared: port forwarding and website publishing use it too.</p>
            </div>
          )}
        </div>
      </form>
    </Card>
  );
}

function Card({ vm, children }) {
  return (
    <div className="flex h-full items-start justify-center overflow-y-auto p-4 sm:items-center">
      <div className="w-full max-w-sm border border-gray-800 bg-gray-900 p-5">
        <h2 className="mb-4 truncate text-[15px] font-semibold text-gray-100">SSH to {vm.name || `VM ${vm.vmid}`}</h2>
        {children}
      </div>
    </div>
  );
}
