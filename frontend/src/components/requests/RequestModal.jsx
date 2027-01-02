import { useEffect, useState } from 'react';
import api from '../../api.js';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import { refreshRequests } from '../../hooks/useRequestSummary.js';
import { routeNode } from '../../utils/nodeRef.js';
import { KINDS, LIMITS, MAX_TEXT, raisableLimits, RIGHTS, wantedFrom } from '../../utils/requests.js';
import Field from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';

const Hint = ({ children }) => <p className="mt-1.5 text-xs text-gray-400">{children}</p>;

/**
 * Ask an administrator for something. Whatever the page already knows is filled in:
 * the kind, its fields (`wanted`), and the VM as { node, vmid, name }.
 */
export default function RequestModal({ kind: given, wanted = {}, vm: about, onClose, onSent }) {
  const toast = useToast();
  const [kind, setKind] = useState(given || 'quota');
  const [fields, setFields] = useState(wanted);
  const [reason, setReason] = useState('');
  const [quota, setQuota] = useState(undefined); // undefined: still loading, null: could not be read
  const [vms, setVms] = useState(null);
  const [vmKey, setVmKey] = useState(about ? `${about.node}/${about.vmid}` : '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const set = (key) => (event) => setFields((current) => ({ ...current, [key]: event.target.value }));
  const value = (key) => fields[key] ?? '';

  useEffect(() => {
    if (kind === 'quota') api.get('/provision/quota').then(({ data }) => setQuota(data?.limits ? data : null)).catch(() => setQuota(null));
    if (kind === 'port_forward' && !about) api.get('/vms').then(({ data }) => setVms(Array.isArray(data) ? data : [])).catch(() => setVms([]));
  }, [kind, about]);

  const limits = quota ? raisableLimits(quota) : LIMITS;
  const noLimits = kind === 'quota' && quota && !limits.length;
  const noVms = kind === 'port_forward' && vms && !vms.length;

  const send = async (event) => {
    event.preventDefault();
    event.stopPropagation(); // it may have been opened from within another form
    setSending(true);
    setError('');
    const [node, vmid] = vmKey.split('/');
    const aboutVm = vmid && (kind === 'port_forward' || (kind === 'access' && about)) ? { node, vmid: Number(vmid) } : {};
    try {
      await api.post('/requests', { kind, wanted: wantedFrom(kind, fields), reason, ...aboutVm });
      toast.success('Your request is sent. You will find the answer on the overview.');
      refreshRequests();
      onSent?.();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send the request. Try again.');
      setSending(false);
    }
  };

  return (
    <Modal title={given ? `${KINDS[given].title}${about ? `: ${about.name}` : ''}` : 'New request'} onClose={onClose} size="sm">
      <form onSubmit={send} className="space-y-4 p-5">
        {!given && (
          <Field label="What do you need?">
            <select className="input" value={kind} onChange={(event) => { setKind(event.target.value); setFields({}); setError(''); }}>
              {Object.entries(KINDS).map(([key, { option }]) => <option key={key} value={key}>{option}</option>)}
            </select>
          </Field>
        )}

        {kind === 'quota' && (quota === undefined ? <div className="h-16 animate-pulse bg-gray-800/50" />
          : noLimits ? <p className="text-sm text-gray-300">Your account has no limits.</p>
            : limits.map(({ key, label, hint }) => (
              <Field key={key} label={`New limit: ${label.charAt(0).toLowerCase()}${label.slice(1)}`}>
                <input className="input" type="number" min="1" step="1" inputMode="numeric" value={value(key)} onChange={set(key)} />
                <Hint>{hint ? `${hint} Leave it empty to keep it.` : 'Leave it empty to keep it.'}</Hint>
              </Field>
            )))}

        {kind === 'port_forward' && <>
          {!about && (noVms ? <p className="text-sm text-gray-300">You have no VM that a port could lead to.</p> : (
            <Field label="VM">
              <select className="input" required value={vmKey} onChange={(event) => setVmKey(event.target.value)}>
                <option value="" disabled>{vms ? 'Choose a VM' : 'Loading…'}</option>
                {(vms || []).map((vm) => <option key={`${routeNode(vm)}/${vm.vmid}`} value={`${routeNode(vm)}/${vm.vmid}`}>{vm.name || `VM ${vm.vmid}`}</option>)}
              </select>
            </Field>
          ))}
          <div className="grid grid-cols-2 gap-4">
            <Field label="Port in the VM">
              <input className="input" type="number" min="1" max="65535" required inputMode="numeric" placeholder="25565" value={value('port')} onChange={set('port')} />
            </Field>
            <Field label="Protocol">
              <select className="input" value={fields.protocol || 'tcp'} onChange={set('protocol')}>
                <option value="tcp">TCP</option>
                <option value="udp">UDP</option>
              </select>
            </Field>
          </div>
          <Field label="Port outside (optional)">
            <input className="input" type="number" min="1" max="65535" inputMode="numeric" value={value('externalPort')} onChange={set('externalPort')} />
            <Hint>The port people connect to from the internet. Leave it empty to get a free one.</Hint>
          </Field>
        </>}

        {kind === 'access' && !about && <>
          <Field label="Access to">
            <select className="input" value={fields.what || 'vm'} onChange={set('what')}>
              <option value="vm">A VM</option>
              <option value="network">A network</option>
            </select>
          </Field>
          <Field label="Which one (optional)">
            <input className="input" maxLength={80} value={value('name')} onChange={set('name')} />
            <Hint>Its name, or what it is for. Leave it empty if you do not know.</Hint>
          </Field>
        </>}

        {kind === 'right' && (
          <Field label="I want to">
            <select className="input" value={fields.right || Object.keys(RIGHTS)[0]} onChange={set('right')}>
              {Object.entries(RIGHTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
        )}

        {kind === 'other' && (
          <Field label="What is it about?">
            <input className="input" required maxLength={80} value={value('subject')} onChange={set('subject')} />
          </Field>
        )}

        <Field label="What do you need it for?">
          <textarea className="input" required rows={3} maxLength={MAX_TEXT} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>

        {error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2.5 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={sending || noLimits || noVms}>{sending ? 'Sending…' : 'Send request'}</Button>
        </div>
      </form>
    </Modal>
  );
}
