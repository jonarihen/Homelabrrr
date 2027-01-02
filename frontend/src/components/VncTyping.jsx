import { useTouch } from '../utils/touchDevice.js';
import { barLook } from './ssh/bar.jsx';

/** Says whether keys go to the VM, and switches that: the visible way into the screen and out of it. */
export default function VncTyping({ typing, button, enter, leave }) {
  if (useTouch()) return null; // there VncKeys.jsx has the keyboard
  return (
    <button ref={button} type="button" onClick={typing ? leave : enter} className={`${barLook} ${typing ? '' : 'text-orange-400!'}`}>
      {typing ? <span>Keys go to the VM. <kbd className="font-mono text-xs">Shift+F12</kbd> to leave</span> : 'Type into the VM'}
    </button>
  );
}

// A click on the toolbar keeps the keyboard in the VM, so that one can go on typing
// after Ctrl+Alt+Del or a paste.
export const keepTyping = (screen) => (event) => { if (screen.typing) event.preventDefault(); };
