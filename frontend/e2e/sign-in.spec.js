import { test, expect } from '@playwright/test';

// Signing in and accepting an invite, against a mocked API.
const me = { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {} };

async function open(page, path, answers = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname.replace('/api', '');
    if (request.method() === 'POST') sent.push([at, request.postDataJSON()]);
    const [status, json] = answers[`${request.method()} ${at}`]?.(request.postDataJSON()) ?? (at === '/auth/me' ? [401, {}] : [200, []]);
    return route.fulfill({ status, json });
  });
  await page.goto(path);
  return sent;
}

test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

test('a wrong code says so, and a recovery code is the way in without the device', async ({ page }) => {
  const sent = await open(page, '/login', {
    'POST /auth/login': () => [200, { requiresTwoFactor: true, methods: ['totp', 'passkey', 'recovery'] }],
    'POST /auth/verify-2fa': () => [401, { error: 'Invalid code' }],
    'POST /auth/verify-recovery-code': () => [200, me],
  });
  // What password managers look for.
  await expect(page.getByLabel('Username')).toHaveAttribute('autocomplete', 'username');
  await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'current-password');
  await expect(page.getByLabel('Username')).toBeFocused();
  await page.getByLabel('Username').fill('maja');
  await page.getByLabel('Password').fill('secret');
  await page.keyboard.press('Enter');

  const code = page.getByLabel('6-digit code from your authenticator app');
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(page.getByRole('button', { name: 'Use a passkey or security key' })).toBeEnabled();
  await code.fill('123 456');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Invalid code');
  await expect(code).toHaveValue('');
  await expect(code).toBeFocused();

  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByLabel('Recovery code').fill('abcd-ef12-3456-7890');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/welcome$/);
  expect(sent).toEqual([['/auth/login', { username: 'maja', password: 'secret' }], ['/auth/verify-2fa', { code: '123456' }], ['/auth/verify-recovery-code', { code: 'ABCD-EF12-3456-7890' }]]);
});

test('an invite becomes an account, and one that was used says what to do', async ({ page }) => {
  const invite = { requires2fa: false, expiresAt: '2030-01-05T12:00:00Z', preset: { role: { name: 'Member' }, vms: [{ name: 'web-01' }], vlans: [{ name: 'shop', tag: 1002 }], grantedPermissions: [], quotas: { maxCores: 8 } } };
  let used = false;
  const sent = await open(page, '/invite/one-time', { 'GET /auth/invite/one-time': () => [200, invite], 'POST /auth/invite/one-time': () => (used ? [410, { error: 'This invite was already used' }] : [200, me]) });
  await expect(page.getByText('8 cores')).toBeVisible();
  const create = page.getByRole('button', { name: 'Create account' });
  await page.getByLabel('Username').fill('maja');
  await page.getByLabel('Password', { exact: true }).fill('a-long-password');
  await page.getByLabel('The same password again').fill('another-password');
  await create.click();
  await expect(page.getByRole('alert')).toHaveText('The two passwords are not the same.');
  expect(sent).toEqual([]);
  used = true;
  await page.getByLabel('The same password again').fill('a-long-password');
  await create.click();
  await expect(page.getByRole('heading', { name: 'This invite does not work' })).toBeVisible();
  await page.getByRole('button', { name: 'Go to sign-in' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(sent).toEqual([['/auth/invite/one-time', { username: 'maja', password: 'a-long-password' }]]);
});
