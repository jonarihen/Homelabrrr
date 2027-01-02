import { test, expect } from '@playwright/test';

const user = (extra) => ({ id: 1, username: 'root', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {}, ...extra });
const vms = [
  { vmid: 101, node: 'pve', nodeRef: '1~pve', name: 'api-01', type: 'qemu', status: 'running', detectedIp: '192.0.2.23', mine: false, owners: [{ name: 'maja', id: 7 }] },
  { vmid: 102, node: 'pve', nodeRef: '1~pve', name: 'web-01', type: 'qemu', status: 'running', detectedIp: '192.0.2.24', mine: true, owners: [{ name: 'root', id: 1, you: true }] },
  { vmid: 103, node: 'pve', nodeRef: '1~pve', name: 'old-db', type: 'qemu', status: 'stopped', mine: false, owners: [] },
];
const maja = { id: 7, username: 'maja', is_admin: false, role_id: null, vm_count: 1, created_at: '2026-01-01T00:00:00Z' };

async function mock(page, me, list = vms) {
  await page.route('**/api/**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: me }));
  await page.route('**/api/vms', (route) => route.fulfill({ json: list }));
  await page.route('**/api/admin/roles', (route) => route.fulfill({ json: { roles: [] } }));
  await page.route('**/api/admin/users', (route) => route.fulfill({ json: [maja] }));
  await page.route('**/api/admin/users/7/state', (route) => route.fulfill({ json: { id: 7, username: 'maja', is_admin: false, version: 'v', role_id: null, permissions: {}, quotas: {}, vms: [], vlan_ids: [], roleDefinitions: [] } }));
  await page.route('**/api/vms/1~pve/101/status', (route) => route.fulfill({ json: vms[0] }));
}
const names = (page) => page.getByRole('main').getByRole('heading', { level: 3 });

test('an administrator sees whose every VM is, finds them by owner or address, and those of nobody', async ({ page }) => {
  await mock(page, user({ isAdmin: true }));
  await page.goto('/dashboard');
  await expect(page.getByText('Belongs to maja')).toBeVisible();
  await expect(page.getByText('Belongs to you')).toBeVisible();
  await expect(page.getByRole('main').getByText('Nobody’s', { exact: true })).toHaveCount(2); // the card and the filter
  const search = page.getByRole('searchbox', { name: 'Search VMs' });
  await search.fill('maja');
  await expect(names(page)).toHaveText(['api-01']);
  await search.fill('192.0.2.24');
  await expect(names(page)).toHaveText(['web-01']);
  await search.fill('');
  await page.getByRole('button', { name: 'Nobody’s' }).click();
  await expect(names(page)).toHaveText(['old-db']);
});

test('the owner’s name opens their account, from the list and from the VM', async ({ page }) => {
  await mock(page, user({ isAdmin: true }));
  await page.goto('/dashboard');
  await page.getByRole('link', { name: 'maja' }).click();
  const account = page.getByRole('dialog', { name: /maja/ });
  await expect(account).toBeVisible();
  await account.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/admin\/users$/);

  await page.goto('/vm/1~pve/101');
  await page.getByRole('link', { name: 'maja' }).click();
  await expect(page.getByRole('dialog', { name: /maja/ })).toBeVisible();
});

test('a member is not shown owners or the filter for them', async ({ page }) => {
  await mock(page, user(), [{ ...vms[1], owners: undefined }]);
  await page.goto('/dashboard');
  await expect(names(page)).toHaveText(['web-01']);
  await expect(page.getByText('Belongs to')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nobody’s' })).toHaveCount(0);
});

test('a port forward leads to its VM and says whose it is', async ({ page }) => {
  await mock(page, user({ isAdmin: true }));
  await page.route('**/api/admin/firewalls', (route) => route.fulfill({ json: [{ id: 1, name: 'fw', external_ip: '203.0.113.1', root_wan_zone: 'wan' }] }));
  await page.route('**/api/admin/firewalls/1/vm-targets', (route) => route.fulfill({ json: { targets: [] } }));
  await page.route('**/api/admin/firewalls/1/vips', (route) => route.fulfill({ json: [
    { name: 'api-01 - SSH', extport: '2222', mappedip: '192.0.2.23', mappedport: '22', protocol: 'tcp', managed: true, vms: [{ node: '1~pve', vmid: 101, name: 'api-01', owners: [{ name: 'maja', id: 7 }] }] },
  ] }));
  await page.goto('/admin/port-forwarding');
  await expect(page.getByText('api-01, belongs to maja')).toBeVisible();
  await page.getByRole('link', { name: 'api-01' }).click();
  await expect(page).toHaveURL(/\/vm\/1~pve\/101$/);
});
