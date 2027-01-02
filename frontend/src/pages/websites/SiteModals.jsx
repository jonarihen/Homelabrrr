import { useState } from 'react';
import api from '../../api.js';
import Callout from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Checkbox, Input, Select } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import { hasSiteChanged, isInspectionOn, isUpstreamDraftValid, normalizeUpstreamPort } from '../../utils/siteEdit.js';

/** A domain that leads to a VM: check where it points, say where it goes, publish. */
export function PublishModal({ servers, upstream, isAdmin, onClose, onPublished }) {
  const [serverId, setServerId] = useState(servers[0]?.id || '');
  const [domain, setDomain] = useState('');
  const [target, setTarget] = useState({ host: '', port: '80' });
  const [inspect, setInspect] = useState(true);
  const [dns, setDns] = useState(null); // { ok, message }
  const [busy, setBusy] = useState(''); // 'dns' or 'publish'
  const [error, setError] = useState(null);

  const server = servers.find((s) => String(s.id) === String(serverId));
  const canChooseInspection = isAdmin && !!server?.hasInspection;

  const attempt = async (what, request, failed) => {
    setError(null); setBusy(what);
    try { await request(); } catch (e) { setError({ error: e, fallback: failed }); }
    setBusy('');
  };
  const checkDns = () => { setDns(null); return attempt('dns', async () => { const r = await api.post('/websites/validate-dns', { serverId, domain }); setDns(r.data); }, 'The domain could not be checked. Try again.'); };
  const publish = () => attempt('publish', async () => {
    await api.post('/websites/sites', {
      serverId, domain, upstreamHost: target.host, upstreamPort: normalizeUpstreamPort(target.port) || 80,
      // Only admins may steer the inspection wiring; everyone else gets the
      // server's default, so the field is left off the request entirely.
      ...(canChooseInspection ? { inspect } : {}),
    });
    onPublished();
  }, 'The website could not be published. Try again.');

  return (
    <Modal title="Publish a website" onClose={onClose} onSubmit={publish} actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy === 'publish'}>Publish</Button></>}>
      {servers.length > 1 && (
        <Field label="Reverse proxy">
          <Select value={serverId} onChange={(e) => { setServerId(e.target.value); setDns(null); }}>
            {servers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.wanIp ? ` (${s.wanIp})` : ''}</option>)}
          </Select>
        </Field>
      )}
      <div className="flex items-end gap-2">
        <Field label="Domain" className="min-w-0 flex-1"><Input mono required value={domain} onChange={(e) => { setDomain(e.target.value); setDns(null); }} placeholder="app.example.com" inputMode="url" autoCapitalize="none" spellCheck={false} /></Field>
        <Button onClick={checkDns} disabled={!domain} busy={busy === 'dns'}>Check DNS</Button>
      </div>
      <p className="-mt-2 text-xs text-gray-400">First point its A record at {server?.wanIp ? <span className="select-all font-mono text-gray-100">{server.wanIp}</span> : 'the public address of the lab'}, where you have the domain.</p>
      {dns && (
        <Callout role="status" tone={dns.ok ? 'ok' : 'warning'} title={dns.message}>
          {!dns.ok && isAdmin && 'As an administrator you can publish anyway, for a wildcard record, Cloudflare or a record you make later. The DNS step is then skipped.'}
        </Callout>
      )}
      <Target value={target} onChange={setTarget} upstream={upstream} isAdmin={isAdmin} />
      {canChooseInspection && <Inspection checked={inspect} onChange={setInspect} />}
      <ErrorCallout {...error} />
    </Modal>
  );
}

/** Where a published website leads. Its name stays: the certificate is made out to it. */
export function EditModal({ site, upstream, isAdmin, serverHasInspection, onClose, onSaved }) {
  const [target, setTarget] = useState({ host: site.upstreamHost, port: String(site.upstreamPort) });
  const [inspect, setInspect] = useState(isInspectionOn(site));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const canChooseInspection = isAdmin && serverHasInspection;
  const draft = { upstreamHost: target.host, upstreamPort: target.port, ...(canChooseInspection ? { inspect } : {}) };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api.put(`/websites/sites/${site.id}`, { ...draft, upstreamHost: target.host.trim(), upstreamPort: normalizeUpstreamPort(target.port) });
      onSaved();
    } catch (e) { setError(e); setBusy(false); }
  };

  return (
    <Modal
      title={`Edit ${site.domain}`} onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!isUpstreamDraftValid(draft) || !hasSiteChanged(site, draft)}>Save changes</Button></>}
    >
      <Target value={target} onChange={setTarget} upstream={upstream} isAdmin={isAdmin} />
      {canChooseInspection && <Inspection checked={inspect} onChange={setInspect} />}
      {canChooseInspection && isInspectionOn(site) && !inspect && (
        <Callout tone="warning">
          Saving takes {site.certName ? <span className="font-mono text-gray-100">{site.certName}</span> : 'its certificate'} out of the inspection profile, which frees its slot. The certificate itself stays on the FortiGate until <span className="font-mono">caddy-forticertsync</span> cleans it up.
        </Callout>
      )}
      <p className="text-xs text-gray-400">Saving publishes the site again, which takes a moment. The domain cannot be changed: for another name, publish a new website and delete this one.</p>
      <ErrorCallout error={error} fallback="The website could not be saved. Try again." />
    </Modal>
  );
}

function Target({ value, onChange, upstream, isAdmin }) {
  const { vms = [], subnets = [] } = upstream || {};
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <Field label="Address of the VM"><Input mono required value={value.host} onChange={(e) => onChange({ ...value, host: e.target.value })} placeholder="10.10.10.21" autoCapitalize="none" spellCheck={false} /></Field>
        <Field label="Port"><Input mono type="number" min="1" max="65535" required inputMode="numeric" value={value.port} onChange={(e) => onChange({ ...value, port: e.target.value })} /></Field>
      </div>
      {!isAdmin && <>
        {vms.length > 0 && (
          <div role="group" aria-label="Your VMs" className="mt-2 flex flex-wrap gap-2">
            {vms.map((vm) => <Button key={`${vm.node}-${vm.vmid}`} size="small" onClick={() => onChange({ ...value, host: vm.ip })}>{vm.name || `VM ${vm.vmid}`} <span className="font-mono text-xs text-gray-400">{vm.ip}</span></Button>)}
          </div>
        )}
        <p className="mt-2 text-xs text-gray-400">It can lead to a VM of yours{subnets.length > 0 && <>, or to an address in <span className="font-mono">{subnets.join(', ')}</span></>}.</p>
      </>}
    </div>
  );
}

// A FortiGate SSL/SSH inspection profile holds at most ten inbound server
// certificates, and every wired-up site spends one. That supply is the scarce
// resource here: a domain whose zone the inspection bundle cannot cover (no
// DNS-01 credentials, so no wildcard) spends a whole slot on a single hostname,
// and once the profile is full every later publish is blocked until someone
// frees a slot on the firewall by hand. This is the control that avoids that.
function Inspection({ checked, onChange }) {
  return (
    <Checkbox
      label="Attach the certificate to the SSL inspection of the FortiGate" checked={checked} onChange={(e) => onChange(e.target.checked)}
      hint={checked ? 'Takes one of the ten certificate slots of the inspection profile.' : 'No slot is used, and the FortiGate does not look into the traffic of this domain. The site still gets its certificate.'}
    />
  );
}
