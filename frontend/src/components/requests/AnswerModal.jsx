import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api.js';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import { refreshRequests } from '../../hooks/useRequestSummary.js';
import { bestMatch, LIMITS, MAX_TEXT } from '../../utils/requests.js';
import ErrorCallout from '../ErrorCallout.jsx';
import Field from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';

const Hint = ({ children }) => <p className="mt-1.5 text-xs text-gray-400">{children}</p>;
const linkCls = 'text-orange-400 hover:underline';

// What to grant at first: what was asked for, as far as it can be had.
function suggested({ kind, wanted, node, vmid }, choices) {
  // What somebody else raised or removed meanwhile stays out.
  if (kind === 'quota') return Object.fromEntries((choices.limits || []).map(({ key, now }) => [key, now !== null && wanted[key] > now ? wanted[key] : '']));
  if (kind === 'port_forward') {
    const ready = choices.firewalls?.find((fw) => fw.ready) || choices.firewalls?.[0];
    return { firewallId: ready?.id, port: wanted.port, protocol: wanted.protocol, externalPort: ready?.port ?? '' };
  }
  if (kind === 'access' && wanted.what === 'network') return { vlanId: bestMatch(choices.networks || [], wanted.name)?.id ?? '' };
  if (kind === 'access') {
    // A VM becomes theirs for good, so only one that cannot be mistaken is filled in.
    const vms = choices.vms || [];
    const named = vms.filter((entry) => entry.name.toLowerCase() === wanted.name.toLowerCase() || String(entry.vmid) === wanted.name);
    const vm = vmid ? vms.find((entry) => entry.node === node && entry.vmid === vmid) : named.length === 1 ? named[0] : null;
    return { vm: vm ? `${vm.node}/${vm.vmid}` : '' };
  }
  return {};
}

// The form holds a VM as "<node>/<vmid>" and numbers as text.
function valuesOf({ kind, wanted }, form) {
  if (kind === 'quota') return Object.fromEntries(Object.entries(form).filter(([, value]) => value !== '').map(([key, value]) => [key, Number(value)]));
  if (kind === 'port_forward') return { ...form, port: Number(form.port), externalPort: Number(form.externalPort) };
  if (kind === 'access' && wanted.what === 'network') return { vlanId: Number(form.vlanId) };
  if (kind === 'access') {
    const [node, vmid] = form.vm.split('/');
    return { node, vmid: Number(vmid) };
  }
  return {};
}

/** Read a request, settle on what to give, and approve or decline it. */
export default function AnswerModal({ request, onClose, onAnswered }) {
  const { id, kind, wanted, username } = request;
  const toast = useToast();
  const [choices, setChoices] = useState(null);
  const [form, setForm] = useState({});
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  useEffect(() => {
    api.get(`/requests/${id}/choices`)
      .then(({ data }) => { setChoices(data || {}); setForm(suggested(request, data || {})); })
      .catch((err) => setError(err));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [id]);

  const firewall = choices?.firewalls?.find((fw) => fw.id === Number(form.firewallId));
  const possible = choices && (kind !== 'quota' || Object.values(form).some((value) => value !== '')) && (kind !== 'port_forward' || firewall?.ready) && !(kind === 'access' && !(choices.networks || choices.vms)?.length);

  const reply = async (what) => {
    if (what === 'decline' && !answer.trim()) { setError('To decline, write a short reason first.'); return; }
    setBusy(what);
    setError(null);
    try {
      await api.post(`/requests/${id}/${what}`, what === 'approve' ? { values: valuesOf(request, form), answer } : { answer });
      toast.success(what === 'approve' ? `Approved. ${username} is told.` : `Declined. ${username} is told.`);
      refreshRequests();
      onAnswered();
      onClose();
    } catch (err) {
      setError(err);
      setBusy('');
      onAnswered(); // the request now says why it did not work
    }
  };

  return (
    <Modal title={`Request from ${username}`} onClose={onClose} size="sm">
      <form onSubmit={(event) => { event.preventDefault(); reply('approve'); }} className="space-y-4 p-5">
        <div className="border border-gray-800 p-3">
          <p className="text-sm text-gray-100 wrap-anywhere">{request.title}</p>
          <p className="mt-1.5 whitespace-pre-line text-xs text-gray-300 wrap-anywhere">{request.reason}</p>
        </div>

        {!choices && !error && <div className="h-16 animate-pulse bg-gray-800/50" />}

        {choices && kind === 'quota' && LIMITS.filter(({ key }) => wanted[key] !== undefined).map(({ key, label }) => {
          const now = choices.limits?.find((entry) => entry.key === key);
          return (
            <Field key={key} label={label}>
              <input className="input" type="number" min="1" step="1" inputMode="numeric" disabled={now?.now == null} value={form[key] ?? ''} onChange={set(key)} />
              <Hint>{now?.now == null ? 'There is no such limit any more.' : `Asked for ${wanted[key]}. The limit is ${now.now} now, and ${now.used} is in use. Leave this empty to keep it.`}</Hint>
            </Field>
          );
        })}

        {choices && kind === 'port_forward' && <>
          {choices.firewalls?.length > 1 && (
            <Field label="Firewall">
              <select
                className="input" value={form.firewallId ?? ''}
                onChange={(event) => { const fw = choices.firewalls.find((entry) => entry.id === Number(event.target.value)); setForm({ ...form, firewallId: fw.id, externalPort: fw.port ?? '' }); }}
              >
                {choices.firewalls.map((fw) => <option key={fw.id} value={fw.id}>{fw.name}{fw.ready ? '' : ' (not possible yet)'}</option>)}
              </select>
            </Field>
          )}
          {firewall?.ready ? <>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Port outside"><input className="input" type="number" min="1" max="65535" required inputMode="numeric" value={form.externalPort ?? ''} onChange={set('externalPort')} /></Field>
              <Field label="Port in the VM"><input className="input" type="number" min="1" max="65535" required inputMode="numeric" value={form.port ?? ''} onChange={set('port')} /></Field>
            </div>
            <p className="text-xs text-gray-400">
              Opens <span className="font-mono text-gray-200">{firewall.externalIp || firewall.name}:{form.externalPort}/{form.protocol}</span> to everybody and leads to <span className="font-mono text-gray-200">{firewall.ip}:{form.port}</span>.
              {wanted.externalPort && Number(wanted.externalPort) !== firewall.port ? ` Port ${wanted.externalPort} was asked for, but it is taken or reserved.` : ''}
            </p>
          </> : (
            <p className="text-xs text-amber-400">{firewall ? firewall.problem : 'There is no firewall in the portal.'}</p>
          )}
          {firewall && <Link to={`/admin/port-forwarding?vm=${encodeURIComponent(`${request.node}/${request.vmid}`)}`} className={`text-xs ${linkCls}`}>Make it by hand</Link>}
        </>}

        {choices?.networks && (choices.networks.length ? (
          <Field label="Network">
            <select className="input" required value={form.vlanId ?? ''} onChange={set('vlanId')}>
              <option value="" disabled>Choose a network</option>
              {choices.networks.map((vlan) => <option key={vlan.id} value={vlan.id}>{vlan.name} (VLAN {vlan.tag})</option>)}
            </select>
          </Field>
        ) : <p className="text-xs text-amber-400">{username} already has every network.</p>)}

        {choices?.vms && (choices.vms.length ? (
          <Field label="VM">
            <select className="input" required value={form.vm ?? ''} onChange={set('vm')}>
              <option value="" disabled>Choose a VM</option>
              {choices.vms.map((vm) => <option key={`${vm.node}/${vm.vmid}`} value={`${vm.node}/${vm.vmid}`}>{vm.name} ({vm.vmid})</option>)}
            </select>
            {request.vmid && !choices.vms.some((vm) => vm.node === request.node && vm.vmid === request.vmid) && (
              <p className="mt-1.5 text-xs text-amber-400">{wanted.name} is not in the list: it has an owner, or its host does not answer.</p>
            )}
            <Hint>Only VMs that nobody has yet. {username} becomes the owner and may also delete it.</Hint>
          </Field>
        ) : <p className="text-xs text-amber-400">Every VM already has an owner.</p>)}

        {choices?.role && (
          <p className="text-xs text-gray-300">
            {username} has the role “{choices.role}”, which decides what they may do. <Link to="/admin/users" className={linkCls}>Change their role</Link> first, then approve this.
          </p>
        )}

        <Field label={`Answer to ${username}`}>
          <textarea className="input" rows={2} maxLength={MAX_TEXT} value={answer} onChange={(event) => setAnswer(event.target.value)} />
          <Hint>Needed to decline, otherwise optional.</Hint>
        </Field>

        <ErrorCallout error={error} fallback="Could not send the answer. Try again." />
        <div className="flex justify-end gap-2">
          <Button kind="danger" onClick={() => reply('decline')} disabled={!!busy}>{busy === 'decline' ? 'Declining…' : 'Decline'}</Button>
          <Button type="submit" kind="primary" disabled={!!busy || !possible}>{busy === 'approve' ? 'Working…' : kind === 'other' ? 'Mark as done' : 'Approve'}</Button>
        </div>
      </form>
    </Modal>
  );
}
