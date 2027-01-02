import { useState } from 'react';
import { useConfirm } from '../contexts/FeedbackContext.jsx';
import { canReconnect, consoleTone, isConnected } from '../utils/consoleStatus.js';
import { readClipboardText, typeIntoVnc } from '../utils/vncPaste.js';
import { Textarea } from './Field.jsx';
import Modal from './Modal.jsx';
import { Button } from './sections.jsx';
import Status from './Status.jsx';
import { BarButton } from './ssh/bar.jsx';
import VncTyping, { keepTyping } from './VncTyping.jsx';

/** The bar over the screen of a VM. `vnc` is { paste, pasting, ctrlAltDel, refresh }, `screen` from useVncScreen. */
export default function VncBar({ status, screen, vnc, leading, trailing }) {
  const connected = isConnected(status);
  return (
    <div onMouseDown={keepTyping(screen)} className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b border-gray-800 bg-gray-900 px-2">
      {leading}
      <span role="status" className="inline-flex px-1"><Status tone={consoleTone(status)}>{status}</Status></span>
      <div className="flex-1" />
      {connected && <VncTyping {...screen} />}
      <BarButton onClick={vnc.paste} disabled={vnc.pasting || !connected} title="Types the text of the clipboard into the VM">{vnc.pasting ? 'Typing…' : 'Paste'}</BarButton>
      <BarButton onClick={vnc.ctrlAltDel} disabled={!connected}>Ctrl+Alt+Del</BarButton>
      <BarButton onClick={vnc.refresh} disabled={!connected} title="Draws the whole picture again">Refresh</BarButton>
      {trailing}
    </div>
  );
}

/** Over the picture while there is none: why, and the way on. */
export function VncAway({ status, error, onReconnect }) {
  if (isConnected(status)) return null;
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/75 p-6 text-center text-sm">
      <p className={error ? 'text-red-400' : 'text-gray-400'}>{error || status}</p>
      {canReconnect(status) && <Button kind="primary" onClick={onReconnect}>Reconnect</Button>}
    </div>
  );
}

const SLOW = 2000; // characters; the VM gets about 100 a second

/**
 * Types the clipboard into the VM. Where the browser does not let the page read
 * it, a field takes the text instead. Returns [paste, pasting, dialog]; `stopped()`
 * says that the connection it was for has ended.
 */
export function useVncPaste(rfbRef, stopped) {
  const confirm = useConfirm();
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState(null); // of the field, null while it is closed

  const type = async (what) => {
    const rfb = rfbRef.current;
    if (!rfb || !what || pasting) return;
    if (what.length > SLOW && !await confirm({ title: 'Paste a long text?', message: `${what.length} characters are typed into the VM one after the other. That takes about ${Math.round(what.length / 100)} seconds.`, confirmLabel: 'Paste' })) return;
    setPasting(true);
    try { await typeIntoVnc(rfb, what, { shouldStop: () => stopped() || rfbRef.current !== rfb }); }
    finally { setPasting(false); }
  };
  const paste = async () => {
    if (!rfbRef.current || pasting) return;
    const copied = await readClipboardText();
    if (copied === null) setText('');
    else type(copied);
  };
  const dialog = text !== null && (
    <Modal
      title="Paste into the VM" onClose={() => setText(null)} onSubmit={() => { setText(null); type(text); }}
      actions={<><Button onClick={() => setText(null)}>Cancel</Button><Button type="submit" kind="primary" disabled={!text}>Type it into the VM</Button></>}
    >
      <p className="text-sm text-gray-400">The browser did not let the portal read the clipboard. Paste the text here instead.</p>
      <Textarea mono autoFocus rows={4} value={text} onChange={(event) => setText(event.target.value)} aria-label="Text for the VM" autoCapitalize="none" autoCorrect="off" spellCheck="false" />
    </Modal>
  );
  return [paste, pasting, dialog];
}
