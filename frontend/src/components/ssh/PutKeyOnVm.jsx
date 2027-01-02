import { useEffect, useRef, useState } from 'react';
import api from '../../api.js';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import { imageDefaultUser } from '../../utils/cloudInitCredentials.js';
import { routeNode } from '../../utils/nodeRef.js';
import { powerOutcome } from '../../utils/powerAction.js';
import { allowKeyCommand } from '../../utils/sshKeys.js';
import { Button } from '../sections.jsx';
import Field from '../Field.jsx';

const LOOK_MS = 3000;
// The portal reads a server key at most ten times a minute.
const KNOCK_MS = 8000;
const GIVE_UP_MS = 4 * 60_000;

/**
 * Gets a key onto a VM that does not have it yet: through cloud-init, which takes
 * a restart, or with a line to paste where that is not possible.
 *
 * onDone({ username, hostFingerprint, notice, problem }) once the VM is back. A
 * restart through cloud-init gives it a new server key, so the old one is void.
 */
export default function PutKeyOnVm({ vm, sshKey, username, host, port, onDone, onBack }) {
  const toast = useToast();
  const base = `${routeNode(vm)}/${vm.vmid}`;
  const name = vm.name || `VM ${vm.vmid}`;
  const [access, setAccess] = useState(null); // { cloudInit, canReset, ciuser, running }, null while looking
  const [user, setUser] = useState(username === 'root' ? '' : username);
  const [step, setStep] = useState('');
  const [error, setError] = useState('');
  const target = useRef(null); // the address can still turn up while the VM restarts
  target.current = { host, port };
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);

  useEffect(() => {
    let current = true;
    (async () => {
      const [cloudInit, status, agent] = await Promise.all(['cloudinit', 'status', 'guest-agent'].map((path) => api.get(`/vms/${base}/${path}`).then((r) => r.data, () => null)));
      if (!current) return;
      // Without a name of its own, cloud-init uses the one of the distribution.
      setUser((now) => cloudInit?.ciuser || now || imageDefaultUser({ name: agent?.guest?.os?.name }));
      setAccess({ cloudInit: !!cloudInit?.cloudInit, canReset: !!cloudInit?.canReset, ciuser: cloudInit?.ciuser || '', running: status?.status !== 'stopped' });
    })();
    return () => { current = false; };
  }, [base]);

  // Ask again and again until `done` has something to say about the answer.
  const until = async (ask, done, every) => {
    for (let wait = LOOK_MS; ; wait = every) {
      await new Promise((resolve) => { setTimeout(resolve, wait); });
      if (gone.current) return null;
      const end = done(...await ask().then(({ data }) => [data, null], (err) => [null, err]));
      if (gone.current) return null;
      if (end) return end;
    }
  };

  const put = async (event) => {
    event.preventDefault();
    const action = access.running ? 'reboot' : 'start';
    const since = Date.now();
    setError('');
    setStep(access.running ? `Restarting ${name}…` : `Starting ${name}…`);
    try {
      const { data } = await api.post(`/vms/${base}/cloudinit-credentials`, { sshKeyId: sshKey.id, keepSshKeys: true, reboot: true });
      if (gone.current) return;
      if (!data.rebooted) { setStep(''); setError(`${name} gets the key the next time it starts. It could not be restarted from here: do that on its page, then connect.`); return; }
    } catch (err) {
      if (!gone.current) { setStep(''); setError(err.response?.data?.error || `Could not put the key on ${name}. Try again.`); }
      return;
    }
    const back = await until(() => api.get(`/vms/${base}/status`), (now) => {
      const { ok, error: failed } = powerOutcome(action, now, (Date.now() - since) / 1000, name);
      return (ok || failed) && { failed };
    }, LOOK_MS);
    if (!back) return;
    if (back.failed) { setStep(''); setError(back.failed); return; }
    const done = { username: user, hostFingerprint: '' };
    if (!target.current.host) { onDone({ ...done, problem: `${name} has the key. Enter its address to connect.` }); return; }

    setStep(`Waiting for ${name} to answer…`);
    const knocking = Date.now();
    const answer = await until(() => api.post(`/ssh/config/${base}/scan-fingerprint`, target.current), (data, err) => {
      if (data?.hostFingerprint) return { ...done, hostFingerprint: data.hostFingerprint, notice: `${name} has restarted and has your key. Its own server key is new too: ${data.hostFingerprint}` };
      const status = err?.response?.status;
      if (status >= 400 && status < 500 && status !== 429) return { ...done, problem: err.response.data?.error };
      return Date.now() - knocking > GIVE_UP_MS && { ...done, problem: `${name} has restarted but does not answer on ${target.current.host} yet. Connect again in a moment, or look at its VNC console.` };
    }, KNOCK_MS);
    if (answer) onDone(answer);
  };

  if (!access) return <p role="status" className="text-sm text-gray-400">Looking at {name}…</p>;
  if (step) {
    return (
      <div role="status" className="space-y-1.5 text-sm">
        <p className="text-gray-100">{step}</p>
        <p className="text-xs text-gray-400">This takes a minute or two. The console opens by itself.</p>
      </div>
    );
  }
  const alert = error && <p role="alert" className="border border-red-800/40 bg-red-900/20 p-2 text-xs text-red-300">{error}</p>;
  if (access.canReset) {
    return (
      <form onSubmit={put} className="space-y-3 text-sm text-gray-300">
        <p>{name} only lets you in when it knows your key. The portal can put <b className="break-words font-medium text-gray-100">{sshKey.name}</b> on it{access.ciuser && <>, for the user <span className="font-mono text-gray-100">{access.ciuser}</span></>}.</p>
        {!access.ciuser && (
          <Field label="User the VM was made with">
            <input value={user} onChange={(event) => setUser(event.target.value.trim())} required placeholder="ubuntu, debian, fedora…" autoComplete="off" autoCapitalize="none" spellCheck="false" className="input font-mono" />
          </Field>
        )}
        <p className="border-l-2 border-yellow-500 pl-3 text-xs">
          {access.running ? `This restarts ${name}: everything that runs in it stops for a minute or two.` : `This starts ${name}.`} Keys that are on it stay. A password that was changed inside the VM goes back to the one set in the portal.
        </p>
        {alert}
        <button type="submit" className="btn-primary min-h-10 w-full px-3 py-2 text-sm font-medium">{access.running ? 'Put the key on it and restart' : 'Put the key on it and start'}</button>
        <Button className="w-full" onClick={onBack}>Not now</Button>
      </form>
    );
  }
  const command = allowKeyCommand(sshKey.public_key);
  const copy = async () => {
    try { await navigator.clipboard.writeText(command); toast.success('Copied.'); }
    catch { toast.error('The browser did not allow copying. Select the line and copy it by hand.'); }
  };
  return (
    <div className="space-y-3 text-sm text-gray-300">
      <p>{name} only lets you in when it knows your key. {access.cloudInit ? 'Only its owner can have the portal put one on it.' : 'It has no cloud-init drive, so the portal cannot put one on it.'}</p>
      {sshKey.public_key ? <>
        <p>Sign in through VNC with the password, paste this line and press Enter:</p>
        <code className="block max-h-32 select-all overflow-y-auto break-all border border-gray-700 bg-gray-950 p-2 font-mono text-xs text-gray-100">{command}</code>
        <div className="flex flex-wrap gap-2">
          <Button onClick={copy}>Copy the line</Button>
          <a href={`/vnc/${base}?name=${encodeURIComponent(name)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center border border-gray-700 px-3 py-1.5 text-xs text-gray-200 transition-colors hover:border-orange-600 hover:text-white pointer-coarse:min-h-10">Open VNC ↗</a>
        </div>
      </> : <p>This key has no public half stored, so there is nothing to put on the VM. Use another one.</p>}
      <button type="button" onClick={onBack} className="btn-primary min-h-10 w-full px-3 py-2 text-sm font-medium">Continue</button>
    </div>
  );
}
