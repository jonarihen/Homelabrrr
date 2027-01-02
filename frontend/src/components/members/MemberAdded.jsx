import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api.js';
import { useConfirm } from '../../contexts/FeedbackContext.jsx';
import { memberText } from '../../utils/memberForm.js';
import { makeCan } from '../../utils/navSections.js';
import Callout from '../Callout.jsx';
import Field, { Textarea } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';

/** The text for the new member, which also says what they were given, and how the new network went. */
export default function MemberAdded({ made, roles, currentUser, onClose }) {
  const { way, asked, newNetwork } = made;
  const confirm = useConfirm();
  const navigate = useNavigate();
  const area = useRef(null);
  const [text, setText] = useState(() => memberText({ made, way, username: asked.username, password: asked.password, origin: window.location.origin, roles }));
  const [copied, setCopied] = useState(false);
  const [secretCopied, setSecretCopied] = useState(false);
  const push = useNetworkPush(asked.push ? newNetwork : null);

  // The link and the password are shown this one time.
  const leave = async (to) => {
    if (!secretCopied && !await confirm({
      title: 'Close without copying?', message: `The ${way === 'link' ? 'link' : 'password'} is not shown again.`, confirmLabel: 'Close', danger: true,
    })) return;
    onClose();
    if (to) navigate(to);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch {
      // No clipboard without HTTPS: the text is selected, ready for the keyboard.
      area.current.focus();
      area.current.select();
      return;
    }
    setCopied(true);
    setSecretCopied(true);
  };

  const mayForward = made.preset.vms.length > 0 && makeCan(currentUser)('canManageFirewalls');
  const secret = way === 'link' ? 'link' : 'password';

  return (
    <Modal title={way === 'link' ? 'The link is ready' : `${made.username} can sign in now`} onClose={() => leave()} size="lg" actions={<>
      {mayForward && <Button onClick={() => leave(`/admin/port-forwarding?vm=${encodeURIComponent(`${made.preset.vms[0].node}/${made.preset.vms[0].vmid}`)}`)}>Forward a port to {made.preset.vms[0].name}</Button>}
      <Button onClick={() => leave()}>Done</Button>
      <Button kind="primary" onClick={copy} autoFocus>{copied ? 'Copied' : 'Copy text'}</Button>
    </>}>
      {newNetwork && (
        <Callout role="status" tone={push.state === 'failed' ? 'danger' : 'info'} actions={push.state === 'failed' && <Button size="small" onClick={push.again}>Try again</Button>}>
          <p>The network {newNetwork.name} was created with tag {newNetwork.tag}.{!asked.push && ' It is not on a firewall yet: open the networks and set it up there before a VM uses it.'}</p>
          {asked.push && push.state === 'busy' && <p className="mt-1">Setting it up on the firewall…</p>}
          {push.results.map((result) => (
            <p key={result.firewall} className={`mt-1 ${result.ok ? '' : 'text-red-400'}`}>{result.ok ? `It is set up on ${result.firewall}.` : `It could not be set up on ${result.firewall}: ${result.error}`}</p>
          ))}
        </Callout>
      )}
      <Field label="Text to send" hint={`Change it as you like. The ${secret} is not shown again.`}>
        <Textarea ref={area} value={text} rows={18} onChange={(event) => { setText(event.target.value); setCopied(false); }} onCopy={() => setSecretCopied(true)} className="leading-relaxed" />
      </Field>
    </Modal>
  );
}

// The firewall is another system, so it comes after the member is safe in the database
// and says itself how it went. The server skips a firewall that already has the network.
function useNetworkPush(network) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(network ? 'busy' : 'done');
  const [results, setResults] = useState([]);
  const sent = useRef(-1);
  useEffect(() => {
    if (!network || sent.current === attempt) return;
    sent.current = attempt;
    setState('busy');
    api.post(`/admin/vlans/${network.id}/sync`, {})
      .then(({ data }) => data.map((result) => ({ firewall: result.firewall, ok: result.status !== 'error', error: result.error })))
      .catch((err) => [{ firewall: 'the firewall', ok: false, error: err.response?.data?.error || 'it did not answer' }])
      .then((list) => { setResults(list); setState(list.every((result) => result.ok) ? 'done' : 'failed'); });
  }, [network, attempt]);
  return { state, results: state === 'busy' ? [] : results, again: () => setAttempt((n) => n + 1) };
}
