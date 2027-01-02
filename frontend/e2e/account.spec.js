import { test, expect } from '@playwright/test';

// The account page, against a mocked API.
const me = { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {} };
const firefox = 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0';

async function open(page, { user = {}, answers = {} } = {}) {
  const state = { asked: [], sessions: [{ id: 'a', current: true, ip: '192.0.2.4', userAgent: 'x', lastSeenAt: new Date().toISOString() }, { id: 'b', ip: '192.0.2.9', userAgent: firefox, lastSeenAt: new Date().toISOString() }] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = `${request.method()} ${new URL(request.url()).pathname.replace('/api', '')}`;
    state.asked.push(at);
    if (answers[at]) { const [status, json] = answers[at](request.postDataJSON(), state); return route.fulfill({ status, json }); }
    if (at === 'GET /auth/me') return route.fulfill({ json: { ...me, ...user } });
    if (at === 'GET /auth/sessions') return route.fulfill({ json: state.sessions });
    if (at === 'GET /auth/recovery-codes') return route.fulfill({ json: { remaining: 5 } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/account');
  return state;
}
test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

test('an account that needs 2FA sets it up first, and then sees the rest', async ({ page }) => {
  const codes = Array.from({ length: 10 }, (_, i) => `AAAA-000${i}`);
  const state = await open(page, { user: { twoFactorEnabled: false, require2fa: true }, answers: {
    'POST /auth/2fa/setup': () => [200, { secret: 'EXAMPLESECRET', qrDataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }],
    'POST /auth/2fa/enable': ({ code }) => (code === '123456' ? [200, { recoveryCodes: codes }] : [400, { error: 'This code is not right' }]),
  } });
  await expect(page.getByText('Set up two-factor authentication first')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change password' })).toHaveCount(0);
  expect(state.asked).not.toContain('GET /auth/sessions'); // it would be refused
  await page.getByRole('button', { name: 'Set up' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Set up an authenticator app' });
  await dialog.getByText('You cannot scan it?').tap();
  await expect(dialog.getByText('EXAMPLESECRET')).toBeVisible();
  const code = dialog.getByLabel('6-digit code from the app');
  await code.fill('000000');
  await dialog.getByRole('button', { name: 'Switch on' }).tap();
  await expect(dialog.getByRole('alert')).toHaveText('This code is not right');
  await code.fill('123456');
  await dialog.getByRole('button', { name: 'Switch on' }).tap();
  await expect(page.getByText(codes[9])).toBeVisible();
  await page.getByRole('button', { name: 'I have saved them' }).tap();
  await expect(page.getByText(codes[9])).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change password' })).toBeVisible();
  await expect(page.getByText('Your administrator requires it')).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
});

test('another device is signed out, and a password has to be typed twice', async ({ page }) => {
  const state = await open(page, { answers: {
    'DELETE /auth/sessions/b': (_, now) => { now.sessions = now.sessions.slice(0, 1); return [200, {}]; },
    'PUT /auth/change-password': () => [200, {}],
  } });
  await page.getByRole('button', { name: 'Sign out Firefox on Android, 192.0.2.9' }).tap();
  await expect(page.getByText('Firefox on Android')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out everywhere else' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Change password' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Change password' });
  await dialog.getByLabel('Current password').fill('the-old-password');
  await dialog.getByLabel('New password', { exact: true }).fill('a-new-password');
  await dialog.getByLabel('New password again').fill('another-password');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(dialog.getByRole('alert')).toHaveText('The two new passwords are not the same.');
  expect(state.asked).not.toContain('PUT /auth/change-password');
  await dialog.getByLabel('New password again').fill('a-new-password');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(page.getByText('Your password is changed.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
});
