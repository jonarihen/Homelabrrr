import { useState } from 'react';
import api from '../api.js';
import { useConfirm, useToast } from '../contexts/FeedbackContext.jsx';
import { diskLabel, diskRemoveBlocker } from '../utils/diskLabel.js';
import { routeNode } from '../utils/nodeRef.js';
import Callout from './Callout.jsx';
import ErrorCallout from './ErrorCallout.jsx';
import Field, { Input } from './Field.jsx';
import Modal from './Modal.jsx';
import { Button, Row, Rows } from './sections.jsx';
import { Segmented } from './Tabs.jsx';

const SIZES = [1, 2, 4, 8, 16, 32].map((value) => ({ value, label: value }));

export default function VMHardwareModal({ vm, disks, onClose, onSaved }) {
  const confirm = useConfirm();
  const toast = useToast();
  const base = `/vms/${routeNode(vm)}/${vm.vmid}`;
  const name = vm.name || `VM ${vm.vmid}`;
  const isRunning = vm.status === 'running';
  // Shown rounded; an untouched field keeps the exact number of MB.
  const nowCores = vm.maxcpu || vm.cpus;
  const nowMb = vm.maxmem ? Math.round(vm.maxmem / 1024 ** 2) : null;
  const nowGb = vm.maxmem ? Math.round(vm.maxmem / 1024 ** 3 * 100) / 100 : 2;
  const [cores, setCores] = useState(nowCores || 2);
  const [memory, setMemory] = useState(nowGb);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState(null);

  const memoryMb = Number(memory) === nowGb && nowMb ? nowMb : Math.round(Number(memory) * 1024);
  const changes = { ...(Number(cores) !== nowCores && { cores: Number(cores) }), ...(memoryMb !== nowMb && { memory: memoryMb }) };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.put(`${base}/hardware`, changes);
      toast.success(isRunning ? `Saved. ${name} uses it after the next reboot.` : `${name} has its new hardware.`);
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  const removeDisk = async (disk) => {
    if (!await confirm({
      title: `Remove disk ${disk.name}?`,
      message: `${diskLabel(disk)} is taken off ${name} and deleted, with all data on it. This cannot be undone.`,
      confirmLabel: 'Delete disk',
      danger: true,
    })) return;
    setRemoving(disk.name);
    setError(null);
    try {
      await api.delete(`${base}/disks/${disk.name}`);
      toast.success(`Disk ${disk.name} of ${name} is deleted.`);
      onSaved?.();
    } catch (err) { setError(err); }
    finally { setRemoving(''); }
  };

  return (
    <Modal
      title={`Hardware of ${name}`} onClose={onClose} onSubmit={save}
      actions={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={saving} disabled={!Object.keys(changes).length}>Save</Button></>}
    >
      {isRunning && <Callout>{name} is running. A new processor or memory size applies after the next reboot.</Callout>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Processor cores"><Input type="number" required min="1" max="128" value={cores} onChange={(e) => setCores(e.target.value)} /></Field>
        <div>
          <Field label="Memory in GB"><Input type="number" required min="0.5" step="any" value={memory} onChange={(e) => setMemory(e.target.value)} /></Field>
          <Segmented label="Common sizes in GB" options={SIZES} value={Number(memory)} onChange={setMemory} className="mt-2 w-full [&>button]:flex-1 [&>button]:px-0" />
        </div>
      </div>

      {disks.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs text-gray-400">Disks</h3>
          <Rows>
            {disks.map((disk) => {
              const blocker = diskRemoveBlocker(disk, { vmid: vm.vmid, isRunning, canRemove: !!vm.canDelete });
              return (
                <Row key={disk.name} title={diskLabel(disk)} about={blocker}>
                  {!blocker && <Button size="small" kind="danger" aria-label={`Remove ${disk.name}`} onClick={() => removeDisk(disk)} busy={removing === disk.name} disabled={!!removing}>Remove</Button>}
                </Row>
              );
            })}
          </Rows>
          <p className="mt-1.5 text-xs text-gray-400">A disk can only be removed while the VM is off and has no snapshots.</p>
        </div>
      )}
      <ErrorCallout error={error} fallback="Could not change the hardware. Try again." />
    </Modal>
  );
}
