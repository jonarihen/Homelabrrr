import { useId, useRef, useState } from 'react';
import api from '../../../api.js';
import Callout from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Checkbox, FieldGroup, Input, Select, Textarea } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button, Fact } from '../../../components/sections.jsx';
import Status from '../../../components/Status.jsx';
import Tabs from '../../../components/Tabs.jsx';
import { day } from '../../../utils/dates.js';
import HardwareConnection from '../HardwareConnection.jsx';

const NEW = { name: '', host: '', port: 8006, tokenId: '', tokenSecret: '', verifyTls: true, sshHost: '', sshPort: 22, sshUser: 'root', sshAuthType: 'key', sshSecret: '', hasSsh: false };
const formOf = (host) => ({
  name: host.name, host: host.host, port: host.port, tokenId: host.token_id, tokenSecret: '', verifyTls: host.verify_tls !== false,
  sshHost: host.ssh_host || '', sshPort: host.ssh_port || 22, sshUser: host.ssh_user || 'root',
  sshAuthType: host.ssh_auth_type || 'key', sshSecret: '', hasSsh: !!host.has_ssh,
});

const Fingerprint = ({ value, old = false }) => <p className={`break-all font-mono text-xs ${old ? 'text-gray-500 line-through' : 'text-gray-100'}`}>SHA-256 {value}</p>;

/**
 * Adds a Proxmox host, or changes one. `nodes` are the machines of this host and
 * `rebindTargets` those of every host, for the iLO of each.
 */
export default function HostModal({ host = null, nodes = [], rebindTargets = [], onClose, onSaved }) {
  const formId = useId();
  const [tab, setTab] = useState('connection');
  const [form, setForm] = useState(() => (host ? formOf(host) : NEW));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(''); // 'certificate', 'test' or 'save'
  // Certificate pinning: the stored pin, a freshly fetched certificate the
  // admin may confirm, and an explicit "remove pin".
  const currentPin = host?.tls_fingerprint || null;
  const [probe, setProbe] = useState(null);
  const [pinConfirmed, setPinConfirmed] = useState(false);
  const [clearPin, setClearPin] = useState(false);
  const [testResult, setTestResult] = useState(null);
  // Bumped whenever the address changes: an answer about the old one must not
  // offer its certificate for the new one.
  const probeGeneration = useRef(0);

  const set = (patch) => setForm((old) => ({ ...old, ...patch }));
  const text = (key) => ({ value: form[key], onChange: (event) => set({ [key]: event.target.value }) });
  const setTarget = (patch) => { set(patch); setProbe(null); setPinConfirmed(false); setTestResult(null); probeGeneration.current += 1; };
  // The pin to save or test with: a confirmed new certificate, an explicit
  // removal, or else whatever is stored.
  const pinValue = () => (probe && pinConfirmed ? probe.fingerprint256 : clearPin ? null : currentPin);
  // A result only describes the inputs it was run with; editing any of them hides it.
  const testInputs = () => JSON.stringify([form, pinValue()]);
  const shownResult = testResult?.testedFor === testInputs() ? testResult : null;

  const fetchCertificate = async () => {
    setBusy('certificate'); setError(''); setProbe(null); setPinConfirmed(false);
    const generation = probeGeneration.current;
    try {
      const { data } = await api.post('/admin/pve-hosts/certificate-probe', { host: form.host, port: form.port });
      if (generation === probeGeneration.current) setProbe(data);
    } catch (err) {
      if (generation === probeGeneration.current) setError(err.response?.data?.error || 'Could not read the certificate of this host. Check the address and the port.');
    } finally { setBusy(''); }
  };

  const testConnection = async () => {
    setBusy('test'); setError(''); setTestResult(null);
    const testedFor = testInputs();
    try {
      const { data } = await api.post('/admin/pve-hosts/test', { ...form, id: host?.id ?? null, tlsFingerprint: pinValue() });
      setTestResult({ ...data, testedFor });
    } catch (err) {
      setTestResult({ ok: false, error: err.response?.data?.error || 'The test did not work. Try again.', testedFor });
    } finally { setBusy(''); }
  };

  const save = async (event) => {
    event.preventDefault();
    setBusy('save'); setError('');
    try {
      const payload = { ...form, tlsFingerprint: pinValue() };
      if (host) await api.put(`/admin/pve-hosts/${host.id}`, payload);
      else await api.post('/admin/pve-hosts', payload);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the host. Try again.');
      setBusy('');
    }
  };

  // The answers stand with the buttons: the form is longer than the window.
  const actions = tab === 'ilo' ? <Button onClick={onClose}>Close</Button> : <>
    {(error || shownResult) && (
      <div className="w-full space-y-2 pb-1">
        <ErrorCallout error={error} />
        {shownResult && (
          <Callout role="status" tone={shownResult.ok ? 'ok' : 'danger'} title={shownResult.ok ? `Connected${shownResult.version ? ` to Proxmox VE ${shownResult.version}` : ''}` : shownResult.error}>
            {shownResult.presentedFingerprint && <>The host showed this certificate: <Fingerprint value={shownResult.presentedFingerprint} /></>}
          </Callout>
        )}
      </div>
    )}
    <Button onClick={testConnection} busy={busy === 'test'} disabled={!!busy || !form.host || !form.tokenId} className="mr-auto">Test connection</Button>
    <Button onClick={onClose}>Cancel</Button>
    <Button type="submit" form={formId} kind="primary" busy={busy === 'save'}>{host ? 'Save' : 'Add host'}</Button>
  </>;

  return (
    <Modal title={host ? `Edit host ${host.name}` : 'Add a Proxmox host'} onClose={onClose} size="lg" actions={actions}>
      {host && (
        <div className="-mt-2 border-b border-gray-800">
          <Tabs label="Parts of this host" items={[{ id: 'connection', label: 'Connection' }, { id: 'ilo', label: 'Hardware (iLO)' }]} value={tab} onChange={setTab} />
        </div>
      )}

      {/* Both stay mounted, so that nothing typed is lost. Each iLO has a form of its own. */}
      <form id={formId} onSubmit={save} hidden={tab !== 'connection'} role={host ? 'tabpanel' : undefined} aria-label={host ? 'Connection' : undefined} className="space-y-6">
        <FieldGroup title="Address and API token">
          <Field label="Name" hint="What this host is called in the portal."><Input required maxLength={80} {...text('name')} /></Field>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <Field label="Address"><Input mono required value={form.host} onChange={(event) => setTarget({ host: event.target.value })} placeholder="192.168.1.10" /></Field>
            <Field label="Port"><Input mono type="number" value={form.port} onChange={(event) => setTarget({ port: parseInt(event.target.value, 10) || 8006 })} /></Field>
          </div>
          <Field label="API token ID" hint="User, realm and the name of the token. You make it in Proxmox under Datacenter, Permissions, API Tokens."><Input mono required {...text('tokenId')} placeholder="root@pam!homelabrrr" /></Field>
          <Field label="API token secret" hint={host ? 'Leave it empty to keep the current one. A new address, token ID or certificate needs it again.' : 'Proxmox shows it once, when the token is made.'}>
            <Input mono type="password" autoComplete="new-password" required={!host} {...text('tokenSecret')} />
          </Field>
        </FieldGroup>

        <FieldGroup title="Certificate" about="So that the API token only ever goes to your own host.">
          <Checkbox
            label="Check the certificate against known authorities" checked={form.verifyTls} onChange={(event) => set({ verifyTls: event.target.checked })}
            hint="Right for a public certificate, or a private authority the server knows through NODE_EXTRA_CA_CERTS. For the one Proxmox made itself, pin it instead."
          />
          <div className="space-y-3 border border-gray-800 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="min-w-0 flex-1 basis-60 text-xs text-gray-400">
                <span className="block text-sm text-gray-100">{currentPin ? 'Pinned certificate' : 'Pin the certificate of this host'}</span>
                Only this one is trusted then. If the host ever shows another, every connection stops before the API token is sent, until you confirm the new one here.
              </p>
              <Button size="small" onClick={fetchCertificate} busy={busy === 'certificate'} disabled={!!busy || !form.host}>{currentPin ? 'Fetch current certificate' : 'Fetch certificate'}</Button>
            </div>
            {currentPin && <>
              <Fingerprint value={currentPin} old={clearPin} />
              <Checkbox label="Remove the pin" checked={clearPin} onChange={(event) => setClearPin(event.target.checked)} />
            </>}
            {probe && (
              <div role="status" className="space-y-3 border-t border-gray-800 pt-3">
                <dl>
                  <Fact label="Issued to">{probe.subject || 'Unknown'}</Fact>
                  <Fact label="Issued by">{`${probe.issuer || 'Unknown'}${probe.selfSigned ? ' (self-signed)' : ''}`}</Fact>
                  <Fact label="Valid until">{probe.validTo && (day(probe.validTo) || probe.validTo)}</Fact>
                </dl>
                <Fingerprint value={probe.fingerprint256} />
                {currentPin === probe.fingerprint256
                  ? <Status tone="ok">This is the pinned certificate</Status>
                  : <Checkbox label="This is the certificate of my Proxmox host" hint="I compared the fingerprint with the one in Proxmox: the node, System, Certificates." checked={pinConfirmed} onChange={(event) => setPinConfirmed(event.target.checked)} />}
              </div>
            )}
          </div>
        </FieldGroup>

        <FieldGroup title="SSH as root (optional)" about="For what the API cannot do: removing the old configuration after a migration that left the disks on shared storage, and cleaning the console of a cloud image. Leave the address empty to do without.">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <Field label="SSH address"><Input mono {...text('sshHost')} placeholder={form.host || '192.168.1.10'} /></Field>
            <Field label="SSH port"><Input mono type="number" value={form.sshPort} onChange={(event) => set({ sshPort: parseInt(event.target.value, 10) || 22 })} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="User"><Input mono {...text('sshUser')} placeholder="root" /></Field>
            <Field label="Sign in with"><Select {...text('sshAuthType')}><option value="key">Private key</option><option value="password">Password</option></Select></Field>
          </div>
          <Field label={form.sshAuthType === 'password' ? 'Password' : 'Private key'} hint={form.hasSsh ? 'Leave it empty to keep the current one. A new SSH address needs it again.' : undefined}>
            {form.sshAuthType === 'password'
              ? <Input mono type="password" autoComplete="new-password" {...text('sshSecret')} />
              : <Textarea mono rows={3} {...text('sshSecret')} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />}
          </Field>
        </FieldGroup>
      </form>

      {host && (
        <div role="tabpanel" aria-label="Hardware (iLO)" hidden={tab !== 'ilo'} className="space-y-6">
          <p className="text-xs text-gray-400">An HPE iLO reports the power use and the temperatures of a server. Each node has its own, saved on its own. Nothing is collected or controlled until a read-only test has worked.</p>
          {nodes.length === 0 && <p className="text-sm text-gray-400">The nodes appear here once the host can be reached.</p>}
          {nodes.map((node) => {
            const nodeRef = node.nodeRef || `${host.id}~${node.node}`;
            return (
              <div key={nodeRef} role="group" aria-label={node.node}>
                <h3 className="text-sm font-medium text-gray-100">{node.node}</h3>
                <HardwareConnection mode="config" nodeRef={nodeRef} rebindTargets={rebindTargets} />
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
