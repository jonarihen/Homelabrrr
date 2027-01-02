import { test, expect } from '@playwright/test';

// From no key at all to a shell on a VM that was made with a password.
const made = { id: 9, name: 'maja@homelabrrr', public_key: 'ssh-ed25519 AAAAnew maja@homelabrrr', created_here: true, encrypted: false, created_at: '2027-01-02T10:00:00Z' };
const laptop = { id: 1, name: 'laptop', public_key: 'ssh-ed25519 AAAAold laptop', created_here: false, encrypted: false, created_at: '2026-11-20T10:00:00Z' };

async function setup(page, { keys = [], config = null, cloudInit = { cloudInit: true, canReset: true, ciuser: 'ubuntu' }, refuse = () => false, settings = {} } = {}) {
  const seen = { keys: [...keys], created: 0, resets: [], saved: [], connects: [], scans: 0, deploys: [], downloads: 0, confirmed: false };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace('/api', '');
    const json = (data, status = 200) => route.fulfill({ status, json: data });
    if (path === '/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, canProvision: true, permissions: {} });
    if (path === '/auth/reauthenticate') { seen.confirmed = true; return json({ ok: true }); }
    if (path === '/preferences/console') return json(settings);
    if (path === '/ssh/keys/create') { seen.created += 1; seen.keys.push(made); return json(made, 201); }
    if (path === '/ssh/keys/9/private-key') {
      if (!seen.confirmed) return json({ error: 'Confirm your password', code: 'REAUTHENTICATION_REQUIRED' }, 403);
      seen.downloads += 1;
      return json({ privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----' });
    }
    if (path === '/ssh/keys') return json(seen.keys);
    if (path.startsWith('/ssh/config/')) {
      if (path.endsWith('/scan-fingerprint')) { seen.scans += 1; return json({ hostFingerprint: seen.resets.length ? 'SHA256:after' : 'SHA256:before' }); }
      if (method === 'PUT') { seen.saved.push(request.postDataJSON()); return json({ ok: true }); }
      return json(config);
    }
    if (path === '/ssh/connect') { seen.connects.push(request.postDataJSON()); return json({ token: `token-${seen.connects.length}`, identity: 'e'.repeat(64) }); }
    if (path.endsWith('/cloudinit')) return json(cloudInit);
    if (path.endsWith('/cloudinit-credentials')) { seen.resets.push(request.postDataJSON()); return json({ ok: true, rebooted: true }); }
    if (path === '/vms/1~pve1/101/status') return json({ node: 'pve1', nodeRef: '1~pve1', vmid: 101, name: 'web-01', status: 'running', uptime: seen.resets.length ? 1 : 9000 });
    if (path.endsWith('/detected-ips')) return json({ candidates: [{ ip: '192.0.2.10', source: 'guest_agent' }] });
    if (path === '/provision/images') return json([{ id: 1, name: 'Ubuntu 26.04', node: 'pve1', nodeRef: '1~pve1', status: 'ready' }]);
    if (path === '/vms/my-vlans') return json([{ id: 1, name: 'Lab', tag: 20 }]);
    if (path === '/provision/from-image') { seen.deploys.push(request.postDataJSON()); return json({ id: 1, node: 'pve1', nodeRef: '1~pve1', vmid: 102 }); }
    return json([]);
  });
  await page.routeWebSocket('**/api/ssh', (socket) => {
    const say = (msg) => socket.send(JSON.stringify(msg));
    if (refuse(seen)) { say({ type: 'error', code: 'SSH_AUTHENTICATION_FAILED', error: 'The VM rejected the login.' }); return; }
    say({ type: 'status', status: 'connected' });
    say({ type: 'opened', ch: 'main' });
  });
  return seen;
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const connected = (page) => expect(page.getByText('Connected', { exact: true })).toBeVisible();

test('without a key, the console makes one, puts it on the VM and opens', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/ssh/1~pve1/101?name=web-01');
  await button(page, 'Create a key for me').click();
  await expect(page.getByText(/This restarts web-01/)).toBeVisible();
  await expect(page.getByText('ubuntu', { exact: true })).toBeVisible();
  await button(page, 'Put the key on it and restart').click();
  await expect(page.getByText('Restarting web-01…')).toBeVisible();
  await expect(page.getByText('Waiting for web-01 to answer…')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 });
  expect(seen.resets).toEqual([{ sshKeyId: 9, keepSshKeys: true, reboot: true }]);
  // Cloud-init gave the VM a new server key, and the person reads which one.
  expect(seen.saved).toEqual([{ host: '192.0.2.10', port: 22, username: 'ubuntu', hostFingerprint: 'SHA256:after' }]);
  expect(seen.connects[0].keyId).toBe(9);
  await expect(page.getByRole('alert')).toContainText('SHA256:after');
});

test('an address that turns up while the VM restarts is the one it connects to', async ({ page }) => {
  const seen = await setup(page);
  await page.route('**/detected-ips', async (route) => {
    while (!seen.resets.length) await new Promise((resolve) => { setTimeout(resolve, 50); });
    await route.fulfill({ json: { candidates: [{ ip: '192.0.2.10', source: 'guest_agent' }] } });
  });
  await page.goto('/ssh/1~pve1/101?name=web-01');
  await button(page, 'Create a key for me').click();
  await button(page, 'Put the key on it and restart').click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(seen.saved).toEqual([{ host: '192.0.2.10', port: 22, username: 'ubuntu', hostFingerprint: 'SHA256:after' }]);
});

test('where the portal may not do it, there is a line to paste through VNC', async ({ page }) => {
  const seen = await setup(page, { cloudInit: { cloudInit: true, canReset: false, ciuser: 'ubuntu' } });
  await page.goto('/ssh/1~pve1/101?name=web-01');
  await button(page, 'Create a key for me').click();
  await expect(page.getByText('Only its owner can have the portal put one on it.')).toBeVisible();
  await expect(page.getByText("(echo; echo 'ssh-ed25519 AAAAnew maja@homelabrrr') >> ~/.ssh/authorized_keys")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open VNC' })).toHaveAttribute('href', '/vnc/1~pve1/101?name=web-01');
  await expect(button(page, 'Put the key on it and restart')).toHaveCount(0);
  await button(page, 'Continue').click();
  await expect(page.getByLabel('Key', { exact: true })).toHaveValue('9');
  await button(page, 'Connect').click();
  await connected(page);
  expect(seen.resets).toEqual([]);
});

test('a VM that turns the key down offers to take it', async ({ page }) => {
  const config = { host: '192.0.2.10', port: 22, username: 'ubuntu', hostFingerprint: 'SHA256:before', keyId: 1, complete: true };
  const seen = await setup(page, { keys: [laptop], config, refuse: ({ resets }) => !resets.length });
  await page.goto('/ssh/1~pve1/101?name=web-01');
  await expect(page.getByText('The VM rejected the login.').first()).toBeVisible();
  await button(page, 'Put my key on the VM').click();
  await expect(page.getByText('laptop')).toBeVisible();
  await button(page, 'Not now').click();
  // It leads to the form, and from there back again.
  await button(page, 'Is this key not on the VM yet?').click();
  await button(page, 'Put the key on it and restart').click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(seen.resets[0].sshKeyId).toBe(1);
});

test('a new VM gets the key the console will use, and one can be made in the form', async ({ page }) => {
  const seen = await setup(page, { keys: [laptop, { ...made, id: 4, name: 'desktop' }], settings: { defaultKeyId: 4 } });
  const fill = async () => {
    await page.goto('/provision');
    await page.getByText('Ubuntu 26.04').click();
    await page.getByLabel('Name', { exact: true }).fill('web-02');
    await page.getByLabel('Network', { exact: true }).selectOption('20');
  };
  await fill();
  await expect(page.getByRole('checkbox', { name: 'desktop' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'laptop' })).not.toBeChecked();
  await page.getByRole('checkbox', { name: 'desktop' }).uncheck();
  await expect(page.getByText(/With only a password, you reach the VM through VNC/)).toBeVisible();

  seen.keys = [];
  await fill();
  await expect(button(page, 'Create VM')).toBeDisabled();
  await button(page, 'Create a key for me').click();
  await expect(page.getByRole('checkbox', { name: 'maja@homelabrrr' })).toBeChecked();
  await button(page, 'Create VM').click();
  await expect.poll(() => seen.deploys.length).toBe(1);
  // The user is named, so the console knows later whom the key lets in.
  expect(seen.deploys[0]).toMatchObject({ sshKeyIds: [9], ciUser: 'ubuntu' });
});

test('the private half is only handed out after confirming who asks', async ({ page }) => {
  const seen = await setup(page, { keys: [laptop] });
  await page.goto('/ssh-keys');
  await expect(page.getByText('laptop', { exact: true })).toBeVisible();
  await expect(button(page, /^Download private key/)).toHaveCount(0);
  await button(page, 'Create a key').click();
  await button(page, /^Download private key/).click();
  const dialog = page.getByRole('dialog');
  expect(seen.downloads).toBe(0);
  await dialog.getByLabel(/password/i).fill('correct horse');
  const file = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /confirm|continue/i }).click();
  expect((await file).suggestedFilename()).toBe('maja@homelabrrr');
  expect(seen.downloads).toBe(1);
});
