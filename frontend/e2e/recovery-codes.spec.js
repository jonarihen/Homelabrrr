import { test, expect } from '@playwright/test';

// Recovery codes on /account with a mocked API only: no backend is contacted.
const fresh = Array.from({ length: 10 }, (_, i) => `AAAA-000${i}`);

async function openAccount(page, { remaining, twoFactorEnabled = true }) {
  const state = { remaining, generated: 0 };
  await page.route('**/api/**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/auth/me', (route) => route.fulfill({
    json: { id: 1, username: 'maja', isAdmin: false, twoFactorEnabled, require2fa: false, permissions: {} },
  }));
  await page.route('**/api/auth/recovery-codes', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { remaining: state.remaining, createdAt: null } });
    state.generated += 1;
    state.remaining = 10;
    return route.fulfill({ json: { codes: fresh } });
  });
  await page.route('**/api/auth/2fa/setup', (route) => route.fulfill({ json: { secret: 'EXAMPLESECRET', qrDataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' } }));
  await page.route('**/api/auth/2fa/enable', (route) => {
    state.remaining = 10;
    return route.fulfill({ json: { ok: true, revokedSessions: 0, recoveryCodes: fresh } });
  });
  await page.goto('/account');
  await expect(page.getByText('Recovery codes', { exact: true })).toBeVisible({ timeout: 15_000 });
  return state;
}

test('replacing unused recovery codes asks first', async ({ page }) => {
  const state = await openAccount(page, { remaining: 7 });
  await expect(page.getByText('7 unused codes')).toBeVisible();
  await page.getByRole('button', { name: 'Generate new codes' }).click();
  const question = page.getByRole('dialog', { name: 'Replace your recovery codes?' });
  await expect(question).toContainText('Your 7 unused codes stop working at once');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  expect(state.generated).toBe(0);

  await page.getByRole('button', { name: 'Generate new codes' }).click();
  await question.getByRole('button', { name: 'Replace codes' }).click();
  await expect(page.getByText(fresh[0])).toBeVisible();
  expect(state.generated).toBe(1);
});

test('without unused codes there is nothing to lose and no question', async ({ page }) => {
  const state = await openAccount(page, { remaining: 0 });
  await expect(page.getByText('0 unused codes')).toBeVisible();
  await page.getByRole('button', { name: 'Generate new codes' }).click();
  await expect(page.getByText(fresh[0])).toBeVisible();
  expect(state.generated).toBe(1);
});

test('turning on 2FA counts the codes it just made', async ({ page }) => {
  await openAccount(page, { remaining: 0, twoFactorEnabled: false });
  await expect(page.getByText('0 unused codes')).toBeVisible();
  await page.getByRole('button', { name: 'Set up' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set up an authenticator app' });
  await expect(dialog.getByRole('button', { name: 'Switch on' })).toBeDisabled();
  await dialog.getByLabel('6-digit code from the app').fill('123 456');
  await dialog.getByRole('button', { name: 'Switch on' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(fresh[0])).toBeVisible();
  await expect(page.getByText('10 unused codes')).toBeVisible();
});
