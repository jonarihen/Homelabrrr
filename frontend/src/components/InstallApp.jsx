import { useState } from 'react';
import Modal from './Modal.jsx';
import { installGuide, isInstalled, promptInstall } from '../utils/installApp.js';
import { useTouch } from '../utils/touchDevice.js';

const GUIDES = {
  firefox: { steps: [<>Open the Firefox menu <b className="text-white">⋮</b> next to the address bar.</>, <>Choose <b className="text-white">Add app to Home screen</b>. If it is not in the first list, look under <b className="text-white">More</b>.</>, <>Confirm with <b className="text-white">Add</b>.</>], note: 'Not in the list? Private tabs cannot install apps.' },
  chrome: { steps: [<>Open the browser menu <b className="text-white">⋮</b>.</>, <>Choose <b className="text-white">Add to Home screen</b>, then <b className="text-white">Install</b>.</>] },
  ios: { steps: [<>Tap <b className="text-white">Share</b>.</>, <>Choose <b className="text-white">Add to Home Screen</b>.</>] },
  other: { steps: [<>Open the browser menu and look for <b className="text-white">Install</b> or <b className="text-white">Add to Home screen</b>.</>] },
};

/** The menu entry on phones and tablets, until the portal runs as an app. */
export default function InstallApp({ className, icon }) {
  const [open, setOpen] = useState(false);
  const touch = useTouch();
  if (!touch || isInstalled()) return null;
  const { steps, note } = GUIDES[installGuide(navigator.userAgent)];
  return (
    <>
      <button type="button" className={className} onClick={async () => { if (!await promptInstall()) setOpen(true); }}>{icon} Install app</button>
      {open && (
        <Modal title="Install Homelabrrr" onClose={() => setOpen(false)}>
          <div className="space-y-4 p-5 text-sm text-gray-300">
            <p>It opens from your home screen like any other app, without the address bar. That leaves more room for a terminal.</p>
            {window.isSecureContext ? (
              <ol className="space-y-3">
                {steps.map((step, i) => (
                  <li key={i} className="flex gap-3"><span className="font-mono text-xs leading-5 text-orange-500">{String(i + 1).padStart(2, '0')}</span><span>{step}</span></li>
                ))}
              </ol>
            ) : <p className="border border-yellow-700/50 p-3 text-yellow-300">Browsers only install apps over HTTPS. Open the portal at its https:// address first.</p>}
            {window.isSecureContext && note && <p className="border-t border-gray-800 pt-3 text-xs text-gray-400">{note}</p>}
          </div>
        </Modal>
      )}
    </>
  );
}
