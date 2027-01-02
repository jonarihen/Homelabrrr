import { test, expect } from '@playwright/test';

test.use({ timezoneId: 'Europe/Copenhagen' });

// What the dialogs of the VM page send, and what they ask first.
const backup = { volid: 'nas:backup/vzdump-qemu-101-2027_01_01.vma.zst', storage: 'nas', size: 2 ** 30, ctime: 1798800000, format: 'vma.zst' };
const config = { boot: 'order=scsi0', scsi0: 'local-lvm:vm-101-disk-1,size=32G', scsi1: 'local-lvm:vm-101-disk-2,size=8G' };
const files = { '/': [{ filepath: 'ZHJpdmU=', text: 'drive-scsi0', type: 'v', leaf: 0 }], 'ZHJpdmU=': [{ filepath: 'ZXRj', text: 'etc', type: 'd', leaf: 0 }, { filepath: 'aG9zdHM=', text: 'hosts', type: 'f', leaf: 1, size: 2048 }] };

async function openVm(page, path, { vm = {} } = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const at = url.pathname;
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    if (at === '/api/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: { canEditVmHardware: true } });
    if (at.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', type: 'qemu', status: 'stopped', canDelete: true, maxcpu: 2, maxmem: 4 * 2 ** 30, ...vm });
    if (at.endsWith('/config')) return json(config);
    if (at.endsWith('/backups')) return json([backup]);
    if (at.endsWith('/backup-storages')) return json([{ storage: 'nas', type: 'nfs', total: 100, used: 90 }, { storage: 'pbs', type: 'pbs' }]);
    if (at.includes('/backup-files/')) return json(files[url.searchParams.get('filepath')]);
    if (at.endsWith('/schedule')) return json({ schedule: null });
    if (at.endsWith('/cloudinit')) return json({ canReset: true, ciuser: 'ubuntu' });
    if (request.method() !== 'GET') {
      sent.push([request.method(), at.split('/101/')[1], request.postDataJSON()]);
      return json({ ok: true, changedPassword: true, rebooted: false });
    }
    return json([]);
  });
  await page.goto(`/vm/2~pve/101/${path}`);
  return sent;
}
const dialog = (page) => page.getByRole('dialog');

test('a restore names what is lost and starts on Cancel', async ({ page }) => {
  const sent = await openVm(page, 'backups');
  await expect(page.getByText('nas: 1 backup, 1.00 GB, 90% full')).toBeVisible();
  await page.getByRole('button', { name: 'Restore the backup from 1 Jan 2027, 11:40' }).click();
  await expect(dialog(page)).toContainText('Everything on web-01 is replaced');
  await expect(dialog(page)).toContainText('It goes back to the backup from 1 Jan 2027, 11:40.');
  await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  expect(sent).toEqual([]);

  await page.getByRole('button', { name: /^Restore the backup/ }).click();
  await dialog(page).getByLabel('Storage for the disks').selectOption('pbs');
  await dialog(page).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Putting back the backup from 1 Jan 2027, 11:40')).toBeVisible();
  expect(sent).toEqual([['POST', 'restore', { archive: backup.volid, storage: 'pbs' }]]);
});

test('a backup is started with the choices of the form, also on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const sent = await openVm(page, 'backups');
  await page.getByRole('button', { name: 'New backup' }).click();
  await dialog(page).getByLabel('Storage').selectOption('pbs');
  await dialog(page).getByLabel(/^While it is made/).selectOption('stop');
  await dialog(page).getByLabel(/^Notes/).fill('before PHP 9');
  await dialog(page).getByRole('button', { name: 'Start backup' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(sent).toEqual([['POST', 'backup', { storage: 'pbs', mode: 'stop', compress: 'zstd', notes: 'before PHP 9' }]]);
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
});

test('single files are found in a backup and downloaded', async ({ page }) => {
  await openVm(page, 'backups');
  await page.getByRole('button', { name: /^Files in the backup/ }).click();
  await dialog(page).getByRole('button', { name: 'drive-scsi0' }).click();
  await expect(dialog(page).getByText('2 KB')).toBeVisible();
  await page.evaluate(() => { window.open = (url) => { window.opened = url; }; });
  await dialog(page).getByRole('button', { name: 'Download hosts' }).click();
  expect(await page.evaluate(() => window.opened)).toBe('/api/vms/2~pve/101/backup-download/nas/nas:backup/vzdump-qemu-101-2027_01_01.vma.zst?filepath=aG9zdHM%3D&type=f');
  await dialog(page).getByRole('navigation', { name: 'Folder' }).getByRole('button', { name: 'Disks' }).click();
  await expect(dialog(page).getByRole('button', { name: 'drive-scsi0' })).toBeVisible();
});

test('hardware sends only what changed, and removing a disk asks first', async ({ page }) => {
  const sent = await openVm(page, 'settings');
  await page.getByRole('button', { name: 'Change hardware' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Save' })).toBeDisabled();
  await expect(dialog(page).getByText('Boot disk: cannot be removed')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Remove scsi1' }).click();
  await expect(page.getByRole('dialog', { name: 'Remove disk scsi1?' })).toContainText('with all data on it');
  await page.getByRole('button', { name: 'Delete disk' }).click();
  await expect(page.getByText('Disk scsi1 of web-01 is deleted.')).toBeVisible();
  await dialog(page).getByRole('button', { name: '8', exact: true }).click();
  await expect(dialog(page).getByLabel('Memory in GB')).toHaveValue('8');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('web-01 has its new hardware.')).toBeVisible();
  expect(sent).toEqual([['DELETE', 'disks/scsi1', null], ['PUT', 'hardware', { memory: 8192 }]]);
});

test('a new password is checked first, and the page says when it applies', async ({ page }) => {
  const sent = await openVm(page, 'settings');
  await page.getByRole('button', { name: 'Reset' }).click();
  await dialog(page).getByLabel(/^New password/).fill('a better password');
  await dialog(page).getByLabel('Start the VM now to apply').uncheck();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page)).toContainText('web-01 takes the new password at its next reboot.');
  expect(sent).toEqual([['POST', 'cloudinit-credentials', { reboot: false, password: 'a better password' }]]);
});

test('a VM is only deleted after its name has been typed', async ({ page }) => {
  const sent = await openVm(page, 'settings');
  await page.getByRole('button', { name: 'Delete VM' }).click();
  const remove = dialog(page).getByRole('button', { name: 'Delete VM' });
  await expect(remove).toBeDisabled();
  await dialog(page).getByLabel('Type web-01 to confirm').fill('web-0');
  await expect(remove).toBeDisabled();
  await dialog(page).getByLabel('Type web-01 to confirm').fill('web-01');
  await remove.click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(sent).toHaveLength(1);
});

test('a dialog with something typed stays open until one of its buttons, and while it works', async ({ page }) => {
  await openVm(page, 'backups');
  const open = async () => page.getByRole('button', { name: 'New backup' }).click();
  await open();
  // Nothing typed yet: a click beside it closes it. Letting go there after selecting text does not.
  const notes = dialog(page).getByLabel(/^Notes/);
  const box = await notes.boundingBox();
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(10, 400);
  await page.mouse.up();
  await expect(dialog(page)).toBeVisible();
  await page.mouse.click(10, 400);
  await expect(dialog(page)).toHaveCount(0);

  await open();
  await notes.fill('before PHP 9');
  await page.mouse.click(10, 400);
  await expect(notes).toHaveValue('before PHP 9');

  let refuse;
  await page.route('**/101/backup', (route) => { refuse = () => route.fulfill({ status: 500, json: { error: 'The storage is full.' } }); });
  await dialog(page).getByRole('button', { name: 'Start backup' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect.poll(() => !!refuse).toBe(true);
  refuse();
  await expect(dialog(page).getByRole('alert')).toContainText('The storage is full.');
  await expect(notes).toHaveValue('before PHP 9');
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toHaveCount(0);
});

test('a backup can be started when the storages come after the dialog', async ({ page }) => {
  const sent = await openVm(page, 'backups');
  let answer;
  const answered = new Promise((resolve) => { answer = resolve; });
  await page.route('**/backup-storages', async (route) => { await answered; await route.fulfill({ json: [{ storage: 'nas', type: 'nfs' }] }); });
  await page.reload();
  await page.getByRole('button', { name: 'New backup' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Start backup' })).toBeDisabled();
  await expect(dialog(page).getByText('There is no backup storage')).toHaveCount(0);
  answer();
  await dialog(page).getByRole('button', { name: 'Start backup' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(sent[0][2].storage).toBe('nas');
});
