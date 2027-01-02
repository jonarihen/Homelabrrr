import { test, expect } from '@playwright/test';

// Who owns which VM, its tags and its way to another host, against a mocked API.
const vm = (vmid, name, username, extra) => ({ vmid, name, node: 'pve1', nodeRef: '1~pve1', hostId: 1, hostName: 'rack-a', type: 'qemu', status: 'running', assignment: username ? { id: vmid, user_id: 5, username } : null, ...extra });
const vms = [vm(104, 'web-01', 'maja'), vm(101, 'api-01', 'erik'), vm(110, 'spare', null), vm(109, 'old-test', null, { status: 'stopped' })];
const plan = {
  mode: 'adopt', sharedStorages: [{ sourceId: 'nfs', targetId: 'nfs' }], storageCompatibility: [{ storage: 'slow', severity: 'error', reason: 'slow cannot take raw disks' }], warnings: [],
  disks: [{ key: 'scsi0', storage: 'local-lvm', sizeGb: 32, action: 'copy' }, { key: 'scsi1', storage: 'nfs', sizeGb: 2048, action: 'remount' }],
};

async function open(page, { user = { isAdmin: true, permissions: {} }, sync = { paused: false, intervalHours: 6, lastRun: null }, answers = {}, migrations = [] } = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname.replace(/^\/api/, ''));
    if (request.method() !== 'GET') {
      const body = request.postDataJSON();
      sent.push([request.method(), path, body]);
      return route.fulfill(answers[path]?.(body) || { json: {} });
    }
    const replies = {
      '/auth/me': { id: 1, username: 'owner', twoFactorEnabled: true, ...user },
      '/admin/vms': vms, '/admin/tag-sync/status': sync, '/migrate': migrations, '/admin/pve-hosts': [{ id: 1 }, { id: 2 }],
      '/provision/nodes': [{ node: 'pve1', nodeRef: '1~pve1', hostId: 1, hostName: 'rack-a', status: 'online' }, { node: 'edge1', nodeRef: '2~edge1', hostId: 2, hostName: 'edge', status: 'online' }],
      '/provision/nodes/2~edge1/storages': [{ storage: 'nfs', content: 'images', avail: 0 }, { storage: 'fast', content: 'images', avail: 0 }, { storage: 'slow', content: 'images', avail: 0 }],
      '/provision/nodes/2~edge1/networks': [{ iface: 'vmbr0' }],
      '/migrate/plan/1~pve1/104': plan, '/migrate/plan/1~pve1/109': plan,
      '/migrate/9': { id: 9, mode: 'adopt', status: 'ok', targetHostName: 'edge', status_detail: 'Nothing is left behind.', steps: [{ key: 'create', label: 'Creating VM on target', status: 'done' }] },
    };
    return route.fulfill({ json: replies[path] ?? [] });
  });
  await page.goto('/admin/assignments');
  return sent;
}
const names = (page) => page.getByRole('table', { name: 'VMs' }).getByRole('row').getByRole('cell').evaluateAll((cells) => [...new Set(cells.map((cell) => cell.parentElement.cells[0].textContent))]);

test('the VMs of nobody come first, and can be claimed together', async ({ page }) => {
  const sent = await open(page);
  await expect(page.getByRole('table', { name: 'VMs' })).toBeVisible();
  expect(await names(page)).toEqual(['old-test', 'spare', 'api-01', 'web-01']);
  await page.getByRole('button', { name: /^Assigned/ }).click();
  expect(await names(page)).toEqual(['api-01', 'web-01']);
  await expect(page.getByRole('link', { name: 'maja' })).toHaveAttribute('href', '/admin/users?user=5');
  await page.getByRole('button', { name: 'Claim all unassigned' }).click();
  await page.getByRole('dialog', { name: 'Claim all 2 VMs?' }).getByRole('button', { name: 'Claim' }).click();
  await expect(page.getByText('2 VMs belong to you now.')).toBeVisible();
  expect(sent).toEqual([109, 110].map((vmid) => ['POST', '/admin/assignments', { userId: 1, node: '1~pve1', vmid }]));
});

test('somebody who only hands out VMs is not offered what the server refuses', async ({ page }) => {
  await open(page, { user: { isAdmin: false, permissions: { canManageAssignments: true } } });
  await expect(page.getByRole('button', { name: 'Unassign', exact: true })).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Claim/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Migrate' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'maja' })).toHaveCount(0);
});

test('the tags are paused, run by hand, and say what failed', async ({ page }) => {
  const lastRun = { time: '2026-12-31T10:00:00Z', durationMs: 72_000, checked: 40, updated: 2, failed: 1, trigger: 'scheduled', failures: [{ node: '1~pve1', vmid: 109, name: 'old-test', error: 'VM is locked' }] };
  const sent = await open(page, { sync: { paused: false, intervalHours: 6, lastRun }, answers: { '/admin/tag-sync/pause': () => ({ json: { paused: true, pausedBy: 'owner', intervalHours: 6, lastRun } }), '/admin/sync-vm-tags': () => ({ json: { checked: 40, updated: 3, failed: 0 } }) } });
  await page.getByRole('button', { name: 'Show what failed' }).click();
  await expect(page.getByText('VM is locked')).toBeVisible();
  await page.getByRole('switch', { name: 'Update the tags automatically' }).click();
  await expect(page.getByText(/^Paused by owner/)).toBeVisible();
  await page.getByRole('button', { name: 'Update now' }).click();
  await expect(page.getByText('Tags updated: 40 checked, 3 changed.')).toBeVisible();
  await page.getByLabel('Hours between two updates').fill('12');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.map(([, path, body]) => [path, body])).toEqual([['/admin/tag-sync/pause', null], ['/admin/sync-vm-tags', null], ['/admin/tag-sync/interval', { intervalHours: 12 }]]);
});

test('a VM on shared storage has to be off, and then its disks stay in place', async ({ page }) => {
  const sent = await open(page, { answers: { '/migrate/1~pve1/109': () => ({ json: { id: 9, mode: 'adopt' } }) } });
  await page.getByRole('row', { name: /web-01/ }).getByRole('button', { name: 'Migrate' }).click();
  const running = page.getByRole('dialog', { name: 'Migrate web-01' });
  await expect(running.getByText('Stop the VM first')).toBeVisible();
  const start = (dialog) => dialog.getByRole('button', { name: 'Start migration' });
  await expect(start(running)).toBeDisabled();
  // A full copy is possible while it runs, but not onto a storage that refuses the disks.
  await running.getByLabel('Copy every disk instead').check();
  await expect(start(running)).toBeEnabled();
  await running.getByLabel('Target storage for scsi1').selectOption('slow');
  await expect(running.getByText('slow cannot take raw disks')).toBeVisible();
  await expect(start(running)).toBeDisabled();
  await running.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('row', { name: /old-test/ }).getByRole('button', { name: 'Migrate' }).click();
  const off = page.getByRole('dialog', { name: 'Migrate old-test' });
  await start(off).click();
  await expect(off.getByText('old-test is on its way to edge')).toBeVisible();
  await expect(off.getByText('old-test is on edge now')).toBeVisible({ timeout: 10_000 });
  expect(sent).toEqual([['POST', '/migrate/1~pve1/109', { targetNode: '2~edge1', targetStorage: 'fast', diskStorages: { scsi0: 'fast' }, targetBridge: 'vmbr0', online: false, deleteSource: true, fullCopy: false }]]);
});

test('a boot order that the other host refuses offers two ways on', async ({ page }) => {
  const sent = await open(page, { answers: { '/migrate/1~pve1/104': () => ({ status: 409, json: { code: 'stale_boot_order', boot: 'order=ide2', fixedBoot: 'order=scsi0', error: 'x' } }) } });
  await page.getByRole('row', { name: /web-01/ }).getByRole('button', { name: 'Migrate' }).click();
  const dialog = page.getByRole('dialog', { name: 'Migrate web-01' });
  await dialog.getByLabel('Copy every disk instead').check();
  await dialog.getByRole('button', { name: 'Start migration' }).click();
  await expect(dialog.getByText('The power is cut, and the VM is off until the copy is done.')).toBeInViewport();
  await dialog.getByRole('button', { name: 'Reboot it first' }).click();
  await expect(dialog.getByText('Start the migration once it runs again.')).toBeVisible();
  expect(sent.at(-1)).toEqual(['POST', '/vms/1~pve1/104/action', { action: 'reboot' }]);
});

test('an old configuration left behind is explained and removed', async ({ page }) => {
  const sent = await open(page, { migrations: [{ id: 3, vmid: 104, name: 'web-01', status: 'ok', kept_source: true, sourceHostName: 'rack-a', targetHostName: 'edge' }] });
  await expect(page.getByText('Its old configuration is still on rack-a.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove old configuration' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove the old configuration of web-01?' });
  await expect(dialog).toContainText('Its disks are never touched.');
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect.poll(() => sent).toEqual([['POST', '/migrate/3/cleanup-source', null]]);
});
