import { useState } from 'react';
import api from '../api.js';
import { routeNode } from '../utils/nodeRef.js';
import Modal from './Modal.jsx';
import { diskLabel, diskRemoveBlocker } from '../utils/diskLabel.js';
import { useConfirm } from '../contexts/FeedbackContext.jsx';


export default function VMHardwareModal({ vm, disks, onClose, onSaved }) {
  // Display value only; an untouched field submits the exact MB (see saveCpuMem).
  const initialGb = vm.maxmem ? Math.round(vm.maxmem / 1024 ** 3 * 100) / 100 : 2;
  const vmNode = routeNode(vm);
  const confirm = useConfirm();
  const [tab, setTab] = useState('cpu-mem');
  const [cores, setCores] = useState(vm.maxcpu || vm.cpus || 2);
  // Memory is edited in GB to match the deploy forms; the API still takes MB.
  const [memory, setMemory] = useState(initialGb);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Disk resize state
  const [selectedDisk, setSelectedDisk] = useState(disks[0]?.name || '');
  const [diskAddGb, setDiskAddGb] = useState(10);
  const [diskSaving, setDiskSaving] = useState(false);

  const isRunning = vm.status === 'running';

  const saveCpuMem = async () => {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const body = {};
      const currentCores = vm.maxcpu || vm.cpus;
      const currentMemMb = vm.maxmem ? Math.round(vm.maxmem / 1024 / 1024) : null;

      const memoryMb = parseFloat(memory) === initialGb && currentMemMb ? currentMemMb : Math.round(parseFloat(memory) * 1024);
      if (!(memoryMb > 0)) {
        setError('Enter a valid memory size');
        setSaving(false);
        return;
      }

      if (parseInt(cores) !== currentCores) body.cores = parseInt(cores);
      if (memoryMb !== currentMemMb) body.memory = memoryMb;

      if (!body.cores && !body.memory) {
        setError('No changes to save');
        setSaving(false);
        return;
      }

      await api.put(`/vms/${vmNode}/${vm.vmid}/hardware`, body);
      setSuccess(isRunning ? 'Saved. Changes take effect after VM reboot.' : 'Hardware updated successfully.');
      onSaved?.();
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to update hardware');
    } finally {
      setSaving(false);
    }
  };

  const resizeDisk = async () => {
    if (!selectedDisk || !diskAddGb || diskAddGb < 1) {
      setError('Select a disk and enter a valid size');
      return;
    }
    setDiskSaving(true);
    setError('');
    setSuccess('');
    try {
      await api.put(`/vms/${vmNode}/${vm.vmid}/resize-disk`, {
        disk: selectedDisk,
        size: `+${parseInt(diskAddGb)}G`,
      });
      setSuccess(`Disk ${selectedDisk} expanded by +${diskAddGb}G`);
      onSaved?.();
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to resize disk');
    } finally {
      setDiskSaving(false);
    }
  };

  const removeDisk = async (d) => {
    if (!await confirm({
      title: `Remove ${diskLabel(d)}?`,
      message: `${d.name} (${d.storage}) will be detached and its volume permanently deleted, with all data on it. This cannot be undone.`,
      confirmLabel: `Delete ${d.name}`,
      danger: true,
    })) return;
    setDiskSaving(true);
    setError('');
    setSuccess('');
    try {
      await api.delete(`/vms/${vmNode}/${vm.vmid}/disks/${d.name}`);
      if (selectedDisk === d.name) setSelectedDisk(disks.find((x) => x.name !== d.name)?.name || '');
      setSuccess(`Disk ${d.name} removed and deleted`);
      onSaved?.();
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to remove disk');
    } finally {
      setDiskSaving(false);
    }
  };

  return (
    <Modal title={`Edit Hardware — ${vm.name || `VM ${vm.vmid}`}`} onClose={onClose}>

        {/* Tabs */}
        <div className="flex gap-1 px-5 pt-4">
          <button
            onClick={() => setTab('cpu-mem')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === 'cpu-mem' ? 'bg-blue-600 text-gray-950' : 'text-gray-400 hover:text-white hover:bg-gray-800'
            }`}
          >CPU &amp; Memory</button>
          <button
            onClick={() => setTab('disk')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === 'disk' ? 'bg-blue-600 text-gray-950' : 'text-gray-400 hover:text-white hover:bg-gray-800'
            }`}
          >Disks</button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-4">
          {tab === 'cpu-mem' && (
            <>
              {isRunning && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-yellow-900/20 border border-yellow-700/30">
                  <svg className="w-4 h-4 text-yellow-500 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                  </svg>
                  <p className="text-xs text-yellow-400">VM is running. CPU/memory changes apply on next reboot.</p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-gray-400 mb-1.5">CPU Cores</label>
                  <input
                    type="number"
                    min="1"
                    max="128"
                    value={cores}
                    onChange={(e) => setCores(e.target.value)}
                    className="input"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">Topology auto-calculated to match host</p>
                </div>
                <div>
                  <label className="block text-xs text-gray-400 mb-1.5">Memory (GB)</label>
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={memory}
                    onChange={(e) => setMemory(e.target.value)}
                    className="input"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    {Math.round(parseFloat(memory) * 1024) || 0} MB
                  </p>
                </div>
              </div>

              {/* Quick memory presets */}
              <div className="flex flex-wrap gap-1.5">
                {[512, 1024, 2048, 4096, 8192, 16384, 32768].map((mb) => (
                  <button
                    key={mb}
                    type="button"
                    onClick={() => setMemory(mb / 1024)}
                    className={`text-[11px] px-2 py-1 rounded-md border transition-colors ${
                      parseFloat(memory) === mb / 1024
                        ? 'border-blue-500 bg-blue-500/15 text-blue-300'
                        : 'border-gray-700 text-gray-500 hover:text-white hover:border-gray-600'
                    }`}
                  >
                    {mb >= 1024 ? `${mb / 1024}G` : `${mb}M`}
                  </button>
                ))}
              </div>

              <button
                onClick={saveCpuMem}
                disabled={saving}
                className="w-full btn-primary rounded-lg py-2.5 text-sm font-medium"
              >
                {saving ? 'Saving...' : 'Save CPU & Memory'}
              </button>
            </>
          )}

          {tab === 'disk' && (
            <>
              {disks.length === 0 ? (
                <p className="text-gray-500 text-sm text-center py-4">No disks found</p>
              ) : (
                <>
                  <div>
                    <label className="block text-xs text-gray-400 mb-1.5">Disk</label>
                    <select
                      value={selectedDisk}
                      onChange={(e) => setSelectedDisk(e.target.value)}
                      className="input"
                    >
                      {disks.map((d) => (
                        <option key={d.name} value={d.name}>
                          {diskLabel(d)}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-gray-500 mt-1 font-mono break-all">
                      {selectedDisk} {disks.find((d) => d.name === selectedDisk)?.storage}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs text-gray-400 mb-1.5">Expand by (GB)</label>
                    <input
                      type="number"
                      min="1"
                      value={diskAddGb}
                      onChange={(e) => setDiskAddGb(e.target.value)}
                      className="input"
                    />
                    <p className="text-[11px] text-gray-500 mt-1">Disk resize is incremental and cannot be undone</p>
                  </div>

                  <button
                    onClick={resizeDisk}
                    disabled={diskSaving}
                    className="w-full btn-primary rounded-lg py-2.5 text-sm font-medium"
                  >
                    {diskSaving ? 'Resizing...' : `Expand ${selectedDisk} by +${diskAddGb}G`}
                  </button>

                  <div className="pt-3 border-t border-gray-800">
                    <p className="text-xs text-gray-400 mb-1.5">Remove a disk</p>
                    <ul className="space-y-1.5">
                      {disks.map((d) => {
                        const blocker = diskRemoveBlocker(d, { vmid: vm.vmid, isRunning, canRemove: !!vm.canDelete });
                        return (
                          <li key={d.name} className="flex items-center justify-between gap-3 bg-gray-900/50 rounded-lg px-3 py-2">
                            <span className="text-xs text-gray-300 truncate" title={`${d.name} ${d.storage}`}>{diskLabel(d)}</span>
                            <span title={blocker || undefined}>
                              <button
                                type="button"
                                onClick={() => removeDisk(d)}
                                disabled={!!blocker || diskSaving}
                                aria-label={`Remove ${d.name}`}
                                className="text-[11px] px-2 py-1 rounded-md border border-red-700/50 text-red-400 hover:bg-red-900/30 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                              >Remove</button>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="text-[11px] text-gray-500 mt-1">The VM must be stopped and have no snapshots.</p>
                  </div>
                </>
              )}
            </>
          )}

          {error && <p role="alert" className="text-xs text-red-400 bg-red-900/20 rounded-lg p-2.5">{error}</p>}
          {success && <p className="text-xs text-green-400 bg-green-900/20 rounded-lg p-2.5">{success}</p>}
        </div>
    </Modal>
  );
}
