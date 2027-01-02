import { useEffect, useState } from 'react';
import api from '../../api.js';
import Callout, { Loading } from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Radio, Select, Textarea } from '../../components/Field.jsx';
import Fold from '../../components/Fold.jsx';
import { Button, Fact, Row, Rows } from '../../components/sections.jsx';
import Status from '../../components/Status.jsx';
import { useConfirm, useToast } from '../../contexts/FeedbackContext.jsx';
import { localTime, modeLabel } from '../../utils/energyView.js';
import { connectionNotices, connectionStatusText, connectionStatusTone, testFailureText, tlsTrustText, writePrivilegeText } from '../../utils/hardwareView.js';
import { decodeNodeRef, displayNode } from '../../utils/nodeRef.js';
import HardwarePowerPolicy from './HardwarePowerPolicy.jsx';
import HardwareTelemetryView from './HardwareTelemetryView.jsx';

const blank = { host: '', port: 443, username: '', password: '', tlsMode: 'pinned', caCertificate: '', clearCaCertificate: false };
// iLOs almost always present a self-signed certificate, so pinning it is the default.
const tlsModeOf = (connection) => (connection.tls_fingerprint ? 'pinned' : connection.verify_tls ? 'ca' : 'insecure');
// Every node's Hardware section reloads when a connection moves between nodes.
const CHANGED_EVENT = 'hardware-connections-changed';
const NOTICE_TONES = { warn: 'warning', error: 'danger', info: 'info' };
const STATUS_TONES = { ok: 'ok', info: 'off', error: 'danger' };
const TRUST = [
  ['pinned', 'Pin this iLO’s certificate', 'Recommended, because an iLO signs its own certificate.'],
  ['ca', 'Check it against a certificate authority', 'A public one, or your own.'],
  ['insecure', 'Do not check it', 'For an emergency. The server must allow it too.'],
];
const word = (value) => (value ? String(value).charAt(0).toUpperCase() + String(value).slice(1).replaceAll('_', ' ') : 'Unknown');

// `mode="summary"` is the node row on PVE Hosts: status, read-only test,
// telemetry and power policy. `mode="config"` lives in the Edit Host dialog and
// owns the connection settings, rebind and decommission.
export default function HardwareConnection({ nodeRef, rebindTargets = [], mode = 'summary' }) {
  const confirm = useConfirm();
  const toast = useToast();
  const configMode = mode === 'config';
  const [connection, setConnection] = useState(null);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [discovery, setDiscovery] = useState(null);
  const [rebindTo, setRebindTo] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [saved, setSaved] = useState(false);
  // Nothing about the connection is shown (e.g. "not configured") until the first load settles.
  const [loadState, setLoadState] = useState('loading');
  // Certificate the iLO presented on "Fetch certificate", and whether the admin confirmed it.
  const [probe, setProbe] = useState(null);
  const [pinConfirmed, setPinConfirmed] = useState(false);
  useEffect(() => {
    const reload = () => setReloadKey((k) => k + 1);
    window.addEventListener(CHANGED_EVENT, reload);
    return () => window.removeEventListener(CHANGED_EVENT, reload);
  }, []);
  useEffect(() => {
    let live = true;
    api.get('/admin/hardware-connections').then(({ data }) => {
      if (!live) return;
      const found = data.find((x) => x.node_ref === nodeRef) || null;
      setConnection(found); setLoadState('ready');
      if (found) setForm({ host: found.target_host, port: found.target_port, username: found.username, password: '', tlsMode: tlsModeOf(found), caCertificate: '', clearCaCertificate: false });
      setProbe(null); setPinConfirmed(false);
    }).catch(() => { if (live) { setError('The iLO connection could not be loaded.'); setLoadState((state) => (state === 'ready' ? state : 'failed')); } });
    return () => { live = false; };
  }, [nodeRef, reloadKey]);
  async function save(e) {
    e.preventDefault(); setError(''); setSaved(false);
    const newPin = form.tlsMode === 'pinned' && probe && pinConfirmed ? probe.fingerprint256 : undefined;
    if (form.tlsMode === 'pinned' && !newPin && !connection?.tls_fingerprint) { setError('Fetch the iLO certificate and confirm it before saving.'); return; }
    setBusy('save');
    try {
      const payload = { ...form, tlsFingerprint: newPin, nodeRef, configVersion: connection?.config_version };
      const { data } = connection ? await api.put(`/admin/hardware-connections/${connection.id}`, payload) : await api.post('/admin/hardware-connections', payload);
      setConnection(data); setForm((v) => ({ ...v, password: '', caCertificate: '', clearCaCertificate: false })); setDiscovery(null);
      setSaved(true); window.dispatchEvent(new Event(CHANGED_EVENT));
    } catch (err) { setError(err.response?.data?.error || 'The iLO connection could not be saved. Try again.'); }
    finally { setBusy(''); }
  }
  async function fetchCertificate() {
    setBusy('certificate'); setError(''); setProbe(null); setPinConfirmed(false);
    try {
      const { data } = await api.post('/admin/hardware-connections/certificate-probe', { host: form.host, port: form.port });
      setProbe(data);
    } catch (err) { setError(testFailureText(err.response?.data).replace('Connection test failed', 'Could not read the certificate')); }
    finally { setBusy(''); }
  }
  const setTarget = (patch) => { setForm((v) => ({ ...v, ...patch })); setProbe(null); setPinConfirmed(false); };
  async function test() {
    setBusy('test'); setError(''); setDiscovery(null);
    try {
      const { data } = await api.post(`/admin/hardware-connections/${connection.id}/test`);
      setConnection(data.connection); setDiscovery(data.discovery);
      window.dispatchEvent(new Event(CHANGED_EVENT));
    } catch (err) {
      setError(testFailureText(err.response?.data));
      // The backend persisted the failed result; every view of this node shows it.
      window.dispatchEvent(new Event(CHANGED_EVENT));
    }
    finally { setBusy(''); }
  }
  async function rebind() {
    if (!rebindTo || !await confirm({ title: `Move the iLO to ${displayNode(rebindTo)}?`, message: `It belongs to ${displayNode(nodeRef)} now. Measuring and live control stay off until the connection is tested again.`, confirmLabel: 'Move the iLO' })) return;
    setBusy('rebind'); setError('');
    try {
      await api.post(`/admin/hardware-connections/${connection.id}/rebind`, { nodeRef: rebindTo, configVersion: connection.config_version });
      setConnection(null); setDiscovery(null); setForm(blank); setRebindTo('');
      toast.success('The iLO belongs to the other node now. Test it there.');
      window.dispatchEvent(new Event(CHANGED_EVENT));
    } catch (err) { setError(err.response?.data?.error || 'The iLO could not be moved. Try again.'); }
    finally { setBusy(''); }
  }
  async function disconnect() {
    if (!await confirm({ title: `Disconnect the iLO of ${displayNode(nodeRef)}?`, message: 'Measuring and live control stop, and the saved password is removed. The history is kept. The server itself is not touched.', confirmLabel: 'Disconnect iLO', danger: true })) return;
    setBusy('disconnect'); setError('');
    try { await api.delete(`/admin/hardware-connections/${connection.id}`); setConnection(null); setDiscovery(null); setForm(blank); toast.success('The iLO is disconnected.'); window.dispatchEvent(new Event(CHANGED_EVENT)); }
    catch (err) { setError(err.response?.data?.error || 'The iLO could not be disconnected. Try again.'); }
    finally { setBusy(''); }
  }
  const ready = loadState === 'ready';
  const others = rebindTargets.filter((ref) => ref !== nodeRef);
  // Two clusters may each have a node of this name.
  const nodeName = (ref) => (rebindTargets.some((other) => other !== ref && displayNode(other) === displayNode(ref)) ? `${displayNode(ref)} (host ${decodeNodeRef(ref).hostId})` : displayNode(ref));
  const text = (key) => ({ value: form[key], onChange: (event) => setForm((old) => ({ ...old, [key]: event.target.value })) });
  const status = ready && (connection ? <Status tone={STATUS_TONES[connectionStatusTone(connection.last_status)]}>{connectionStatusText(connection.last_status)}</Status> : <Status>Not configured</Status>);
  return <div className="mt-4 space-y-6 border-t border-gray-800 pt-4">
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          {!configMode && <h3 className="text-sm font-medium text-gray-100">iLO</h3>}
          {status}
          {ready && !connection && !configMode && <span className="text-xs text-gray-400">Connect it where you edit the host to measure power and change the power mode.</span>}
        </div>
        {ready && connection && <Button size="small" busy={busy === 'test'} disabled={!!busy} onClick={test}>Test iLO</Button>}
      </div>
      {loadState === 'loading' && <Loading label="Loading the iLO connection…" rows={1} />}
      <ErrorCallout error={error} />
      {loadState === 'failed' && <Button size="small" onClick={() => { setError(''); setLoadState('loading'); setReloadKey((k) => k + 1); }}>Try again</Button>}
      {ready && connectionNotices(connection).map((notice) => <Callout key={notice.text} tone={NOTICE_TONES[notice.tone]}>{notice.text}</Callout>)}
      {discovery && <Callout tone="ok" title="The iLO answered">
        Mode {modeLabel(discovery.mode.value)}, {discovery.sample.watts == null ? 'no watts reported' : `${discovery.sample.watts} W`}. Watts {word(discovery.capabilities.monitoring).toLowerCase()}, mode changes {word(discovery.capabilities.runtimeMode).toLowerCase()}, temperatures {word(discovery.capabilities.temperatures).toLowerCase()}, fans {word(discovery.capabilities.fans).toLowerCase()}, power supplies {word(discovery.capabilities.powerSupplies).toLowerCase()}.
      </Callout>}
      {ready && connection && <Fold title={`About this iLO${connection.model ? `: ${connection.model}` : ''}`}>
        <dl className="grid gap-x-8 md:grid-cols-2 md:[&>*:nth-child(2)]:border-t-0">
          <Fact label="Model">{connection.model || 'Unknown'}</Fact>
          <Fact label="Generation">{connection.generation || 'Unknown'}</Fact>
          <Fact label="Firmware">{connection.firmware || 'Unknown'}</Fact>
          <Fact label="Last test">{connection.last_test_at ? localTime(connection.last_test_at) : 'Never'}</Fact>
          <Fact label="Changing the mode while it runs">{word(connection.capabilities?.runtimeMode || 'unverified')}</Fact>
          <Fact label="Right to change the mode">{writePrivilegeText(connection.capabilities)}</Fact>
          <Fact label="Certificate">{tlsTrustText(connection)}</Fact>
        </dl>
      </Fold>}
    </div>
    {!configMode && ready && connection && <HardwareTelemetryView connection={connection} onConnectionChange={setConnection} />}
    {!configMode && ready && connection && <HardwarePowerPolicy connection={connection} onConnectionChange={setConnection} />}

    {configMode && ready && <form onSubmit={save} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Management host" hint="The address of the iLO, not of the server."><Input required mono value={form.host} onChange={(event) => setTarget({ host: event.target.value })} /></Field>
        <Field label="HTTPS port"><Input required mono type="number" min="1" max="65535" value={form.port} onChange={(event) => setTarget({ port: Number(event.target.value) })} /></Field>
        <Field label="Username"><Input required autoComplete="off" {...text('username')} /></Field>
        <Field label="Password" hint={connection ? 'Leave it empty to keep the saved one. A new address, account or certificate check needs it again.' : undefined}><Input type="password" required={!connection} autoComplete="new-password" {...text('password')} /></Field>
      </div>
      <fieldset className="space-y-3">
        <legend className="mb-2 text-xs text-gray-400">How the portal knows that it is talking to this iLO</legend>
        {TRUST.map(([value, label, hint]) => <Radio key={value} name={`tls-${nodeRef}`} value={value} label={label} hint={hint} checked={form.tlsMode === value} onChange={() => setForm((old) => ({ ...old, tlsMode: value }))} />)}
      </fieldset>
      {form.tlsMode === 'pinned' && <div className="space-y-3">
        <p className="text-xs text-gray-400">Only the certificate you confirm is trusted. If the iLO ever shows another one, the portal stops before it sends the password.</p>
        {connection?.tls_fingerprint && <p className="break-all font-mono text-xs text-gray-400">Pinned SHA-256: {connection.tls_fingerprint}</p>}
        <Button size="small" busy={busy === 'certificate'} disabled={!!busy || !form.host} onClick={fetchCertificate}>{connection?.tls_fingerprint ? 'Fetch current certificate' : 'Fetch certificate'}</Button>
        {probe && <Callout tone={connection?.tls_fingerprint === probe.fingerprint256 ? 'ok' : 'warning'} title={connection?.tls_fingerprint === probe.fingerprint256 ? 'This is the pinned certificate' : 'Is this the certificate of your iLO?'}>
          <p>Subject {probe.subject || 'unknown'}, issuer {probe.issuer || 'unknown'}{probe.selfSigned ? ' (self-signed)' : ''}{probe.validTo ? `, valid until ${probe.validTo}` : ''}</p>
          <p className="mt-1 break-all font-mono text-xs">SHA-256 {probe.fingerprint256}</p>
          {connection?.tls_fingerprint !== probe.fingerprint256 && <Checkbox className="mt-3" label="This is my iLO’s certificate" hint="I compared the fingerprint with the one in the iLO web interface, under Security, SSL Certificate." checked={pinConfirmed} onChange={(event) => setPinConfirmed(event.target.checked)} />}
        </Callout>}
      </div>}
      {form.tlsMode === 'ca' && <div className="space-y-3">
        <Field label="Certificate of your own authority (PEM)" optional hint={connection?.has_ca_certificate ? 'Leave it empty to keep the saved one.' : 'Without one, the public authorities are used.'}><Textarea mono rows={5} {...text('caCertificate')} /></Field>
        {connection?.has_ca_certificate && <Checkbox label="Remove the saved certificate" checked={form.clearCaCertificate} onChange={(event) => setForm((old) => ({ ...old, clearCaCertificate: event.target.checked, caCertificate: event.target.checked ? '' : old.caCertificate }))} />}
      </div>}
      {form.tlsMode === 'insecure' && <Callout role="alert" tone="danger" title="Anyone in between can pose as this iLO and get its password">Pinning the certificate is safer and needs no setting on the server.</Callout>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" busy={busy === 'save'} disabled={!!busy}>{connection ? 'Save iLO changes' : 'Add iLO connection'}</Button>
        {saved && <p role="status" className="text-xs text-green-400">Saved. Test the iLO to measure and control again.</p>}
      </div>
    </form>}

    {configMode && ready && connection && <Rows>
      {others.length > 0 && <Row title="Move to another node" about="When the node was renamed, or the server moved. Keeps the history.">
        <Select aria-label="Node the iLO moves to" className="w-auto min-w-40" value={rebindTo} onChange={(event) => setRebindTo(event.target.value)}>
          <option value="">Choose a node</option>
          {others.map((ref) => <option key={ref} value={ref}>{nodeName(ref)}</option>)}
        </Select>
        <Button size="small" busy={busy === 'rebind'} disabled={!!busy || !rebindTo} onClick={rebind}>Move</Button>
      </Row>}
      <Row title="Disconnect this iLO" about="Stops measuring and live control. The history is kept."><Button size="small" kind="danger" busy={busy === 'disconnect'} disabled={!!busy} onClick={disconnect}>Disconnect</Button></Row>
    </Rows>}
  </div>;
}
