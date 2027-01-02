import { useEffect, useState } from 'react';
import { useConsoleSettings } from '../../contexts/ConsoleSettingsContext.jsx';
import useCreateSshKey from '../../hooks/useCreateSshKey.js';
import { isUsableKey, unusableKeyReason, NO_PUBLIC_KEY_LABEL } from '../../utils/cloudInitCredentials.js';
import { firstChoice } from '../../utils/sshKeys.js';
import { Button } from '../sections.jsx';

/**
 * The SSH keys a new VM gets. Until somebody changes it, that is the one the SSH
 * button will use. A VM for somebody else (`forOther`) gets none by itself.
 */
export default function KeyChoice({ keys, onKeys, chosen, onChoose, forOther }) {
  const { settings, loaded } = useConsoleSettings();
  const [touched, setTouched] = useState(false);
  const { creating, create } = useCreateSshKey((key) => { setTouched(true); onKeys((list) => [...list, key]); onChoose([...chosen, key.id]); });
  const suggestion = forOther ? undefined : firstChoice(keys, settings.defaultKeyId)?.id;
  useEffect(() => { if (loaded && !touched) onChoose(suggestion ? [suggestion] : []); }, [loaded, touched, suggestion, onChoose]);

  const toggle = (id) => {
    setTouched(true);
    onChoose(chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id]);
  };
  const usable = keys.some(isUsableKey);
  return (
    <fieldset>
      <legend className="text-xs text-gray-400">SSH key</legend>
      <p className="mb-2 mt-1 text-xs text-gray-400">
        {forOther ? 'These are your keys. They let you in, not the person the VM is for.'
          : `The SSH button and Files sign in with a key. ${chosen.length ? 'The password is for VNC.' : 'With only a password, you reach the VM through VNC.'}`}
      </p>
      {keys.map((key) => {
        // Cloud-init installs the public half. Saying that it is missing beats
        // hiding the key somebody is looking for.
        const reason = unusableKeyReason(key);
        return (
          <label key={key.id} className={`flex items-start gap-2.5 py-1 text-sm pointer-coarse:min-h-11 pointer-coarse:items-center ${reason ? 'cursor-not-allowed text-gray-500' : 'cursor-pointer text-gray-200'}`}>
            <input type="checkbox" checked={!reason && chosen.includes(key.id)} disabled={!!reason} onChange={() => toggle(key.id)} className="mt-0.5 accent-orange-600 disabled:opacity-40 pointer-coarse:mt-0" />
            <span className="min-w-0 break-words">
              {key.name}
              {reason && <span className="mt-0.5 block text-xs text-yellow-500">{NO_PUBLIC_KEY_LABEL}. {reason}</span>}
            </span>
          </label>
        );
      })}
      {!usable && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-gray-700 p-3">
          <p className="min-w-0 flex-1 basis-48 text-xs text-gray-300">You have no key{keys.length ? ' that can be put on a VM' : ''} yet. The portal can make one and keep it for you.</p>
          <Button onClick={create} disabled={creating}>{creating ? 'Creating…' : 'Create a key for me'}</Button>
        </div>
      )}
    </fieldset>
  );
}
