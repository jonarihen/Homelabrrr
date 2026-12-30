import { useState } from 'react';
import Modal from '../Modal.jsx';

// An ordinary text field for what is awkward to type into a terminal on a phone:
// a long command, dictation, or pasting when the browser blocks the clipboard.
export default function WriteSheet({ onSend, onClose }) {
  const [text, setText] = useState('');
  return (
    <Modal title="Write or paste text" onClose={onClose}>
      <form className="space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); onSend(text, true); }}>
        <textarea autoFocus rows={4} value={text} onChange={(event) => setText(event.target.value)} aria-label="Text for the terminal" placeholder="Write here, or hold to paste" autoCapitalize="none" autoCorrect="off" spellCheck="false" className="input font-mono" />
        <div className="flex justify-end gap-3 text-sm">
          <button type="button" disabled={!text} onClick={() => onSend(text, false)} className="min-h-11 border border-gray-700 px-4 text-gray-200 disabled:opacity-40">Insert</button>
          <button type="submit" disabled={!text} className="btn-primary min-h-11 px-4 font-medium">Insert and run</button>
        </div>
      </form>
    </Modal>
  );
}
