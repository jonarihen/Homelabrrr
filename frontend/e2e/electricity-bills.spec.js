import { test, expect } from '@playwright/test';

// Admin bill list/void/revise with a mocked API only.
const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const bill = { id: 5, contract_id: 3, period_start: '2026-08-31T22:00:00Z', period_end: '2026-09-30T22:00:00Z', amount_ore: 150000, billed_kwh: null,
  status: 'due', paid_ore: null, paid_at: null, reference: 'REF-1', note: null, kind: 'settlement', revision: 1, previous_id: null, void_reason: null };

test('a bill is voided with an audited reason after identity confirmation; voided revisions are hidden by default', async ({ page }) => {
  const posts = [];
  let reauthenticated = false;
  let bills = [bill];
  await page.route('**/api/**', (route) => route.fulfill({ json: route.request().method() === 'GET' ? [] : {} }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
  await page.route('**/api/admin/energy-data/status', (route) => route.fulfill({ json: { configured: false, enabled: false } }));
  await page.route('**/api/admin/electricity-pricing/bills', (route) => route.fulfill({ json: bills }));
  await page.route('**/api/auth/reauthenticate', (route) => { reauthenticated = true; return route.fulfill({ json: { ok: true } }); });
  await page.route('**/api/admin/electricity-pricing/bills/5/void', (route) => {
    posts.push(route.request().postDataJSON());
    if (!reauthenticated) return route.fulfill({ status: 403, json: { error: 'confirm', code: 'REAUTHENTICATION_REQUIRED' } });
    bills = [{ ...bill, status: 'void', void_reason: 'duplicate upload' }];
    return route.fulfill({ json: bills[0] });
  });
  await page.goto('/admin/energy-data/bills');
  const row = page.getByRole('row').filter({ hasText: '1 Sept 2026 to 30 Sept 2026' });
  await expect(row.getByRole('cell', { name: 'Due' })).toBeVisible();
  await row.getByRole('button', { name: 'Void' }).click();
  const dialog = page.getByRole('dialog', { name: 'Void the bill' });
  await expect(dialog).toContainText('1.500,00');
  await dialog.getByLabel('Why').fill('duplicate upload');
  await dialog.getByRole('button', { name: 'Void bill' }).click();
  await page.getByLabel('Current password').fill('fixture-password');
  await page.getByRole('button', { name: 'Confirm & continue' }).click();
  await expect(page.getByText('Bill voided.')).toBeVisible();
  expect(posts).toEqual([{ reason: 'duplicate upload' }, { reason: 'duplicate upload' }]);
  await expect(page.getByText('No bills yet')).toBeVisible();
  await page.getByLabel('Show void bills').check();
  await expect(page.getByText('duplicate upload')).toBeVisible();
});
