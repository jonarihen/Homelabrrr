import { useEffect, useState } from 'react';
import api from '../../../api.js';
import Callout from '../../../components/Callout.jsx';
import ErrorCallout from '../../../components/ErrorCallout.jsx';
import Field, { Checkbox, FieldGroup, Input, Select, Textarea } from '../../../components/Field.jsx';
import Modal from '../../../components/Modal.jsx';
import { Button } from '../../../components/sections.jsx';

const SNIPPET = '/etc/caddy/homelabrrr.caddy';
const CADDYFILE = '/etc/caddy/Caddyfile';
const formOf = (s = {}) => ({
  name: s.name || '', apiUrl: s.apiUrl || '', authType: s.authType || 'none', authSecret: '', serverName: s.serverName || '', verifyTls: s.id ? !!s.verifyTls : true,
  wanIp: s.wanIpManual || '', fortigateId: s.fortigateId || '', inspectionProfile: s.inspectionProfile || '', inspectionBundleCert: s.inspectionBundleCert || '',
  sshHost: s.sshHost || '', sshPort: s.sshPort || 22, sshUser: s.sshUser || '', sshAuthType: s.sshAuthType || 'key', sshSecret: '', snippetPath: s.snippetPath || SNIPPET, caddyfilePath: s.caddyfilePath || CADDYFILE,
});

/** Add a Caddy server, or change `server`. `onSaved` gets its id, its name and a warning if there is one. */
export default function CaddyServerModal({ server, firewalls, onClose, onSaved }) {
  const id = server?.id;
  const [form, setForm] = useState(() => formOf(server));
  const [profiles, setProfiles] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const field = (key) => ({ value: form[key], onChange: (e) => setForm((old) => ({ ...old, [key]: e.target.value })) });

  useEffect(() => {
    if (!id) return;
    api.get(`/websites/servers/${id}/inspection-profiles`).then((r) => setProfiles(r.data?.profiles || [])).catch(() => setProfiles([]));
  }, [id]);

  const save = async () => {
    setSaving(true); setError('');
    try {
      const { data } = id ? await api.put(`/websites/servers/${id}`, form) : await api.post('/websites/servers', form);
      onSaved({ id: id || data.id, name: form.name, warning: data.syncWarning });
    } catch (e) {
      setError(e.response?.data?.error || 'The server could not be saved. Try again.');
      setSaving(false);
    }
  };
  const detectWanIp = async () => {
    setDetecting(true); setError('');
    try { const r = await api.post(`/websites/servers/${id}/detect-wan-ip`); setForm((f) => ({ ...f, wanIp: r.data.wanIp })); }
    catch (e) { setError(e.response?.data?.error || 'The firewall did not tell its public address. Enter it by hand.'); }
    finally { setDetecting(false); }
  };

  const profileChoices = profiles.map((p) => p.name);
  if (form.inspectionProfile && !profileChoices.includes(form.inspectionProfile)) profileChoices.unshift(form.inspectionProfile);

  return (
    <Modal
      title={server ? `Edit ${server.name}` : 'Add Caddy server'} size="lg" onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving}>{server ? 'Save changes' : 'Add server'}</Button></>}
    >
      <div className="space-y-6">
        <FieldGroup title="Connection">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><Input required {...field('name')} placeholder="caddy-01" /></Field>
            <Field label="Address of its admin API"><Input mono required {...field('apiUrl')} placeholder="http://10.0.0.5:2019" /></Field>
            <Field label="Sign in with">
              <Select {...field('authType')}>
                <option value="none">Nothing, only the portal can reach it</option>
                <option value="bearer">A token (Bearer)</option>
                <option value="basic">User and password (Basic, in base64)</option>
                <option value="header">A whole Authorization header</option>
              </Select>
            </Field>
            <Field label="Token or password" hint={server && form.authType !== 'none' && 'Leave it empty to keep the one that is saved.'}>
              <Input type="password" autoComplete="off" {...field('authSecret')} disabled={form.authType === 'none'} />
            </Field>
          </div>
          <Callout tone="warning" title="Whoever reaches the admin API can change every site">
            Caddy does not ask for a password there. Put it in a network that only the portal reaches, or behind a proxy that checks a certificate or a token. Never open port <span className="font-mono">2019</span> to others.
          </Callout>
          <Checkbox label="Check its certificate" hint="For an address with https. Leave this on, unless it uses a certificate that it made itself." checked={form.verifyTls} onChange={(e) => setForm((f) => ({ ...f, verifyTls: e.target.checked }))} />
          <Field label="Name of the HTTP server in Caddy" optional hint="Found by itself when this is empty."><Input mono {...field('serverName')} placeholder="srv0" /></Field>
        </FieldGroup>

        <FieldGroup title="Keep sites after a restart" about="Recommended. Caddy forgets what it got through the admin API as soon as it reads its Caddyfile again; the portal notices within five minutes, and until then the sites are gone. With SSH the portal writes them into a file that Caddy reads itself.">
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="SSH address" optional className="sm:col-span-3" hint="Empty: only the admin API is used."><Input mono {...field('sshHost')} placeholder="10.0.0.5" /></Field>
            <Field label="Port"><Input mono type="number" min="1" max="65535" {...field('sshPort')} /></Field>
            {form.sshHost && <>
              <Field label="User" className="sm:col-span-2" hint={<>Has to be able to write the file, and to run <span className="font-mono">caddy validate</span> and <span className="font-mono">caddy reload</span>.</>}><Input mono {...field('sshUser')} placeholder="root" /></Field>
              <Field label="Sign in with" className="sm:col-span-2">
                <Select {...field('sshAuthType')}><option value="key">Private key</option><option value="password">Password</option></Select>
              </Field>
              <Field
                label={form.sshAuthType === 'key' ? 'Private key' : 'Password'} className="sm:col-span-4"
                hint={`${form.sshAuthType === 'key' ? 'In OpenSSH format, without a passphrase. ' : ''}It is stored encrypted.${server ? ' Leave it empty to keep the one that is saved.' : ''} The portal remembers the host on the first connection and refuses another one after that.`}
              >
                {form.sshAuthType === 'key'
                  ? <Textarea mono rows={3} {...field('sshSecret')} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
                  : <Input type="password" autoComplete="off" {...field('sshSecret')} />}
              </Field>
              <Field label="File for the sites" className="sm:col-span-2"><Input mono {...field('snippetPath')} /></Field>
              <Field label="Caddyfile" className="sm:col-span-2"><Input mono {...field('caddyfilePath')} /></Field>
            </>}
          </div>
          {form.sshHost && <Callout title="One line to add yourself">Put <code className="select-all break-all font-mono text-gray-100">import {form.snippetPath || SNIPPET}</code> at the end of the Caddyfile, outside every block.</Callout>}
        </FieldGroup>

        <FieldGroup title="Firewall" about="Tells the portal the public address that a domain has to point to. It can also look into encrypted visits, and needs the certificates of the sites for that.">
          <div className="grid items-end gap-4 sm:grid-cols-4">
            <Field label="FortiGate" optional className="sm:col-span-4">
              <Select {...field('fortigateId')}>
                <option value="">None</option>
                {firewalls.map((fw) => <option key={fw.id} value={fw.id}>{fw.name}{fw.externalIp ? `, ${fw.externalIp}` : ''}</option>)}
              </Select>
            </Field>
            <Field label="Public address" optional className="sm:col-span-3"><Input mono {...field('wanIp')} placeholder={form.fortigateId ? 'the one of the firewall' : '203.0.113.10'} /></Field>
            <Button onClick={detectWanIp} busy={detecting} disabled={!id || !form.fortigateId} title={id ? 'Read from the chosen FortiGate' : 'Add the server first'}>Detect</Button>
          </div>
          <Field label="Inspection profile" optional hint="The SSL/SSH inspection profile on the FortiGate that gets the certificates from Let’s Encrypt.">
            {profileChoices.length > 0 && profiles.length > 0 ? (
              <Select mono {...field('inspectionProfile')}>
                <option value="">None, publish without inspection</option>
                {profileChoices.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
            ) : <Input mono {...field('inspectionProfile')} placeholder="custom-deep-inspection" />}
          </Field>
          <Field
            label="One certificate for all sites" optional
            hint={<>Its name without the date, if <span className="font-mono">caddy-forticertsync</span> runs with <span className="font-mono">inspection_bundle</span>. Publishing then does not wait for a certificate per site, and uses none of the ten places in the profile.</>}
          ><Input mono {...field('inspectionBundleCert')} placeholder="homelabrrr_inspection" /></Field>
        </FieldGroup>

        <ErrorCallout error={error} />
      </div>
    </Modal>
  );
}
