import ErrorCallout from './ErrorCallout.jsx';
import Modal from './Modal.jsx';
import { Button } from './sections.jsx';

/** A dialog with a form: its fields, what went wrong, Cancel, and the button named after what it does. */
export default function FormDialog({ title, size, submit, kind = 'primary', busy = false, disabled = false, error, onSubmit, onClose, children }) {
  return (
    <Modal title={title} size={size} onClose={onClose} busy={busy} onSubmit={onSubmit} actions={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="submit" kind={kind} busy={busy} disabled={disabled}>{submit}</Button>
    </>}>
      {children}
      <ErrorCallout error={error} />
    </Modal>
  );
}
