import Modal from './Modal.jsx';
import { Button } from './sections.jsx';

// Rendered by FeedbackProvider; call sites use useConfirm() instead.
// Enter submits (confirms) unless focus is on Cancel, which is where a danger
// dialog starts so a stray Enter or Space takes the safe choice.
export default function ConfirmDialog({ title, message, confirmLabel, cancelLabel, danger, onConfirm, onCancel }) {
  return (
    <Modal title={title} onClose={onCancel} size="sm" onSubmit={onConfirm} actions={<>
      <Button onClick={onCancel} autoFocus={danger}>{cancelLabel}</Button>
      <Button type="submit" kind={danger ? 'destroy' : 'primary'} autoFocus={!danger}>{confirmLabel}</Button>
    </>}>
      {message && <p className="whitespace-pre-line break-words text-sm text-gray-400">{message}</p>}
    </Modal>
  );
}
