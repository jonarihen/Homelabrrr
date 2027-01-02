import { useState } from 'react';
import Callout from './Callout.jsx';
import Modal from './Modal.jsx';
import { installGuide, isInstalled, promptInstall } from '../utils/installApp.js';
import { useTouch } from '../utils/touchDevice.js';

const GUIDES = {
  firefox: { steps: [<>Open the Firefox menu <b className="font-medium text-gray-100">⋮</b> next to the address bar.</>, <>Choose <b className="font-medium text-gray-100">Add app to Home screen</b>. If it is not in the first list, look under <b className="font-medium text-gray-100">More</b>.</>, <>Confirm with <b className="font-medium text-gray-100">Add</b>.</>], note: 'Not in the list? Private tabs cannot install apps.' },
  chrome: { steps: [<>Open the browser menu <b className="font-medium text-gray-100">⋮</b>.</>, <>Choose <b className="font-medium text-gray-100">Add to Home screen</b>, then <b className="font-medium text-gray-100">Install</b>.</>] },
  ios: { steps: [<>Tap <b className="font-medium text-gray-100">Share</b>.</>, <>Choose <b className="font-medium text-gray-100">Add to Home Screen</b>.</>] },
  other: { steps: [<>Open the browser menu and look for <b className="font-medium text-gray-100">Install</b> or <b className="font-medium text-gray-100">Add to Home screen</b>.</>] },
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
          <div className="space-y-4 p-5 text-sm text-gray-400">
            <p>It opens from your home screen like any other app, without the address bar. That leaves more room for a terminal.</p>
            {window.isSecureContext ? (
              <ol className="list-decimal space-y-3 pl-5">{steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
            ) : <Callout tone="warning">Browsers only install apps over HTTPS. Open the portal at its https:// address first.</Callout>}
            {window.isSecureContext && note && <p className="border-t border-gray-800 pt-3 text-xs text-gray-400">{note}</p>}
          </div>
        </Modal>
      )}
    </>
  );
}
