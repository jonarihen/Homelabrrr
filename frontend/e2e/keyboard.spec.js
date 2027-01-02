import { test, expect } from '@playwright/test';

// The portal without a mouse, against a mocked API.
const me = { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {} };
const guest = { vmid: 101, name: 'web-01', node: 'pve1', nodeRef: '1~pve1', status: 'running', type: 'qemu', cpu: 0.1, maxcpu: 2, mem: 2 ** 30, maxmem: 2 ** 32, uptime: 7200 };
const b64 = (text) => Buffer.from(text).toString('base64');

async function setup(page, { user = me, console: settings = {}, answer = () => undefined } = {}) {
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api', '');
    const own = answer(path, request.method());
    if (own) return route.fulfill(own);
    if (path === '/auth/me') return user ? route.fulfill({ json: user }) : route.fulfill({ status: 401, json: {} });
    if (path === '/vms') return route.fulfill({ json: [guest] });
    if (path === '/vms/1~pve1/101/status') return route.fulfill({ json: guest });
    if (path === '/vms/1~pve1/101/schedule') return route.fulfill({ json: { schedule: null } });
    if (path === '/preferences/console') return route.fulfill({ json: settings });
    if (path === '/ssh/keys') return route.fulfill({ json: [{ id: 2, name: 'laptop', created_at: '2027-01-01T10:00:00Z', public_key: 'ssh-ed25519 AAAA' }] });
    if (path.startsWith('/ssh/config/')) return route.fulfill({ json: { host: '192.0.2.10', port: 22, username: 'maja', hostFingerprint: 'SHA256:known', keyId: 2, complete: true } });
    if (path === '/ssh/connect') return route.fulfill({ json: { token: 'token' } });
    return route.fulfill({ json: [] });
  });
  const seen = { sent: [], print: null };
  await page.routeWebSocket('**/api/ssh', (socket) => {
    const say = (msg) => socket.send(JSON.stringify(msg));
    seen.print = (text) => say({ type: 'data', ch: 'main', data: b64(text) });
    socket.onMessage((raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'data') seen.sent.push(Buffer.from(msg.data, 'base64').toString());
      if (msg.type === 'tmux') say({ type: 'tmux', id: msg.id, installed: false, sessions: [] });
    });
    say({ type: 'status', status: 'connected' });
    say({ type: 'opened', ch: 'main' });
  });
  return seen;
}

test('the first Tab offers to skip the menu, and an opened page takes the focus', async ({ page }) => {
  await setup(page);
  await page.goto('/dashboard');
  await expect(page.getByText('web-01').first()).toBeVisible();
  await expect(page.locator('body')).toBeFocused();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Refresh' })).toBeFocused();

  await page.getByRole('link', { name: 'SSH keys' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'SSH keys' })).toBeFocused();
  // Within a page the focus stays where it is.
  await page.getByRole('link', { name: 'Account', exact: true }).click();
  const tokens = page.getByRole('link', { name: 'API access' });
  await tokens.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/account\/api$/);
  await expect(tokens).toBeFocused();
});

test('the terminal tells a keyboard user how to leave it, and only them', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/ssh/1~pve1/101?name=web-01');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  const field = page.getByRole('textbox', { name: 'Terminal input' });
  await expect(field).toBeFocused();
  const hint = page.getByText('Ctrl+Shift+F leaves the terminal, Esc comes back');
  const shown = async () => (await hint.boundingBox()).width > 10;
  await expect.poll(shown).toBe(false);
  await expect(field).toHaveAccessibleDescription(/Ctrl\+Shift\+F leaves the terminal/);

  await page.keyboard.press('Tab'); // to the server, as ever
  await expect.poll(() => seen.sent).toEqual(['\t']);
  await page.keyboard.press('Control+Shift+F');
  await expect(page.getByLabel('Search the output', { exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('button:focus')).toHaveCount(1); // the toolbar
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(field).toBeFocused();
  await expect.poll(shown).toBe(true);
  await page.keyboard.type('l');
  await expect.poll(shown).toBe(false);

  await page.getByRole('button', { name: 'Search the output' }).click();
  await page.locator('.xterm-screen').click();
  await expect(field).toBeFocused();
  await expect.poll(shown).toBe(false);
});

test('screen reader support is a setting and makes the output readable', async ({ page }) => {
  const seen = await setup(page, { console: { screenReader: true } });
  await page.goto('/ssh/1~pve1/101?name=web-01');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  seen.print('12 packages updated\r\n');
  await expect(page.locator('.xterm-accessibility')).toContainText('12 packages updated');
  await page.keyboard.type('ls');
  await expect.poll(() => seen.sent.join('')).toBe('ls');
  await page.getByRole('button', { name: 'Console settings' }).click();
  const setting = page.getByLabel('Screen reader support');
  await expect(setting).toBeChecked();
  await setting.uncheck();
  await expect(page.locator('.xterm-accessibility')).toHaveCount(0);
});

test('a save that fails says so and leaves the focus on its button', async ({ page }) => {
  let status = 400;
  await setup(page, { answer: (path, method) => (path === '/ssh/keys' && method === 'POST' ? { status, json: { error: 'This is not a private key', warning: 'No public key could be found.' } } : undefined) });
  await page.goto('/ssh-keys');
  await page.getByRole('button', { name: 'Add a key you have' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an SSH key' });
  await dialog.getByLabel('Name').fill('laptop');
  await dialog.getByLabel(/^Private key/).fill('nonsense');
  // Both files can be chosen from the keyboard.
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Upload a private key file')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Upload a public key file')).toBeFocused();
  await page.keyboard.press('Tab'); // Cancel
  await page.keyboard.press('Tab');
  const add = dialog.getByRole('button', { name: 'Add key' });
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('This is not a private key');
  await expect(add).toBeFocused();

  // The next step takes it over.
  status = 200;
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /public half is missing/ }).getByRole('button', { name: 'Done' })).toBeFocused();
});

test('sign-in, account and off hours have names for their fields', async ({ page }) => {
  await setup(page, { user: null, answer: (path) => (path === '/auth/login' ? { status: 400, json: { error: 'Wrong user name or password' } } : undefined) });
  await page.goto('/login');
  await page.getByLabel('Username').fill('maja');
  await page.getByLabel('Password').fill('secret');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Wrong user name or password');

  await setup(page);
  await page.goto('/account');
  for (const [button, names] of [['Change username', ['Username']], ['Change password', ['Current password', 'New password', 'New password again']]]) {
    await page.getByRole('button', { name: button }).click();
    for (const name of names) await expect(page.getByLabel(name, { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await page.goto('/vm/1~pve1/101/power');
  await page.getByRole('button', { name: /off hours|set up/i }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Off hours' });
  await expect(dialog.getByLabel('Stop at')).toHaveValue('23:00');
  await expect(dialog.getByLabel('Start at')).toHaveValue('08:00');
});

test('a power action is announced while it runs and when it is done', async ({ page }) => {
  let status = 'running';
  await setup(page, { answer: (path) => {
    if (path === '/vms/1~pve1/101/status') return { json: { ...guest, status } };
    if (path === '/vms/1~pve1/101/action') { status = 'stopped'; return { json: {} }; }
    return undefined;
  } });
  await page.goto('/vm/1~pve1/101');
  const announced = page.getByRole('status').filter({ hasText: /The VM is|Shutting down/ });
  await expect(announced).toHaveText('The VM is running');
  await page.getByRole('button', { name: 'Power', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Shut down' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Shut down' }).click();
  await expect(announced).toHaveText('Shutting down…');
  await expect(announced).toHaveText('The VM is stopped');
});
