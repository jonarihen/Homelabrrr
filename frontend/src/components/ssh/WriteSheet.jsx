import { useState } from 'react';
import { Textarea } from '../Field.jsx';
import Modal from '../Modal.jsx';
import { Button } from '../sections.jsx';

// An ordinary text field for what is awkward to type into a terminal on a phone:
// a long command, dictation, or pasting when the browser blocks the clipboard.
export default function WriteSheet({ onSend, onClose }) {
  const [text, setText] = useState('');
  return (
    <Modal
      title="Write or paste text" onClose={onClose} onSubmit={() => onSend(text, true)}
      actions={<><Button disabled={!text} onClick={() => onSend(text, false)}>Insert</Button><Button type="submit" kind="primary" disabled={!text}>Insert and run</Button></>}
    >
      <Textarea mono autoFocus rows={4} value={text} onChange={(event) => setText(event.target.value)} aria-label="Text for the terminal" placeholder="Write here, or hold to paste" autoCapitalize="none" autoCorrect="off" spellCheck="false" />
    </Modal>
  );
}
