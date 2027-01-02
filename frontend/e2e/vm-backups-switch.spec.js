import { test, expect } from '@playwright/test';

const operations = { database: { databaseBytes: 1, walBytes: 1, reclaimableBytes: 0, retentionDays: { audit: 90, jobs: 30 } }, backups: { enabled: false }, encryption: { currentKeyId: 'k1', legacyKeyCount: 0 }, operations: [] };

async function open(page, { isAdmin = true, enabled = false, schedules = 0 } = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (value) => route.fulfill({ json: value });
    if (path === '/api/auth/me') return json({ id: 1, username: 'maja', isAdmin, twoFactorEnabled: true, permissions: { canManageHosts: true } });
    if (path === '/api/admin/operations') return json(operations);
    if (path === '/api/admin/vm-backups') {
      if (request.method() === 'GET') return json({ enabled, schedules });
      sent.push(request.postDataJSON());
      return json(request.postDataJSON());
    }
    return json([]);
  });
  await page.goto('/admin/operations');
  return sent;
}
const control = (page) => page.getByRole('switch', { name: 'The portal makes backups at set times' });

test('an administrator decides whether the portal makes backups, and learns what that means first', async ({ page }) => {
  const sent = await open(page);
  await expect(control(page)).not.toBeChecked();
  await expect(page.getByText(/^Off: the portal starts no backups by itself/)).toBeVisible();
  await control(page).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('they count towards the same retention as the backups of your own jobs');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(control(page)).not.toBeChecked();
  expect(sent).toEqual([]);
  await control(page).click();
  await dialog.getByRole('button', { name: 'Turn on' }).click();
  await expect(control(page)).toBeChecked();
  expect(sent).toEqual([{ enabled: true }]);
});

test('turning it off names the schedules that stop, and only administrators see it', async ({ page }) => {
  await open(page, { enabled: true, schedules: 3 });
  await control(page).click();
  await expect(page.getByRole('dialog')).toContainText('The 3 schedules that members have set up will not run any more.');
  await page.unrouteAll();
  await open(page, { isAdmin: false });
  await expect(page.getByText('Needs attention')).toBeVisible();
  await expect(control(page)).toHaveCount(0);
});
