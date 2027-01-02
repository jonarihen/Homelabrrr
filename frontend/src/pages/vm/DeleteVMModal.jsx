import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api.js';
import Callout from '../../components/Callout.jsx';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Field, { Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';

export default function DeleteVMModal({ vm, node, onClose }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const expected = vm.name || `VM ${vm.vmid}`;
  const confirmed = confirmText.trim() === expected;

  const doDelete = async () => {
    setDeleting(true); setError('');
    try {
      const r = await api.delete(`/vms/${node}/${vm.vmid}`);
      const failed = r.data?.failedBackups?.length || 0;
      if (failed > 0) {
        toast.error(`${expected} is deleted, but ${failed} of its backups could not be removed. Ask an administrator to look at the backup storage.`);
      }
      // A console that is still open in the page asks nothing any more.
      navigate('/dashboard', { state: { deleted: true } });
    } catch (e) {
      setError(e.response?.data?.error || 'Could not delete the VM. Try again.');
      setDeleting(false);
    }
  };

  return (
    <Modal
      title={`Delete ${expected}`} onClose={deleting ? () => {} : onClose} size="sm"
      actions={<>
        <Button onClick={onClose} disabled={deleting}>Cancel</Button>
        <Button kind="destroy" onClick={doDelete} disabled={!confirmed} busy={deleting}>Delete VM</Button>
      </>}
    >
      <Callout tone="danger" title="This cannot be undone">
        <strong className="font-medium text-gray-100">{expected}</strong> (ID {vm.vmid}) is destroyed with its disks and <strong className="font-medium text-gray-100">all of its backups</strong>. If it is running, it is switched off first.
      </Callout>
      <Field label={<>Type <span className="font-mono text-gray-100">{expected}</span> to confirm</>}>
        <Input mono value={confirmText} onChange={(e) => setConfirmText(e.target.value)} disabled={deleting} autoFocus autoCapitalize="none" autoComplete="off" spellCheck="false" />
      </Field>
      <ErrorCallout error={error} />
      {deleting && <p role="status" className="text-xs text-gray-400">This can take a few minutes. Keep the page open.</p>}
    </Modal>
  );
}
