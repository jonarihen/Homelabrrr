import { test, expect } from '@playwright/test';

// Publishing a domain, against a mocked API.
const steps = (...states) => ['DNS', 'Route', 'Certificate'].map((label, i) => ({ key: label, label, status: states[i], note: '' }));
const site = (id, domain, over = {}) => ({ id, serverId: 1, domain, url: `https://${domain}`, upstreamHost: '192.0.2.21', upstreamPort: 80, status: 'live', statusDetail: '', steps: steps('done', 'done', 'done'), managed: true, ownerUsername: 'maja', ...over });

async function open(page, { sites = [], path = '/websites', me = {}, routes = {} } = {}) {
  const state = { sites, sent: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname.replace('/api', '');
    const key = `${request.method()} ${at}`;
    if (request.method() !== 'GET') state.sent.push([key, request.postDataJSON()]);
    if (routes[key]) { const [status, json] = routes[key](state); return route.fulfill({ status, json }); }
    if (at === '/auth/me') return route.fulfill({ json: { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {}, ...me } });
    if (at === '/websites/config') return route.fulfill({ json: { servers: [{ id: 1, name: 'caddy', wanIp: '203.0.113.10', hasInspection: true }] } });
    if (at === '/websites/upstream-options') return route.fulfill({ json: { isAdmin: false, vms: [{ node: '1~pve', vmid: 101, ip: '192.0.2.21' }], subnets: [] } });
    if (at === '/vms') return route.fulfill({ json: [{ node: 'pve', nodeRef: '1~pve', vmid: 101, name: 'web-01' }] });
    return route.fulfill({ json: at === '/websites/sites' ? state.sites : [] });
  });
  await page.goto(path);
  return state;
}

test('a domain is checked, led to a VM and followed until it is live', async ({ page }) => {
  const state = await open(page, { routes: {
    'POST /websites/validate-dns': () => [200, { ok: true, message: 'app.example.com points at 203.0.113.10.' }],
    'POST /websites/sites': (now) => { now.sites = [site(9, 'app.example.com', { status: 'issuing', steps: steps('done', 'done', 'active') })]; return [201, {}]; },
  } });
  await page.getByRole('button', { name: 'Publish a website' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish a website' });
  await dialog.getByLabel('Domain').fill('app.example.com');
  await dialog.getByRole('button', { name: 'Check DNS' }).click();
  await expect(dialog.getByRole('status')).toContainText('points at 203.0.113.10');
  await dialog.getByRole('button', { name: /^web-01/ }).click();
  await expect(dialog.getByLabel('Address of the VM')).toHaveValue('192.0.2.21');
  await dialog.getByLabel('Port').fill('8080');
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // Without the field that only administrators may set.
  expect(state.sent.at(-1)).toEqual(['POST /websites/sites', { serverId: 1, domain: 'app.example.com', upstreamHost: '192.0.2.21', upstreamPort: 8080 }]);

  await expect(page.getByRole('list', { name: 'Steps of app.example.com' }).getByRole('listitem').last()).toHaveText('CertificateWorking…');
  state.sites = [site(9, 'app.example.com')];
  await expect(page.getByRole('cell', { name: 'Live' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('list', { name: /^Steps of/ })).toHaveCount(0);
});

test('a held site says why, is found by its state, and deleting asks first', async ({ page }) => {
  const held = site(3, 'wiki.example.com', { status: 'blocked', statusDetail: 'The inspection profile is full.', steps: steps('done', 'done', 'blocked') });
  const state = await open(page, { path: '/websites?site=3', sites: [site(1, 'shop.example.com'), held, site(4, 'old.example.com', { managed: false, kind: 'file_server' })], routes: {
    'DELETE /websites/sites/3': (now) => { now.sites = now.sites.filter(({ id }) => id !== 3); return [200, {}]; },
  } });
  await expect(page.locator('tr[data-linked]')).toContainText('wiki.example.com');
  await expect(page.getByText('The inspection profile is full.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit old.example.com' })).toHaveCount(0); // it is in the Caddyfile
  await page.getByLabel('State').selectOption('blocked');
  await expect(page.getByRole('link', { name: 'shop.example.com' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete wiki.example.com' }).click();
  expect(state.sent).toEqual([]);
  await page.getByRole('dialog', { name: 'Delete website' }).getByRole('button', { name: 'Delete website' }).click();
  await expect(page.getByText('wiki.example.com is deleted.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all websites' }).click();
  await expect(page.getByRole('link', { name: 'shop.example.com' })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the list fits, and only what changed can be saved', async ({ page }) => {
    const state = await open(page, { sites: [site(1, 'a-rather-long-name-for-a-shop.example.com')], routes: { 'PUT /websites/sites/1': () => [200, {}] } });
    await expect(page.getByRole('table')).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole('button', { name: /^Edit/ }).tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await dialog.getByLabel('Port').fill('3000');
    await dialog.getByRole('button', { name: 'Save changes' }).tap();
    await expect(dialog).toHaveCount(0);
    expect(state.sent).toEqual([['PUT /websites/sites/1', { upstreamHost: '192.0.2.21', upstreamPort: 3000 }]]);
  });
});
