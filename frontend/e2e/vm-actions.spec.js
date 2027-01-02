import { test, expect } from '@playwright/test';

const config = { boot: 'order=scsi0', scsi0: 'local-lvm:vm-101-disk-1,size=32G', scsi1: 'local-lvm:vm-101-disk-2,size=8G', ide2: 'local-lvm:vm-101-cloudinit,size=4M', efidisk0: 'local-lvm:vm-101-disk-0,size=4M' };
const lease = { hasLease: true, status: 'expiring', daysRemaining: 3, expiresAt: '2027-01-05T00:00:00Z' };
const backup = { volid: 'nas:backup/vzdump-qemu-101-2027_01_01.vma.zst', storage: 'nas', size: 2 ** 30, ctime: 1798800000, format: 'vma.zst' };

async function openVm(page, path = '') {
  const seen = { actions: [], renewals: 0, vm: { status: 'running', uptime: 86400, lease } };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname;
    const json = (value) => route.fulfill({ json: value });
    if (at === '/api/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (at.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', type: 'qemu', maxcpu: 4, maxmem: 4 * 2 ** 30, mem: 2 ** 30, cpu: 0.1, ...seen.vm });
    if (at.endsWith('/config')) return json(config);
    if (at.endsWith('/action')) { seen.actions.push(request.postDataJSON().action); return json({ ok: true }); }
    if (at.endsWith('/lease/renew')) { seen.renewals += 1; seen.vm.lease = { ...lease, status: 'active', daysRemaining: 30 }; return json({ ok: true, lease: seen.vm.lease }); }
    if (at.endsWith('/backups')) return json([backup]);
    if (at.endsWith('/schedule')) return json({ schedule: null });
    return json([]);
  });
  await page.clock.install({ time: new Date('2027-01-02T12:00:00Z') });
  await page.goto(`/vm/2~pve/101${path}`);
  return seen;
}
const dialogOf = (page) => page.getByRole('dialog');

test('a reboot asks first, from the menu and from the Power tab, and says when it is over', async ({ page }) => {
  const seen = await openVm(page, '/power');
  const header = page.locator('header').filter({ has: page.getByRole('heading', { name: 'web-01' }) });
  await page.getByRole('button', { name: 'Power', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Reboot' }).click();
  await expect(dialogOf(page)).toContainText('Reboot web-01? Everything that runs in it is interrupted');
  await dialogOf(page).getByRole('button', { name: 'Cancel' }).click();
  expect(seen.actions).toEqual([]);

  await page.getByRole('button', { name: 'Reboot', exact: true }).click();
  await expect(dialogOf(page)).toContainText('Reboot web-01?');
  await dialogOf(page).getByRole('button', { name: 'Reboot' }).click();
  await expect(header.getByRole('status')).toContainText(['Rebooting…']);
  await expect.poll(() => seen.actions).toEqual(['reboot']);

  // Still shutting down, then off, then back.
  await page.clock.runFor(10000);
  await expect(header.getByText('Rebooting…')).toBeVisible();
  seen.vm = { ...seen.vm, status: 'stopped', uptime: 0 };
  await page.clock.runFor(5000);
  await expect(header.getByRole('button', { name: 'Start' })).toBeDisabled();
  seen.vm = { ...seen.vm, status: 'running', uptime: 2 };
  await page.clock.runFor(5000);
  await expect(page.getByText(/^web-01 has rebooted\./)).toBeVisible();
  await expect(header.getByText('Rebooting…')).toHaveCount(0);
});

test('a shutdown that hangs can be stopped, and the page says that it hangs', async ({ page }) => {
  const seen = await openVm(page, '/power');
  await page.getByRole('button', { name: 'Shut down' }).click();
  await expect(dialogOf(page)).toContainText('Shut down web-01?');
  await dialogOf(page).getByRole('button', { name: 'Shut down' }).click();
  await expect(page.getByRole('button', { name: 'Shutting down…' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
  await page.clock.fastForward(205000);
  await page.clock.runFor(3000);
  await expect(page.getByText(/web-01 has not shut down after 3 minutes/)).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  // Enter takes the safe choice where something can be lost.
  await expect(dialogOf(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialogOf(page).getByRole('button', { name: 'Stop' }).click();
  seen.vm = { ...seen.vm, status: 'stopped', uptime: 0 };
  await page.clock.runFor(3000);
  await expect(page.getByText('web-01 is off.')).toBeVisible();
  expect(seen.actions).toEqual(['shutdown', 'stop']);
});

test('renewing the lease is answered, and the disk count leaves out drives that are no disks', async ({ page }) => {
  const seen = await openVm(page);
  await expect(page.getByText('first of 2 disks')).toBeVisible();
  await page.getByRole('button', { name: 'Renew lease' }).click();
  await expect(page.getByText('Lease renewed. Expires in 30 days.')).toBeVisible();
  expect(seen.renewals).toBe(1);
});

test('what can be done with a backup is written on the buttons, also on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await openVm(page, '/backups');
  const backups = page.getByText('vzdump-qemu-101-2027_01_01.vma.zst');
  await expect(backups).toBeVisible();
  await backups.scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Files' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Files' })).toBeInViewport();
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText(/overwrite the entire VM/)).toBeVisible();
});
