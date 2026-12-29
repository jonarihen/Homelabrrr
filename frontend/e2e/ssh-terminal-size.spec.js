import { test, expect } from '@playwright/test';

test('the SSH console reports its size again once the shell connection is up', async ({ page }) => {
  await page.route('**/api/auth/me', route => route.fulfill({ json: {
    id: 11, username: 'operator', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {},
  } }));
  await page.route('**/api/vms/1~pve/101/status', route => route.fulfill({ json: { name: 'test-vm' } }));
  await page.route('**/api/ssh/keys', route => route.fulfill({ json: [{ id: 1, name: 'test-key' }] }));
  await page.route('**/api/ssh/config/1~pve/101', route => route.fulfill({ json: {
    host: '192.0.2.10', port: 22, username: 'root', hostFingerprint: 'SHA256:test',
  } }));
  await page.route('**/api/ssh/connect', route => route.fulfill({ json: { token: 'ssh-token' } }));

  // A size sent before the backend listens is lost, so only later ones count.
  let connected = false;
  const sizes = [];
  await page.routeWebSocket('**/api/ssh', socket => {
    socket.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (msg.type !== 'resize') return;
      if (connected) {
        sizes.push(msg);
        return;
      }
      connected = true;
      socket.send(JSON.stringify({ type: 'status', status: 'connected' }));
    });
  });

  await page.goto('/ssh/1~pve/101');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect.poll(() => sizes.length).toBeGreaterThan(0);
  expect(sizes[0].cols).toBeGreaterThan(80);
  expect(sizes[0].rows).toBeGreaterThan(24);
});
