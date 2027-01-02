import { test, expect } from '@playwright/test';

const user = (extra) => ({ id: 1, username: 'root', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {}, ...extra });

async function signIn(page, me) {
  await page.route('**/api/**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: me }));
}
const group = (page, name) => page.locator('#app-sidebar').getByRole('button', { name, exact: true });
const link = (page, name) => page.locator('#app-sidebar').getByRole('link', { name, exact: true });

test('admin pages are folded into groups while everyday pages stay visible', async ({ page }) => {
  await signIn(page, user({ isAdmin: true }));
  await page.goto('/dashboard');
  for (const name of ['Overview', 'My VMs', 'New VM', 'Websites', 'SSH keys', 'Account']) await expect(link(page, name)).toBeVisible();
  for (const name of ['VMs and hosts', 'Networking', 'Access', 'Portal']) await expect(group(page, name)).toHaveAttribute('aria-expanded', 'false');
  await expect(link(page, 'Networks')).toHaveCount(0);

  await group(page, 'Networking').click();
  await expect(link(page, 'Networks')).toBeVisible();
  // One group at a time, so the menu stays short.
  await group(page, 'Access').click();
  await expect(link(page, 'Members')).toBeVisible();
  await expect(link(page, 'Networks')).toHaveCount(0);
  await group(page, 'Access').click();
  await expect(link(page, 'Members')).toHaveCount(0);
});

test('the group of the current page opens itself and is remembered on other pages', async ({ page }) => {
  await signIn(page, user({ isAdmin: true }));
  await page.goto('/admin/vlans');
  await expect(group(page, 'Networking')).toHaveAttribute('aria-expanded', 'true');
  await expect(link(page, 'Networks')).toHaveAttribute('aria-current', 'page');

  await link(page, 'My VMs').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(link(page, 'Network rules')).toBeVisible();
  await page.reload();
  await expect(link(page, 'Network rules')).toBeVisible();
});

test('a user with one delegated page gets a direct link instead of a group', async ({ page }) => {
  await signIn(page, user({ permissions: { canManagePortForwards: true } }));
  await page.goto('/dashboard');
  await expect(link(page, 'Port forwards')).toBeVisible();
  await expect(group(page, 'Networking')).toHaveCount(0);
});

test('a user without permissions sees no admin block', async ({ page }) => {
  await signIn(page, user());
  await page.goto('/dashboard');
  await expect(link(page, 'My VMs')).toBeVisible();
  await expect(page.locator('#app-sidebar').getByText('Administration', { exact: true })).toHaveCount(0);
});
