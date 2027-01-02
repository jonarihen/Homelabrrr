import { useEffect, useState } from 'react';
import api from '../../api.js';
import ErrorCallout from '../../components/ErrorCallout.jsx';
import Modal from '../../components/Modal.jsx';
import { Button } from '../../components/sections.jsx';
import { useToast } from '../../contexts/FeedbackContext.jsx';
import { sizeInGb } from '../../utils/diskLabel.js';
import { routeNode } from '../../utils/nodeRef.js';
import { InputField } from './widgets.jsx';

export default function GrowDiskModal({ vm, disk, onClose, onSaved }) {
  const toast = useToast();
  const current = sizeInGb(disk.size) || 0;
  const smallest = Math.floor(current) + 1;
  const [typed, setTyped] = useState(null);
  const [left, setLeft] = useState(null); // GB in the person's own quota; null: no limit, or not theirs to spend
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  // 10 GB more to start with, or what the quota still has.
  const size = typed ?? String(Math.max(smallest, Math.round(current) + Math.min(10, left ?? 10)));
  const name = vm.name || `VM ${vm.vmid}`;
  const ownVm = !!vm.canDelete;

  useEffect(() => {
    if (!ownVm) return;
    api.get('/provision/quota').then(({ data }) => {
      if (data?.limits?.maxStorageGb != null) setLeft(Math.max(0, Math.floor(data.limits.maxStorageGb - data.usage.diskGb)));
    }).catch(() => {});
  }, [ownVm]);

  const grow = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.put(`/vms/${routeNode(vm)}/${vm.vmid}/resize-disk`, { disk: disk.name, size: `${Number(size)}G` });
      toast.success(`${disk.name} of ${name} now has ${Number(size)} GB.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  return (
    <Modal title={`Grow disk ${disk.name} of ${name}`} onClose={onClose} size="sm">
      <form onSubmit={grow} className="space-y-4 p-5">
        <div>
          <InputField label="New size in GB" type="number" min={smallest} step="1" required value={size} onChange={setTyped} />
          <p className="mt-1.5 text-xs text-gray-400">
            It has {Math.round(current * 10) / 10} GB now.{left !== null && ` Your storage quota has ${left} GB left.`}
          </p>
        </div>
        <ul className="list-disc space-y-1.5 pl-4 text-xs text-gray-300">
          <li>This cannot be undone. A disk cannot be made smaller again.</li>
          <li>The disk grows, not the file system on it. Most cloud images take the new space at the next boot. In other systems, grow the partition and the file system yourself.</li>
        </ul>
        <ErrorCallout error={error} fallback="Could not grow the disk. Try again." />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={saving}>{saving ? 'Growing…' : 'Grow disk'}</Button>
        </div>
      </form>
    </Modal>
  );
}
