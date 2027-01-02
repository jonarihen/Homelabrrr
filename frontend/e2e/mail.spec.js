import { test, expect } from '@playwright/test';

const topics = [
  { key: 'maintenance', label: 'Maintenance', about: 'Planned work.' }, { key: 'critical', label: 'Critical alerts', about: 'Something is wrong.' },
  { key: 'announcements', label: 'Other announcements', about: 'News.' }, { key: 'activity', label: 'Finished work', about: 'All went well.' },
];
const defaults = { maintenance: true, critical: true, announcements: false, activity: false };

async function open(page, path, { mail = {}, server = {}, isAdmin = false } = {}) {
  const state = {
    prefs: { optOut: false, topics, mail: { available: true, address: null, pending: null, topics: { ...defaults }, ...mail } },
    server: { enabled: false, host: '', port: 587, security: 'starttls', username: '', hasPassword: false, fromAddress: '', fromName: 'Homelabrrr', outbox: { queued: 0, sent: 0, failed: 0, lastError: '' }, ...server },
    calls: [], refuse: '',
  };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const at = url.pathname.replace('/api', '');
    const method = request.method();
    const body = method === 'POST' || method === 'PUT' ? request.postDataJSON() : null;
    if (method !== 'GET') state.calls.push([method, at + url.search, body]);
    const json = (value) => route.fulfill({ json: value });
    if (at === '/auth/me') return json({ id: 7, username: 'operator', isAdmin, twoFactorEnabled: true, permissions: {} });
    if (state.refuse && method !== 'GET') return route.fulfill({ status: 400, json: { error: state.refuse } });
    if (at === '/notifications/mail/address') {
      if (method === 'POST') state.prefs.mail.pending = body.address;
      else if (url.search) state.prefs.mail.pending = null;
      else Object.assign(state.prefs.mail, { address: null, pending: null });
      return json(state.prefs);
    }
    if (at === '/notifications/mail/address/confirm') { Object.assign(state.prefs.mail, { address: state.prefs.mail.pending, pending: null }); return json(state.prefs); }
    if (at === '/notifications/preferences') {
      if (body?.topics) Object.assign(state.prefs.mail.topics, body.topics);
      if (body?.optOut !== undefined) state.prefs.optOut = body.optOut;
      return json(state.prefs);
    }
    if (at === '/notifications/mail/test') return json({ ok: true });
    if (at === '/notifications/mail') {
      if (body) { const { password, ...rest } = body; Object.assign(state.server, rest, password ? { hasPassword: true } : {}); }
      return json(state.server);
    }
    return json([]);
  });
  await page.goto(path);
  return state;
}

test('an address is confirmed with a code, then the choices can be changed', async ({ page }) => {
  const state = await open(page, '/account/notifications');
  await expect(page.getByRole('switch', { name: 'Mail: Maintenance' })).toBeDisabled();
  await page.getByLabel('Your mail address').fill('me@example.com');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText('Type the code we sent to me@example.com')).toBeVisible();
  const confirm = page.getByRole('button', { name: 'Confirm' });
  await page.getByLabel('Code').fill('12345');
  await expect(confirm).toBeDisabled();
  await page.getByLabel('Code').fill('123 456');
  state.refuse = 'Wrong code. Try again.';
  await confirm.click();
  await expect(page.getByRole('alert')).toHaveText('Wrong code. Try again.');
  state.refuse = '';
  await confirm.click();
  await expect(page.getByText('Mail goes to me@example.com')).toBeVisible();

  const toggle = (name) => page.getByRole('switch', { name: `Mail: ${name}` });
  await expect(toggle('Maintenance')).toBeChecked();
  await expect(toggle('Critical alerts')).toBeChecked();
  await expect(toggle('Finished work')).not.toBeChecked();
  await toggle('Maintenance').click();
  await expect(toggle('Maintenance')).not.toBeChecked();
  await page.getByRole('button', { name: 'Turn everything on' }).click();
  for (const { label } of topics) await expect(toggle(label)).toBeChecked();
  await page.getByRole('switch', { name: 'Discord: include my VMs' }).click();
  await expect.poll(() => state.calls.at(-1)).toEqual(['PUT', '/notifications/preferences', { optOut: true }]);
});

test('changing an address keeps the old one until the new one is confirmed', async ({ page }) => {
  const state = await open(page, '/account/notifications', { mail: { address: 'old@example.com' } });
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByLabel('Your mail address').fill('new@example.com');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText(/Until then, mail goes to old@example\.com/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Mail goes to old@example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByLabel('Your mail address')).toBeVisible();
  expect(state.calls.map(([method, at]) => `${method} ${at}`)).toEqual([
    'POST /notifications/mail/address', 'DELETE /notifications/mail/address?pending=1', 'DELETE /notifications/mail/address',
  ]);
});

test('without a mail server users are told, and administrators are led to it', async ({ page }) => {
  await open(page, '/account/notifications', { mail: { available: false } });
  await expect(page.getByText(/not set up on this portal yet/).getByRole('button', { name: 'Ask for it' })).toBeVisible();
  await expect(page.getByLabel('Your mail address')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await open(page, '/account/notifications', { mail: { available: false }, isAdmin: true });
  await page.getByRole('link', { name: 'Set up a mail server' }).click();
  await expect(page.getByRole('heading', { name: 'Mail server' })).toBeVisible();
});

test('an administrator sets up Proton Mail and sends a test', async ({ page }) => {
  const state = await open(page, '/admin/notifications', { isAdmin: true });
  await expect(page.getByRole('button', { name: 'Send a test' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Fill in Proton Mail' }).click();
  await expect(page.getByLabel('Server', { exact: true })).toHaveValue('smtp.protonmail.ch');
  await expect(page.getByText(/needs a paid plan/)).toBeVisible();
  await page.getByLabel('User name').fill('portal@example.com');
  await page.getByLabel('Password or token').fill('token');
  await page.getByLabel('Sender address').fill('portal@example.com');
  await page.getByLabel('Send mail').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Mail server saved.')).toBeVisible();
  expect(state.calls).toEqual([['PUT', '/notifications/mail', { enabled: true, host: 'smtp.protonmail.ch', port: 587, security: 'starttls', username: 'portal@example.com', fromAddress: 'portal@example.com', fromName: 'Homelabrrr', password: 'token' }]]);
  await expect(page.getByLabel('Password or token')).toHaveValue('');
  await expect(page.getByLabel('Password or token')).toHaveAttribute('placeholder', /Saved/);

  // The saved password is not sent again, and a refusal shows what the server said.
  await page.getByLabel('Send a test to').fill('me@example.com');
  await page.getByRole('button', { name: 'Send a test' }).click();
  await expect(page.getByText(/Sent to me@example.com/)).toBeVisible();
  state.refuse = 'Invalid login: 535 wrong user name or password';
  await page.getByRole('button', { name: 'Send a test' }).click();
  await expect(page.getByRole('alert')).toContainText('535 wrong user name');
});

test('undelivered mail is visible to administrators, also on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await open(page, '/admin/notifications', { isAdmin: true, server: { host: 'smtp.example.com', outbox: { queued: 3, sent: 9, failed: 1, lastError: 'Connection timeout' } } });
  await expect(page.getByText(/3 waiting to be sent, 1 not delivered/)).toBeVisible();
  await expect(page.getByText('Last problem: Connection timeout')).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(375);
});
