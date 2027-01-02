import { test, expect } from '@playwright/test';

const user = (extra) => ({ id: 1, username: 'root', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {}, ...extra });
const vm = (vmid, name, extra = {}) => ({ node: '1~pve', vmid, name, type: 'qemu', status: 'running', hostName: 'lab', addresses: [], mine: false, owners: [{ name: 'maja', id: 7 }], canOperate: true, ...extra });
const index = {
  vms: [vm(103, 'api-01', { addresses: ['10.10.10.23'], owners: [{ name: 'tobias', id: 8 }] }), vm(104, 'web-01')],
  users: [{ id: 8, name: 'tobias', role: 'Member', vmCount: 1 }],
  networks: [{ id: 3, name: 'shop-net', tag: 1010, subnets: ['10.10.10.0/24'] }],
  forwards: [{ firewallId: 2, firewall: 'fw', name: 'api-01 - SSH', protocol: 'tcp', externalIp: '203.0.113.1', externalPort: 2201, targetIp: '10.10.10.23', targetPort: 22 }],
  websites: [], hosts: [],
};

async function mock(page, me = user({ isAdmin: true }), search = (route) => route.fulfill({ json: index })) {
  await page.route('**/api/**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: me }));
  await page.route('**/api/search', search);
  await page.route('**/api/vms/1~pve/103/status', (route) => route.fulfill({ json: { node: 'pve', nodeRef: '1~pve', vmid: 103, name: 'api-01', status: 'running' } }));
}
// The page listens once it knows who is signed in.
async function visit(page, path) {
  await page.goto(path);
  await expect(page.locator('#app-sidebar')).toBeAttached();
}
const dialog = (page) => page.getByRole('dialog', { name: 'Search the portal' });
const box = (page) => page.getByRole('combobox', { name: 'Search the portal' });
const options = (page) => dialog(page).getByRole('option');

test('Ctrl+K finds the VM with an address and Enter opens it', async ({ page }) => {
  await mock(page);
  await visit(page, '/websites');
  await page.keyboard.press('Control+k');
  await expect(box(page)).toBeFocused();
  await box(page).fill('10.10.10.23');
  await expect(options(page).first()).toHaveText('api-01VM 103, running, tobias, 10.10.10.23');
  await expect(options(page).first().locator('mark')).toHaveText('10.10.10.23');
  await expect(dialog(page).getByRole('status')).toContainText('results, api-01, VM 103, running, tobias');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/vm\/1~pve\/103$/);
  await expect(dialog(page)).toHaveCount(0);
  // It is the first thing offered next time, on any other page.
  await visit(page, '/websites');
  await page.keyboard.press('Control+k');
  await expect(dialog(page).getByRole('group', { name: 'Recent' }).getByRole('option')).toHaveText([/^api-01/]);
});

test('arrows choose, and Escape leads back to where one was', async ({ page }) => {
  await mock(page);
  await visit(page, '/dashboard');
  const button = page.locator('#app-sidebar').getByRole('button', { name: 'Search the portal' });
  await button.click();
  await box(page).fill('web-01');
  await expect(options(page)).toHaveText([/^web-01/, /^Open SSH on web-01/]);
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(box(page)).toHaveAttribute('aria-activedescendant', await options(page).nth(1).getAttribute('id'));
  await page.keyboard.press('ArrowDown');
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  // The same key closes it again.
  await page.keyboard.press('Control+k');
  await expect(box(page)).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(dialog(page)).toHaveCount(0);
});

test('results stay in place while the list is loaded again, and a failure leaves the pages', async ({ page }) => {
  let answer = (route) => route.fulfill({ json: index });
  await mock(page, user({ isAdmin: true }), (route) => answer(route));
  await visit(page, '/dashboard');
  await page.keyboard.press('Control+k');
  await box(page).fill('api');
  await expect(options(page).first()).toContainText('api-01');
  await page.keyboard.press('Escape');
  let release;
  answer = async (route) => { await new Promise((resolve) => { release = resolve; }); return route.fulfill({ status: 500, json: {} }); };
  await page.keyboard.press('Control+k');
  await box(page).fill('api');
  await expect(options(page).first()).toContainText('api-01'); // the new answer is not there yet
  await expect.poll(() => !!release).toBe(true);
  release();
  await expect(dialog(page).getByRole('alert')).toContainText('This list may be out of date.');
  await expect(options(page).first()).toContainText('api-01');

  await visit(page, '/dashboard');
  answer = (route) => route.fulfill({ status: 500, json: {} });
  await page.keyboard.press('Control+k');
  await expect(dialog(page).getByRole('alert')).toContainText('Only pages are found.');
  await box(page).fill('audit');
  await expect(options(page).first()).toContainText('Audit log');
  answer = (route) => route.fulfill({ json: index });
  await dialog(page).getByRole('button', { name: 'Try again' }).click();
  await box(page).fill('tobias');
  await expect(options(page).first()).toContainText('Member, role Member, 1 VM');
});

test('a member finds their pages and nothing of the administration', async ({ page }) => {
  await mock(page, user(), (route) => route.fulfill({ json: { vms: [{ ...vm(101, 'mine'), owners: undefined, mine: true }], websites: [] } }));
  await visit(page, '/dashboard');
  await page.keyboard.press('Control+k');
  await box(page).fill('users');
  await expect(dialog(page).getByText('Nothing found.')).toBeVisible();
  await box(page).fill('mine');
  await expect(options(page).first()).toHaveText('mineVM 101, running');
});

test('a network and a forward are marked on their page', async ({ page }) => {
  await mock(page);
  const network = (id, name, tag) => ({ id, name, tag, mode: 'managed', subnet: null, firewallSync: [] });
  await page.route('**/api/admin/vlans', (route) => route.fulfill({ json: [network(2, 'other', 1009), network(3, 'shop-net', 1010)] }));
  await page.route('**/api/admin/vlans/usage', (route) => route.fulfill({ json: { 3: { vms: [{ node: '1~pve', vmid: 103, name: 'api-01' }], members: [{ name: 'tobias', id: 8 }] } } }));
  await page.route('**/api/admin/firewalls', (route) => route.fulfill({ json: [1, 2].map((id) => ({ id, name: `fw-${id}`, external_ip: '203.0.113.1' })) }));
  await page.route('**/api/admin/firewalls/*/vm-targets', (route) => route.fulfill({ json: { targets: [] } }));
  await page.route('**/api/admin/firewalls/2/vips', (route) => route.fulfill({ json: ['web-01 - HTTPS', 'api-01 - SSH'].map((name) => ({ name, extport: '1', mappedip: '10.10.10.23', mappedport: '22', managed: true, vms: [] })) }));
  await visit(page, '/dashboard');
  await page.keyboard.press('Control+k');
  await box(page).fill('1010');
  await options(page).first().click();
  await expect(page).toHaveURL(/\/admin\/vlans\?network=3$/);
  const row = page.locator('[data-linked]');
  await expect(row).toContainText('shop-net');
  await expect(row.getByRole('link', { name: 'tobias' })).toHaveAttribute('href', '/admin/users?user=8');
  await expect(row.getByRole('link', { name: 'api-01' })).toHaveAttribute('href', '/vm/1~pve/103');

  await page.keyboard.press('Control+k');
  await box(page).fill('2201');
  await page.keyboard.press('Enter');
  await expect(row).toContainText('api-01 - SSH');
  await expect(page.getByRole('combobox')).toHaveValue('2');
});

test('a website that the filters of its page hide is shown when somebody searched for it', async ({ page }) => {
  const sites = [{ id: 1, domain: 'shop.example.com', status: 'live' }, { id: 2, domain: 'wiki.example.com', status: 'error' }].map((site) => ({ steps: [], ...site }));
  await mock(page, user(), (route) => route.fulfill({ json: { vms: [], websites: sites.map((site) => ({ ...site, owner: 'maja' })) } }));
  await page.route('**/api/websites/sites', (route) => route.fulfill({ json: sites }));
  await page.route('**/api/websites/config', (route) => route.fulfill({ json: { servers: [{ id: 1, name: 'caddy' }] } }));
  await visit(page, '/websites');
  await page.getByRole('searchbox', { name: 'Search websites' }).fill('shop');
  await expect(page.getByText('wiki.example.com')).toBeHidden();
  await page.keyboard.press('Control+k');
  await box(page).fill('wiki');
  await options(page).first().click();
  await expect(page).toHaveURL(/\/websites\?site=2$/);
  await expect(page.locator('[data-linked]')).toContainText('wiki.example.com');
  await expect(page.locator('[data-linked]')).toBeInViewport();
  // The filters go on working.
  await page.getByRole('searchbox', { name: 'Search websites' }).fill('shop');
  await expect(page.getByText('wiki.example.com')).toBeHidden();
});

test('a key in a field or a dialog, and the page before signing in', async ({ page }) => {
  await mock(page);
  await visit(page, '/dashboard');
  await page.evaluate(() => { const input = document.body.appendChild(document.createElement('input')); input.id = 'field'; input.focus(); });
  await page.keyboard.press('Control+k');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#field')).toBeFocused();
  // Another dialog may hold something unsaved.
  await page.evaluate(() => { const other = document.body.appendChild(document.createElement('div')); other.id = 'other'; other.setAttribute('role', 'dialog'); });
  await page.keyboard.press('Control+k');
  await expect(dialog(page)).toHaveCount(0);

  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto('/login');
  await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(dialog(page)).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the button in the top bar opens it, with targets for a thumb', async ({ page }) => {
    await mock(page);
    await visit(page, '/dashboard');
    const button = page.getByRole('banner').getByRole('button', { name: 'Search the portal' });
    expect((await button.boundingBox()).width).toBeGreaterThanOrEqual(44);
    await button.tap();
    await expect(box(page)).toBeFocused();
    await box(page).fill('web-01');
    const option = options(page).first();
    expect((await option.boundingBox()).height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await option.tap();
    await expect(page).toHaveURL(/\/vm\/1~pve\/104$/);
    // From the menu as well, and closing it leads back to the page.
    await page.getByRole('button', { name: 'Open navigation' }).tap();
    await page.locator('#app-sidebar').getByRole('button', { name: 'Search the portal' }).tap();
    await dialog(page).getByRole('button', { name: 'Close' }).tap();
    await expect(page.locator('#app-sidebar')).not.toHaveAttribute('role', 'dialog');
  });
});
