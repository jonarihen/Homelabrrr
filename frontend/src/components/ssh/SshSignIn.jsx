import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api.js';
import { useConsoleSettings } from '../../contexts/ConsoleSettingsContext.jsx';
import useCreateSshKey from '../../hooks/useCreateSshKey.js';
import { routeNode } from '../../utils/nodeRef.js';
import Field from '../Field.jsx';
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
    onStatus?.(error ? 'Error' : connecting || !keys ? 'Connecting...' : 'Sign in');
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
        <p role="status" className="text-sm text-gray-300">Connecting as <span className="font-mono text-gray-100">{form.username}@{form.host}</span>…</p>
        <button type="button" onClick={() => { generation.current += 1; setAuto(false); setConnecting(false); }} className="mt-3 text-xs text-gray-400 hover:text-white">Change details</button>
      </Card>
    );
  }
  if (keys.length === 0) {
    return (
      <Card vm={vm}>
        <p className="text-sm text-gray-300">SSH signs in with a key instead of a password, and you have none yet. The portal can make one and keep it for you.</p>
        {error && <p role="alert" className="mt-3 border border-red-800/40 bg-red-900/20 p-2 text-xs text-red-300">{error}</p>}
        <button type="button" onClick={create} disabled={creating} className="btn-primary mt-4 min-h-10 w-full px-3 py-2 text-sm font-medium">{creating ? 'Creating…' : 'Create a key for me'}</button>
        <Link to="/ssh-keys" className="mt-3 inline-block text-xs text-gray-400 hover:text-white pointer-coarse:py-2">Add a key you already have</Link>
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
            <Field label="User"><input value={form.username} onChange={(event) => change({ username: event.target.value })} autoComplete="off" autoCapitalize="off" spellCheck="false" required className="input font-mono" /></Field>
          </div>
          <span aria-hidden="true" className="pb-2.5 text-gray-500">@</span>
          <div className="min-w-0 flex-1">
            <Field label="Address"><input value={form.host} onChange={(event) => change({ host: event.target.value.trim() })} placeholder={looking === 'address' ? 'Looking for it…' : 'IP or host name'} autoComplete="off" autoCapitalize="off" spellCheck="false" className="input font-mono" /></Field>
          </div>
        </div>
        {others.length > 0 && (
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
            Also found:
            {others.map((candidate) => (
              <button key={`${candidate.ip}-${candidate.source}`} type="button" title={IP_SOURCES[candidate.source] || candidate.source} onClick={() => change({ host: candidate.ip })} className="border border-gray-700 bg-gray-800 px-1.5 py-0.5 font-mono text-gray-200 hover:border-gray-500">{candidate.ip}</button>
            ))}
          </p>
        )}

        <Field label="Key">
          <select value={form.keyId ?? ''} onChange={(event) => change({ keyId: Number(event.target.value), passphrase: '' })} className="input">
            {keys.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <button type="button" onClick={() => setPlacing(true)} className="block text-xs text-gray-400 hover:text-white pointer-coarse:min-h-10">Is this key not on the VM yet?</button>
        {needsPassphrase && (
          <Field label="Key passphrase">
            <input ref={passphraseRef} type="password" value={form.passphrase} onChange={(event) => change({ passphrase: event.target.value })} autoComplete="off" required className="input" />
          </Field>
        )}

        {form.newFingerprint && form.hostFingerprint && (
          <p className="break-all text-xs text-gray-400">First visit. The server's key is <span className="font-mono text-gray-300">{form.hostFingerprint}</span>. Later visits are checked against it.</p>
        )}
        {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2 text-xs text-red-300">{error}</p>}

        <button type="submit" disabled={connecting || !!looking} className="btn-primary w-full py-2 text-sm font-medium">
          {connecting ? 'Connecting…' : looking === 'key' ? 'Checking the server…' : 'Connect'}
        </button>

        <div>
          <button type="button" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)} className="text-xs text-gray-400 hover:text-white">{advanced ? 'Hide details' : 'Port and server key'}</button>
          {advanced && (
            <div className="mt-2 space-y-3 border-l border-gray-800 pl-3">
              <Field label="Port"><input type="number" min="1" max="65535" value={form.port} onChange={(event) => change({ port: Number.parseInt(event.target.value, 10) || 22 })} className="input" /></Field>
              <Field label="Server key fingerprint"><input value={form.hostFingerprint} onChange={(event) => change({ hostFingerprint: event.target.value.trim() })} placeholder="SHA256:…" className="input font-mono !text-xs" /></Field>
              <button type="button" disabled={!form.host || !!looking} onClick={() => { setError(''); readServerKey(form.host, form.port, () => true); }} className="text-xs text-orange-400 hover:text-orange-300 disabled:opacity-50">Read the key from the server again</button>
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
        <h2 className="mb-4 truncate text-base font-semibold text-gray-100">SSH to {vm.name || `VM ${vm.vmid}`}</h2>
        {children}
      </div>
    </div>
  );
}
