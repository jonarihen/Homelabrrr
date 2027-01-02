import { test, expect } from '@playwright/test';

// Templates, cloud images and ISO images, against a mocked API.
const nodes = [{ node: 'pve1', nodeRef: '1~pve1', hostId: 1, hostName: 'rack-a', status: 'online' }, { node: 'pve2', nodeRef: '1~pve2', hostId: 1, hostName: 'rack-a', status: 'online' }];
const storages = { '1~pve1': [{ storage: 'local', type: 'dir', content: 'iso,import' }, { storage: 'tank', type: 'zfspool', content: 'images' }], '1~pve2': [{ storage: 'tank', type: 'zfspool', content: 'images' }] };
const image = { id: 4, name: 'Debian 12', node: '1~pve1', nodeRef: '1~pve1', storage: 'local', size: 1024 ** 3, status: 'ready', deployTargets: [{ hostId: 1, node: 'pve1', nodeRef: '1~pve1', hostName: 'rack-a' }] };
const template = { id: 7, name: 'Ubuntu server', node: 'pve1', nodeRef: '1~pve1', vmid: 900, default_cores: 2, default_memory: 2048, default_disk_gb: 20, default_storage: 'tank', cloud_init: true, enabled: false };

async function open(page) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname.replace(/^\/api/, ''));
    if (request.method() !== 'GET') { sent.push([request.method(), path, request.postDataJSON()]); return route.fulfill({ json: { id: 1 } }); }
    const replies = {
      '/auth/me': { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, permissions: {} },
      '/provision/admin/templates': [template], '/cloud-images': [image], '/provision/nodes': nodes,
      '/provision/nodes/1~pve1/networks': [{ iface: 'vmbr0' }, { iface: 'vmbr1' }],
      '/provision/admin/pve-vms/1~pve1': [{ vmid: 901, name: 'golden', template: true }, { vmid: 101, name: 'web-01', status: 'running' }],
      '/provision/admin/pve-vms/1~pve1/901/config': { cores: 4, memoryMb: 6144, diskGb: 32, storage: 'tank', cloudInit: true, name: 'golden' },
    };
    const storage = path.match(/^\/provision\/nodes\/(.+)\/storages$/);
    return route.fulfill({ json: storage ? storages[storage[1]] : replies[path] ?? [] });
  });
  await page.goto('/admin/templates');
  return sent;
}

test('a VM becomes a template with the size that it has', async ({ page }) => {
  const sent = await open(page);
  await expect(page.getByRole('row', { name: /Ubuntu server/ })).toContainText('Not offered');
  await page.getByRole('button', { name: 'Add template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a template' });
  await dialog.getByLabel('Node').selectOption('1~pve1');
  await dialog.getByLabel('VM to copy from').selectOption('901');
  await expect(dialog.getByLabel('Memory (GB)')).toHaveValue('6');
  await expect(dialog.getByLabel('Name')).toHaveValue('golden');
  await expect(dialog.getByLabel('Uses cloud-init')).toBeChecked();
  await dialog.getByRole('button', { name: 'Add template' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([['POST', '/provision/admin/templates', {
    name: 'golden', description: '', node: '1~pve1', vmid: '901', defaultCores: 4, defaultMemory: 6144, defaultDiskGb: 32, defaultStorage: 'tank', cloudInit: true, enabled: true,
  }]]);
});

test('a cloud image is downloaded, and a node that cannot take it says how to change that', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: 'Add image' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a cloud image' });
  const download = dialog.getByRole('button', { name: 'Download image' });
  await dialog.getByLabel('System').selectOption({ label: 'Debian 12' });
  await dialog.getByLabel('Node').selectOption('1~pve2');
  await expect(dialog.getByText('No storage on this node takes cloud images')).toBeVisible();
  await expect(download).toBeDisabled();
  await dialog.getByLabel('Node').selectOption('1~pve1');
  await expect(dialog.getByLabel('Storage for the file')).toHaveValue('local');
  await download.click();
  await expect(dialog).toHaveCount(0);
  expect(sent[0][2]).toEqual({ name: 'Debian 12', url: expect.stringContaining('debian-12-genericcloud-amd64.qcow2'), node: '1~pve1', storage: 'local' });
});

test('a template is made from an image, and the console is only changed after a question', async ({ page }) => {
  const sent = await open(page);
  const row = page.getByRole('row', { name: /Debian 12/ });
  await row.getByRole('button', { name: 'Make template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Make a template of Debian 12' });
  await expect(dialog.getByLabel('Storage for the disk')).toHaveValue('tank');
  await dialog.getByLabel('Network bridge').selectOption('vmbr1');
  await dialog.getByRole('button', { name: 'Make template' }).click();
  await expect(dialog).toHaveCount(0);
  await row.getByRole('button', { name: 'Fix console' }).click();
  await expect(page.getByRole('dialog')).toContainText('VMs that exist stay as they are');
  await page.getByRole('dialog').getByRole('button', { name: 'Fix console' }).click();
  await expect.poll(() => sent).toEqual([
    ['POST', '/cloud-images/4/template', { name: 'Debian 12 (cloud-init)', storage: 'tank', bridge: 'vmbr1', diskGb: 10, cores: 2, memoryGb: 2 }],
    ['POST', '/cloud-images/4/patch-console', null],
  ]);
});
