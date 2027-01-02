import { test, expect } from '@playwright/test';

// The leases of every VM, against a mocked API.
const lease = (vmid, name, extra) => ({ vmid, name, node: 'pve1', nodeRef: '1~pve1', owner: 'maja', hasLease: true, status: 'active', exempt: false, autoStopped: false, reclaimable: false, leaseDays: 30, daysRemaining: 12, renewalCount: 2, expiresAt: '2030-03-01T12:00:00Z', ...extra });
const leases = [lease(104, 'old-test', { status: 'expired', daysRemaining: -12, autoStopped: true, reclaimable: true, expiresAt: '2026-12-01T12:00:00Z' }), lease(101, 'web-01'), lease(107, 'dns-01', { exempt: true, status: 'exempt', owner: null })];

async function open(page, answers = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname.replace(/^\/api/, ''));
    if (request.method() !== 'GET') {
      const body = request.postDataJSON();
      sent.push([request.method(), path, body]);
      return route.fulfill(answers[path]?.(body) || { json: {} });
    }
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, permissions: {} } });
    return route.fulfill({ json: path === '/admin/leases' ? { leases, settings: { defaultDays: 30, graceDays: 7 } } : [] });
  });
  await page.goto('/admin/leases');
  return sent;
}
const row = (page, name) => page.getByRole('row', { name: new RegExp(name) });

test('a VM that nobody renewed leads to the page where it is deleted', async ({ page }) => {
  const sent = await open(page);
  await expect(page.getByRole('heading', { name: 'Can be deleted' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'old-test' })).toHaveAttribute('href', '/vm/1~pve1/104/settings');
  await expect(row(page, 'old-test')).toContainText('shut down when the lease ended');
  await row(page, 'web-01').getByRole('button', { name: 'Renew' }).click();
  await expect(page.getByText('The lease of web-01 is renewed.')).toBeVisible();
  await row(page, 'dns-01').getByRole('button', { name: 'End exemption' }).click();
  await expect(page.getByText('dns-01 has a lease again.')).toBeVisible();
  expect(sent).toEqual([['POST', '/admin/leases/1~pve1/101/renew', null], ['PUT', '/admin/leases/1~pve1/107', { exempt: false }]]);
});

test('a lease is adjusted, and a refusal keeps what was typed', async ({ page }) => {
  let refuse = true;
  const sent = await open(page, { '/admin/leases/1~pve1/101': () => (refuse ? { status: 409, json: { error: 'The VM is being migrated' } } : { json: {} }) });
  await row(page, 'web-01').getByRole('button', { name: 'Adjust' }).click();
  const dialog = page.getByRole('dialog', { name: 'Lease of web-01' });
  await expect(dialog).toContainText('It is 30 days now.');
  await dialog.getByLabel('Add days').fill('14');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('The VM is being migrated');
  await expect(dialog.getByLabel('Add days')).toHaveValue('14');
  refuse = false;
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent.at(-1)).toEqual(['PUT', '/admin/leases/1~pve1/101', { exempt: false, extendDays: 14 }]);
  await row(page, 'dns-01').getByRole('button', { name: 'Adjust' }).click();
  await expect(page.getByRole('dialog').getByLabel('Add days')).toBeDisabled();
});

test('leases for the VMs without one are added after a question, and the settings are saved', async ({ page }) => {
  const sent = await open(page, {
    '/admin/leases/backfill': () => ({ json: { created: 3 } }), '/admin/leases/sweep': () => ({ json: { checked: 2, stopped: 1 } }),
    '/admin/lease-settings': (body) => ({ json: body }),
  });
  await page.getByRole('button', { name: 'Add missing leases' }).click();
  await expect(page.getByRole('dialog')).toContainText('get one of 30 days. When it ends, the VM is shut down unless somebody renews it.');
  await page.getByRole('dialog').getByRole('button', { name: 'Add leases' }).click();
  await expect(page.getByText('3 leases added.')).toBeVisible();
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(page.getByText('2 leases have ended, 1 VM was shut down.')).toBeVisible();
  await page.getByLabel('Length of a new lease, in days').fill('60');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('The settings for leases are saved.')).toBeVisible();
  expect(sent.at(-1)).toEqual(['PUT', '/admin/lease-settings', { defaultDays: 60, graceDays: 7 }]);
});
