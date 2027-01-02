import { test, expect } from '@playwright/test';

// Adding a host, its storage and maintenance, against a mocked API.
const GB = 1024 ** 3;
const pin = `${'AB:'.repeat(31)}CD`;
const host = { id: 1, name: 'rack-a', host: 'pve.example.com', port: 8006, token_id: 'portal@pve!web', verify_tls: true, tls_fingerprint: pin };
const online = { online: true, version: '9.1', vmCount: 3, runningVms: 2, nodes: [{ node: 'pve1', nodeRef: '1~pve1', status: 'online', cpu: 0.18, mem: 41 * GB, maxmem: 64 * GB, uptime: 3549600 }] };
const storages = [{ storage: 'local', type: 'dir', content: 'iso,backup', exposed: false }, { storage: 'local-lvm', type: 'lvmthin', content: 'images,rootdir', exposed: true }];

async function open(page, { hosts = [host], status = online, answers = {} } = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api/, '');
    if (request.method() !== 'GET') {
      const body = request.postDataJSON();
      sent.push([request.method(), path, body]);
      return route.fulfill(answers[path]?.(body) || { json: {} });
    }
    const replies = {
      '/auth/me': { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, permissions: {} },
      '/admin/pve-hosts': hosts, '/admin/pve-hosts/1/status': status, '/admin/pve-hosts/1/storages': storages,
      '/admin/capacity-settings': { memoryMode: 'warn', overcommitRatio: 1.5 },
    };
    return route.fulfill({ json: replies[path] ?? [] });
  });
  await page.goto('/admin/hosts');
  return sent;
}

test('a host is added after its certificate was compared, and the answers stay next to the buttons', async ({ page }) => {
  const sent = await open(page, {
    hosts: [],
    answers: {
      '/admin/pve-hosts/certificate-probe': () => ({ json: { fingerprint256: pin, subject: 'pve.example.com', issuer: 'Proxmox', selfSigned: true, validTo: 'Jan  1 00:00:00 2035 GMT' } }),
      '/admin/pve-hosts/test': ({ tlsFingerprint }) => ({ json: tlsFingerprint ? { ok: true, version: '9.1' } : { ok: false, error: 'The certificate is not trusted' } }),
    },
  });
  await expect(page.getByRole('heading', { name: 'Proxmox hosts' })).toBeVisible();
  await expect(page.getByText('No host yet')).toBeVisible();
  await page.getByRole('button', { name: 'Add host' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a Proxmox host' });
  const testIt = dialog.getByRole('button', { name: 'Test connection' });
  await expect(testIt).toBeDisabled();
  await dialog.getByLabel('Name', { exact: true }).fill('rack-a');
  await dialog.getByLabel('Address', { exact: true }).fill('pve.example.com');
  await dialog.getByLabel('API token ID').fill('portal@pve!web');
  await dialog.getByLabel('API token secret').fill('fixture-secret');
  await testIt.click();
  await expect(dialog.getByRole('status')).toContainText('The certificate is not trusted');
  await expect(dialog.getByRole('status')).toBeInViewport();

  await dialog.getByRole('button', { name: 'Fetch certificate' }).click();
  await dialog.getByLabel(/This is the certificate of my Proxmox host/).check();
  await expect(dialog.getByText('The certificate is not trusted')).toHaveCount(0); // it was about other input
  await testIt.click();
  await expect(dialog.getByText('Connected to Proxmox VE 9.1')).toBeInViewport();
  await dialog.getByRole('button', { name: 'Add host' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent.map(([method, path]) => `${method} ${path}`)).toEqual(['POST /admin/pve-hosts/test', 'POST /admin/pve-hosts/certificate-probe', 'POST /admin/pve-hosts/test', 'POST /admin/pve-hosts']);
  expect(sent[1][2]).toEqual({ host: 'pve.example.com', port: 8006 });
  expect(sent[3][2]).toEqual({
    name: 'rack-a', host: 'pve.example.com', port: 8006, tokenId: 'portal@pve!web', tokenSecret: 'fixture-secret', verifyTls: true, tlsFingerprint: pin,
    sshHost: '', sshPort: 22, sshUser: 'root', sshAuthType: 'key', sshSecret: '', hasSsh: false,
  });
});

test('another address throws away the certificate of the old one', async ({ page }) => {
  await open(page, { answers: { '/admin/pve-hosts/certificate-probe': () => ({ json: { fingerprint256: pin.replace('CD', 'EF'), subject: 'pve.example.com' } }) } });
  await page.getByRole('button', { name: 'Edit host rack-a' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit host rack-a' });
  await dialog.getByRole('button', { name: 'Fetch current certificate' }).click();
  const confirm = dialog.getByLabel(/This is the certificate of my Proxmox host/);
  await confirm.check();
  await dialog.getByLabel('Address', { exact: true }).fill('pve-2.example.com');
  await expect(confirm).toHaveCount(0);
});

test('storage is hidden from members, and shown again when the server refuses', async ({ page }) => {
  let refuse = false;
  const sent = await open(page, { answers: { '/admin/pve-hosts/1/storages/local-lvm': () => (refuse ? { status: 500, json: { error: 'Not now' } } : { json: { ok: true } }) } });
  await expect(page.getByText('They can choose local-lvm. Hidden: local.')).toBeVisible();
  await page.getByRole('button', { name: 'Change storage for members on rack-a' }).click();
  const control = page.getByRole('switch', { name: 'Members can choose local-lvm' });
  await control.click();
  await expect(page.getByText('They can choose none, so they cannot make VMs here. Hidden: local, local-lvm.')).toBeVisible();
  await expect.poll(() => sent).toEqual([['PUT', '/admin/pve-hosts/1/storages/local-lvm', { exposed: false }]]);
  await expect(control).toBeEnabled();
  refuse = true;
  await control.click();
  await expect(page.getByText('Not now')).toBeVisible();
  await expect(control).not.toBeChecked();
});

test('a host that does not answer says so and can be asked again', async ({ page }) => {
  await open(page, { status: { online: false, error: 'connect ETIMEDOUT' } });
  await expect(page.getByText('The portal cannot reach this host')).toBeVisible();
  await expect(page.getByText('Offline')).toBeVisible();
  await page.unroute('**/api/**');
  await page.route('**/api/admin/pve-hosts/1/status', (route) => route.fulfill({ json: online }));
  await page.route('**/api/admin/pve-hosts/1/storages', (route) => route.fulfill({ json: storages }));
  await page.route('**/api/admin/hardware-connections', (route) => route.fulfill({ json: [] }));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('3 VMs, 2 running')).toBeVisible();
});

test('maintenance explains itself before it starts', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: 'Maintenance on pve1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Maintenance on pve1' });
  await expect(dialog).toContainText('The VMs that run there keep running.');
  await dialog.getByLabel(/^Reason/).fill('Replacing a fan');
  await dialog.getByRole('button', { name: 'Start maintenance' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([['POST', '/admin/node-maintenance', { node: '1~pve1', reason: 'Replacing a fan', until: null }]]);
});

test.describe('in another time zone than the server', () => {
  test.use({ timezoneId: 'Europe/Copenhagen' });
  test('the end of a maintenance is the moment that was meant', async ({ page }) => {
    const sent = await open(page);
    await page.getByRole('button', { name: 'Maintenance on pve1' }).click();
    const dialog = page.getByRole('dialog', { name: 'Maintenance on pve1' });
    await dialog.getByLabel(/^Expected end/).fill('2030-07-11T18:00');
    await dialog.getByRole('button', { name: 'Start maintenance' }).click();
    await expect(dialog).toHaveCount(0);
    expect(sent[0][2].until).toBe('2030-07-11T16:00:00.000Z');
  });
});
