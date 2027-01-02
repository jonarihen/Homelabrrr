import { test, expect } from '@playwright/test';

// What to do with a new API token, on the page where it is made.
const guide = [
  { scope: 'read', rule: 'Every GET request', calls: [{ method: 'GET', path: '/api/vms', about: 'Your VMs' }] },
  { scope: 'vm:operate', rule: 'Every change that no other right names', calls: [{ method: 'POST', path: '/api/vms/:node/:vmid/action', about: 'Start or stop', body: { action: 'reboot' } }] },
  { scope: 'infrastructure:write', rule: 'Changes under /api/websites', calls: [{ method: 'POST', path: '/api/websites/sites', about: 'Publish a website' }] },
  { scope: 'admin', rule: 'Changes under /api/admin', calls: [{ method: 'POST', path: '/api/admin/assignments', about: 'Give somebody a VM' }] },
];
const button = (page, name) => page.getByRole('button', { name, exact: true });

test('a new token comes with a line to try it and the calls it may make', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const asked = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api', '');
    if (path === '/auth/me') return route.fulfill({ json: { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} } });
    if (path === '/auth/tokens/guide') return route.fulfill({ json: guide });
    if (path === '/auth/tokens' && request.method() === 'POST') {
      asked.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: { id: 1, name: 'ci', scopes: asked[0].scopes, token: 'hlr_demo' } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/account/api');
  await expect(page.getByText(`${baseURL}/api`, { exact: true })).toBeVisible();
  await button(page, 'New token').click();
  const dialog = page.getByRole('dialog', { name: 'New token' });
  await dialog.getByText('What a token with these rights can call').click();
  await expect(dialog.getByText('GET /api/vms', { exact: true })).toBeVisible();
  await expect(dialog.getByText('POST /api/vms/:node/:vmid/action')).toHaveCount(0);
  await dialog.getByLabel('Operate VMs').check();
  await expect(dialog.getByText('POST /api/vms/:node/:vmid/action')).toBeVisible();
  await expect(dialog.getByText('{"action":"reboot"}')).toBeVisible();
  await expect(dialog.getByLabel('Administer the portal')).toHaveCount(0); // only for administrators

  await dialog.getByLabel('Name', { exact: true }).fill('ci');
  await dialog.getByLabel('Expires').selectOption('Never');
  await dialog.getByRole('button', { name: 'Create token' }).click();
  await button(page, 'Copy the command').click();
  expect(asked).toEqual([{ name: 'ci', expiresInDays: null, scopes: ['read', 'vm:operate'] }]);
  await expect(button(page, 'Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`curl -H 'Authorization: Bearer hlr_demo' ${baseURL}/api/vms`);
  // The list is about the token that was made, and about every right once it is saved.
  await page.getByText('What a token with these rights can call').click();
  await expect(page.getByText('POST /api/vms/:node/:vmid/action')).toBeVisible();
  await expect(page.getByText('POST /api/websites/sites')).toHaveCount(0);
  await button(page, 'I have saved it, close this').click();
  await expect(page.getByText('hlr_demo')).toHaveCount(0);
  await expect(page.getByText('POST /api/websites/sites')).toBeVisible();
});
