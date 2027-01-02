import test from 'node:test';
import assert from 'node:assert/strict';
import { diskLabel, bootDiskKeys, canGrow, diskRemoveBlocker, sizeInGb, vmDisks } from './diskLabel.js';

test('friendly disk label', () => {
  assert.equal(diskLabel({ name: 'scsi0', storage: 'local-lvm:vm-101-disk-0', size: '32G' }), 'SCSI 0 · local-lvm · 32G');
  assert.equal(diskLabel({ name: 'efidisk0', storage: 'local-lvm:vm-101-disk-1', size: '4M' }), 'EFI disk 0 · local-lvm · 4M');
});

test('edge values', () => {
  assert.equal(diskLabel({ name: 'scsi1', storage: 'ceph:vm-100-disk-0', size: '10G' }), 'SCSI 1 · ceph · 10G');
  // loadDisks keeps only the text before the first comma
  assert.equal(diskLabel({ name: 'virtio0', storage: 'local-lvm:0', size: '8G' }), 'VIRTIO 0 · local-lvm · 8G');
  assert.equal(diskLabel({ name: 'scsi0', storage: 'local-lvm:vm-1-disk-0', size: '—' }), 'SCSI 0 · local-lvm · —');
  assert.equal(diskLabel({ name: 'tpmstate0', storage: 'local-lvm:vm-1-disk-2', size: '4M' }), 'TPM state 0 · local-lvm · 4M');
  assert.equal(diskLabel({ name: 'scsi2', storage: '/dev/disk/by-id/x', size: '1T' }), 'SCSI 2 · /dev/disk/by-id/x · 1T');
});

test('boot disks come from the boot order, then bootdisk, then the first disk across buses', () => {
  const disk = 'local-lvm:vm-1-disk-0,size=8G';
  assert.deepEqual([...bootDiskKeys({ boot: 'order=virtio1;ide2;net0', virtio1: disk })], ['virtio1', 'ide2', 'net0']);
  assert.ok(bootDiskKeys({ boot: 'cdn', bootdisk: 'sata0', sata0: disk }).has('sata0'));
  const fallback = bootDiskKeys({ boot: 'order=ide2;net0', ide2: 'local:iso/x.iso,media=cdrom', scsi1: disk, sata3: disk });
  assert.ok(fallback.has('sata3') && !fallback.has('scsi1'));
});

test('remove blockers', () => {
  const ok = { vmid: 1, isRunning: false, canRemove: true };
  assert.equal(diskRemoveBlocker({ name: 'scsi1', storage: 'local-lvm:vm-1-disk-1' }, ok), '');
  assert.equal(diskRemoveBlocker({ name: 'scsi1', storage: 'local:1/vm-1-disk-1.qcow2' }, ok), '');
  assert.equal(diskRemoveBlocker({ name: 'scsi1', storage: 'local-lvm:vm-1-disk-1' }, { ...ok, canRemove: false }), 'Only the VM owner can remove disks');
  assert.equal(diskRemoveBlocker({ name: 'scsi0', storage: 'local-lvm:vm-1-disk-0', boot: true }, ok), 'Boot disk: cannot be removed');
  assert.equal(diskRemoveBlocker({ name: 'ide2', storage: 'local-lvm:vm-1-cloudinit' }, ok), 'Not a data disk');
  assert.equal(diskRemoveBlocker({ name: 'efidisk0', storage: 'local-lvm:vm-1-disk-2' }, ok), 'Not a data disk');
  assert.match(diskRemoveBlocker({ name: 'scsi2', storage: '/dev/disk/by-id/ata-x' }, ok), /Not a volume owned/);
  assert.match(diskRemoveBlocker({ name: 'scsi2', storage: 'local-lvm:vm-11-disk-0' }, ok), /Not a volume owned/);
  assert.equal(diskRemoveBlocker({ name: 'scsi1', storage: 'local-lvm:vm-1-disk-1' }, { ...ok, isRunning: true }), 'Stop the VM to remove disks');
});

test('the disks of a VM leave out CD drives and the cloud-init drive', () => {
  const names = (config) => vmDisks(config).map((disk) => disk.name);
  const config = { boot: 'order=scsi0', scsi0: 'local-lvm:vm-1-disk-0,size=32G', scsi1: 'cloudinit-pool:vm-1-disk-1,size=8G', net0: 'virtio=BC:24:11:00:00:00', scsihw: 'virtio-scsi-single' };
  assert.deepEqual(vmDisks(config), [
    { name: 'scsi0', storage: 'local-lvm:vm-1-disk-0', size: '32G', boot: true }, { name: 'scsi1', storage: 'cloudinit-pool:vm-1-disk-1', size: '8G', boot: false },
  ]);
  for (const drive of ['local-lvm:vm-1-cloudinit,media=cdrom,size=4M', 'local-lvm:vm-1-cloudinit,size=4M', 'local:1/vm-1-cloudinit.qcow2', 'local-lvm:cloudinit', 'none,media=cdrom', 'none', 'local:iso/x.iso,media=cdrom,size=1G']) {
    assert.deepEqual(names({ ...config, ide2: drive }), ['scsi0', 'scsi1'], drive);
  }
  assert.deepEqual(names({ rootfs: 'local-lvm:vm-1-disk-0,size=8G', mp0: 'local-lvm:vm-1-disk-1,mp=/srv,size=4G' }), ['rootfs', 'mp0']);
  assert.deepEqual(vmDisks(null), []);
});

test('the size of a disk in GB, and which drives can grow', () => {
  assert.deepEqual(['32G', '512M', '1.5T', '3670016K', '—', undefined].map(sizeInGb), [32, 0.5, 1536, 3.5, null, null]);
  // Sizes that are no whole number of GB, as after importing an image.
  for (const size of ['32.5G', '1.5T', '3670016K']) {
    const [disk] = vmDisks({ scsi0: `local-lvm:vm-1-disk-0,size=${size}` });
    assert.deepEqual([disk.size, canGrow(disk)], [size, true]);
  }
  const grows = (name, size = '32G') => canGrow({ name, size });
  assert.deepEqual([grows('scsi0'), grows('virtio1'), grows('efidisk0'), grows('rootfs'), grows('scsi1', '—')], [true, true, false, false, false]);
});
