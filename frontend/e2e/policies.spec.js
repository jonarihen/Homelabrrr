import { test, expect } from '@playwright/test';

// The network rules on /admin/policies, as a map and as lists, with a
// mocked API only: no backend or FortiGate is contacted. Every page call is recorded so the tests pin the
// exact endpoints, payloads and order the page sends.
const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const delegate = { id: 7, username: 'netops', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: { canManagePolicies: true } };
const firewalls = [{ id: 1, name: 'edge-fw' }, { id: 2, name: 'lab-fw' }];
const vlan = (id, tag, name, subnet, synced = [1]) => ({
  id, tag, name, subnet: { network: subnet }, firewallSync: synced.map((firewallId) => ({ firewallId, subnet })),
});
const vlans = [
  vlan(1, 10, 'servers', '10.10.0.0/24'),
  vlan(2, 20, 'lab', '10.20.0.0/24'),
  vlan(3, 30, 'iot', '10.30.0.0/24'),
  vlan(4, 40, 'dmz', '10.40.0.0/24', [1, 2]),
  vlan(5, 99, 'storage', '10.99.0.0/24', []),
];
const ref = (v) => ({ id: v.id, name: v.name, tag: v.tag });
const policy = (policyid, src, dst, service, action = 'accept', extra = {}) => ({
  policyid, name: `p${policyid}`, srcintf: `vl${src.tag}`, dstintf: dst ? `vl${dst.tag}` : 'lab-root0', service, action,
  globalLabel: '', isInternet: !dst, srcVlan: ref(src), dstVlan: dst ? ref(dst) : null, ...extra,
});
const policies = [
  policy(11, vlans[0], vlans[1], ['HTTPS', 'SSH'], 'accept', { globalLabel: 'servers-lab' }),
  policy(12, vlans[1], vlans[2], ['ALL'], 'deny'),
  policy(13, vlans[0], null, ['ALL']),
  policy(14, vlans[3], vlans[0], ['DNS', 'PING']),
];
const addresses = [
  { name: 'NET-10.10.0.0_24', type: 'ipmask', subnet: '10.10.0.0 255.255.255.0', fqdn: '', comment: '' },
  { name: 'docs-site', type: 'fqdn', subnet: '', fqdn: 'docs.example.test', comment: '' },
];
const services = [
  { name: 'SSH', protocol: 'TCP/UDP/SCTP', tcpPortrange: '22', udpPortrange: '', category: 'Remote Access', comment: '' },
  { name: 'Minecraft', protocol: 'TCP/UDP/SCTP', tcpPortrange: '25565', udpPortrange: '', comment: '' },
  { name: 'SIP', protocol: 'TCP/UDP/SCTP', tcpPortrange: '', udpPortrange: '5060', comment: '' },
];
// The first render waits on the Vite dev server, which is slow on a busy CI runner.
const FIRST_RENDER = 15_000;
const PAGE_API = /\/api\/admin\/(firewalls|vlans|policies|objects)/;

async function mockPolicies(page, { user = admin, failFirstCreate = false } = {}) {
  const calls = [];
  let createAttempts = 0;
  await page.route('**/api/**', (route) => route.fulfill({ json: route.request().method() === 'GET' ? [] : {} }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: user }));
  await page.route(PAGE_API, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname.replace(/^\/api/, '');
    calls.push({ method, url: `${path}${url.search}`, ...(request.postData() ? { body: request.postDataJSON() } : {}) });
    if (method === 'GET') {
      const fwId = url.searchParams.get('firewallId');
      if (path === '/admin/firewalls') return route.fulfill({ json: firewalls });
      if (path === '/admin/vlans') return route.fulfill({ json: vlans });
      if (path === '/admin/policies') return route.fulfill({ json: fwId === '1' ? policies : [] });
      if (path === '/admin/objects/addresses') return route.fulfill({ json: addresses });
      if (path === '/admin/objects/services') return route.fulfill({ json: services });
    }
    if (method === 'POST' && path === '/admin/policies') {
      createAttempts += 1;
      if (failFirstCreate && createAttempts === 1) return route.fulfill({ status: 400, json: { error: 'Source VLAN 10 not synced to this firewall' } });
      return route.fulfill({ json: { policyIds: [21, 22] } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  return { calls, take: () => calls.splice(0) };
}

const node = (page, tag) => page.locator('[data-mesh]').getByRole('button', { name: `VLAN ${tag} ` });
const tab = (page, name) => page.getByRole('navigation', { name: 'Parts of the network rules' }).getByRole('link', { name: new RegExp(`^${name}`) });
const row = (page, text) => page.getByRole('row', { name: text });
const service = (modal, name) => modal.getByRole('checkbox', { name: new RegExp(`^${name}( |$)`) }).first();
const nothingChosen = (page) => expect(page.getByText('Choose the network that wants to reach another one.')).toBeVisible();
// Selecting a source re-lays out the mesh (460ms animation); wait for nodes to stop moving.
const layout = (page) => page.locator('[data-mesh] button', { hasText: /VLAN \d/ })
  .evaluateAll((els) => els.map((el) => `${el.style.left},${el.style.top},${getComputedStyle(el).transform}`).join('|'));
const settled = (page) => expect.poll(async () => {
  const before = await layout(page);
  await page.waitForTimeout(150);
  return before === await layout(page);
}).toBe(true);
const pickRoute = async (page, src, dst) => {
  await node(page, src).click();
  await settled(page);
  await node(page, dst).click();
};
const openPage = async (page, options) => {
  const api = await mockPolicies(page, options);
  await page.goto('/admin/policies');
  await expect(node(page, 10)).toBeVisible({ timeout: FIRST_RENDER });
  await expect.poll(() => api.calls.length).toBe(4);
  api.take();
  return api;
};
// The create form reads the firewall's services when it opens (twice: StrictMode).
const readServices = [1, 2].map(() => ({ method: 'GET', url: '/admin/objects/services?firewallId=1' }));
const confirmDelete = async (page, message) => {
  const dialog = page.getByRole('dialog', { name: /confirm/i }).or(page.getByRole('dialog').filter({ hasText: message }));
  await expect(dialog).toContainText(message);
  await dialog.getByRole('button', { name: /^Delete/ }).click();
};

test('the map shows the networks of the firewall, their rules and what the lines mean', async ({ page }) => {
  const api = await mockPolicies(page);
  await page.goto('/admin/policies');
  await expect(page.getByRole('heading', { name: 'Network rules' })).toBeVisible({ timeout: FIRST_RENDER });
  await expect.poll(() => api.calls.length).toBe(4);
  expect(api.take()).toEqual([
    { method: 'GET', url: '/admin/firewalls' },
    { method: 'GET', url: '/admin/firewalls' }, // dev StrictMode runs the mount effect twice
    { method: 'GET', url: '/admin/vlans' },
    { method: 'GET', url: '/admin/policies?firewallId=1' },
  ]);
  for (const tag of [10, 20, 30, 40]) await expect(node(page, tag)).toBeVisible();
  await expect(node(page, 99)).toHaveCount(0); // not synced to this firewall
  await expect(node(page, 10)).toContainText('2 rules, internet');
  await expect(node(page, 30)).toContainText('1 rule');
  for (const label of ['allows everything', 'allows some services', 'blocks']) await expect(page.getByRole('listitem').filter({ hasText: label })).toBeVisible();
  await expect(page.getByLabel('Firewall', { exact: true })).toHaveValue('1');
  await expect(page.locator('svg path[stroke="transparent"]')).toHaveCount(3); // the rule to the internet has no line
  await expect(page.locator('svg path[stroke="var(--danger)"]')).toHaveCount(1);
  await nothingChosen(page);
});

test('search, zoom and the firewall picker drive the mesh', async ({ page }) => {
  const api = await openPage(page);
  // Search fades non-matching nodes and marks matches.
  const find = page.getByRole('searchbox', { name: 'Find a network' });
  await find.fill('io');
  await expect(node(page, 30)).toHaveAttribute('data-found', '');
  await expect(node(page, 10)).toHaveCSS('opacity', '0.22');
  await find.fill('');
  await expect(node(page, 10)).toHaveCSS('opacity', '1');
  await expect(node(page, 30)).not.toHaveAttribute('data-found');

  // Zoom controls and recenter.
  await expect(page.getByRole('button', { name: 'Recenter' })).toHaveCount(0);
  await page.getByTitle('Zoom in').click();
  await expect(page.getByText('125%')).toBeVisible();
  await page.getByTitle('Zoom out').click();
  await page.getByTitle('Zoom out').click();
  await expect(page.getByText('80%')).toBeVisible();
  await page.getByRole('button', { name: 'Recenter' }).click();
  await expect(page.getByText('100%')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recenter' })).toHaveCount(0);

  // Switching firewall reloads that firewall's mesh.
  await page.getByLabel('Firewall', { exact: true }).selectOption('2');
  await expect(node(page, 10)).toHaveCount(0);
  await expect(node(page, 40)).toBeVisible();
  await expect.poll(() => api.calls.length).toBe(2);
  expect(api.take()).toEqual([
    { method: 'GET', url: '/admin/vlans' },
    { method: 'GET', url: '/admin/policies?firewallId=2' },
  ]);
});

test('a source selection highlights its peers and steps back out', async ({ page }) => {
  await openPage(page);
  await node(page, 10).click();
  await expect(page.getByText('From servers. Now choose where it may go.')).toBeVisible();
  await expect(node(page, 10)).toHaveAttribute('aria-pressed', 'true');
  await expect(node(page, 20)).toContainText('has a rule with it');
  await expect(node(page, 30)).toContainText('no rule yet');
  // The same in words beside the map.
  const list = page.getByRole('region', { name: 'What servers may reach' });
  await expect(list).toContainText('Allowed: HTTPS and SSH');
  await expect(list.getByRole('button', { name: 'Allow iot' })).toBeVisible();

  // Esc steps back out of the source selection; Clear does too.
  await page.keyboard.press('Escape');
  await nothingChosen(page);
  await node(page, 10).click();
  await list.getByRole('button', { name: 'Clear' }).click();
  await nothingChosen(page);
  // Clicking the source again also clears it.
  await node(page, 10).click();
  await node(page, 10).click();
  await nothingChosen(page);
});

test('picking source and destination opens the create modal and posts the exact payload', async ({ page }) => {
  const api = await openPage(page, { failFirstCreate: true });
  await pickRoute(page, 10, 30);
  const modal = page.getByRole('dialog', { name: 'New network rule' });
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('servers');
  await expect(modal).toContainText('10.30.0.0/24');
  await expect(modal).toContainText('Allows all traffic from servers to iot.');
  await expect(modal).toContainText('Every machine in servers can then reach every port in iot.');

  await service(modal, 'SSH').click();
  await service(modal, 'HTTPS').click();
  await service(modal, 'Ping').click();
  await service(modal, 'Ping').click();
  await expect(service(modal, 'All traffic')).not.toBeChecked();
  await expect(modal).toContainText('Allows SSH and HTTPS from servers to iot.');
  await modal.getByLabel('Also the other way').check();
  await expect(modal).toContainText('Lets iot open connections to servers too.');
  await expect(modal).toContainText('Allows SSH and HTTPS from servers to iot, and the same from iot to servers.');

  await modal.getByRole('button', { name: 'Create rule' }).click();
  await expect(modal).toContainText('Source VLAN 10 not synced to this firewall');
  await modal.getByRole('button', { name: 'Create rule' }).click();
  await expect(modal).toHaveCount(0);
  await nothingChosen(page);
  await expect.poll(() => api.calls.length).toBe(6);
  const payload = { firewallId: 1, srcVlanTag: 10, dstVlanTag: 30, services: ['SSH', 'HTTPS'], action: 'accept', bidirectional: true };
  expect(api.take()).toEqual([
    ...readServices,
    { method: 'POST', url: '/admin/policies', body: payload },
    { method: 'POST', url: '/admin/policies', body: payload },
    { method: 'GET', url: '/admin/vlans' },
    { method: 'GET', url: '/admin/policies?firewallId=1' },
  ]);

});

test('the create modal resets to all traffic and closes without posting', async ({ page }) => {
  const api = await openPage(page);
  const modal = page.getByRole('dialog', { name: 'New network rule' });
  await pickRoute(page, 20, 40);
  await service(modal, 'DNS').click();
  await service(modal, 'All traffic').click();
  await expect(modal).toContainText('Allows all traffic from lab to dmz.');
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await nothingChosen(page);
  await settled(page);
  await pickRoute(page, 20, 40);
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await expect(modal).toHaveCount(0);
  expect(api.take()).toEqual([...readServices, ...readServices]);
});

test('a service object of the firewall can be chosen, also by a delegated policy manager', async ({ page }) => {
  const api = await mockPolicies(page, { user: delegate });
  await page.goto('/admin/policies');
  await expect(node(page, 10)).toBeVisible({ timeout: FIRST_RENDER });
  await pickRoute(page, 10, 30);
  const modal = page.getByRole('dialog', { name: 'New network rule' });
  const own = modal.getByRole('group', { name: 'More services on this firewall' });
  await expect(own.getByRole('checkbox')).toHaveCount(2); // SSH is one of the common ones above
  await expect(own).toContainText('TCP 25565');
  await own.getByLabel(/Minecraft/).check();
  await expect(modal).toContainText('Allows Minecraft from servers to iot.');
  await service(modal, 'SSH').click();
  await expect(modal).toContainText('Allows Minecraft and SSH from servers to iot.');
  await modal.getByRole('button', { name: 'Create rule' }).click();
  await expect(modal).toHaveCount(0);
  expect(api.calls.find((call) => call.method === 'POST').body.services).toEqual(['Minecraft', 'SSH']);
});

test('the common services still work when the firewall does not answer with its own', async ({ page }) => {
  await openPage(page);
  await page.route('**/api/admin/objects/services**', (route) => route.fulfill({ status: 500, json: { error: 'upstream' } }));
  await pickRoute(page, 10, 30);
  const modal = page.getByRole('dialog', { name: 'New network rule' });
  await expect(modal).toContainText('The services of this firewall could not be loaded.');
  await service(modal, 'DNS').click();
  await expect(modal).toContainText('Allows DNS from servers to iot.');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test('a list replaces the mesh: choose a network, allow more and delete', async ({ page }) => {
    const api = await mockPolicies(page);
    await page.goto('/admin/policies');
    const from = page.getByLabel('From network');
    await expect(from.locator('option')).toHaveCount(5, { timeout: FIRST_RENDER });
    await expect(page.getByRole('searchbox', { name: 'Find a network' })).toHaveCount(0);
    await from.selectOption({ label: 'servers (VLAN 10)' });
    const list = page.getByRole('region', { name: 'What servers may reach' });
    await expect(list).toContainText('Allowed: all traffic'); // the internet
    await expect(list).toContainText('Allowed: HTTPS and SSH');
    expect(await page.evaluate(() => document.querySelector('main').scrollWidth <= window.innerWidth)).toBe(true);

    await list.getByRole('button', { name: 'Allow dmz' }).click();
    const modal = page.getByRole('dialog', { name: 'New network rule' });
    await service(modal, 'HTTPS').click();
    await expect(modal).toContainText('Allows HTTPS from servers to dmz.');
    await modal.getByRole('button', { name: 'Create rule' }).click();
    await expect(modal).toHaveCount(0);
    expect(api.calls.find((call) => call.method === 'POST').body).toMatchObject({ srcVlanTag: 10, dstVlanTag: 40, services: ['HTTPS'] });

    // The chosen network stays.
    await expect(from).toHaveValue('10');
    await list.getByRole('button', { name: 'Delete the rule to lab' }).click();
    await confirmDelete(page, 'Delete the rule from servers to lab?');
    await expect.poll(() => api.calls.filter((call) => call.method === 'DELETE')).toEqual([{ method: 'DELETE', url: '/admin/policies/11?firewallId=1' }]);
  });

  test('the mesh comes back to life when the window gets wider', async ({ page }) => {
    await mockPolicies(page);
    await page.goto('/admin/policies');
    await expect(page.getByLabel('From network')).toBeVisible({ timeout: FIRST_RENDER });
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(node(page, 10)).toBeVisible();
    await settled(page);
    await page.locator('[data-mesh]').hover({ position: { x: 300, y: 300 } });
    await page.mouse.wheel(0, -200);
    await expect(page.getByRole('button', { name: 'Recenter' })).toBeVisible();
  });
});

test('a rule is deleted from the list', async ({ page }) => {
  const api = await openPage(page);
  await expect(tab(page, 'All rules')).toContainText('4');
  await tab(page, 'All rules').click();
  await expect(page).toHaveURL(/\/admin\/policies\/rules$/);
  await expect(row(page, 'servers to lab')).toContainText('servers-lab');
  await expect(row(page, 'the internet')).toContainText('All traffic');
  await expect(row(page, 'the internet').getByRole('button')).toHaveCount(0);
  await expect(row(page, 'lab to iot')).toContainText('Blocked');
  expect(api.take()).toEqual([]);

  await row(page, 'dmz to servers').getByRole('button').click();
  await confirmDelete(page, 'It allows DNS and Ping from dmz to servers');
  await expect.poll(() => api.calls.length).toBe(3);
  expect(api.take()).toEqual([
    { method: 'DELETE', url: '/admin/policies/14?firewallId=1' },
    { method: 'GET', url: '/admin/vlans' },
    { method: 'GET', url: '/admin/policies?firewallId=1' },
  ]);
});

test('a route shows a hover card and a popover that deletes its policy', async ({ page }) => {
  const api = await openPage(page);
  // Hover shows the route card; a click pins the popover with its delete action.
  const hit = page.locator('svg path[stroke="transparent"]').first();
  await hit.dispatchEvent('mouseover', { clientX: 500, clientY: 600 });
  await expect(page.getByText('Allows HTTPS and SSH')).toBeVisible();
  await hit.dispatchEvent('mouseout', { clientX: 500, clientY: 600 });
  await expect(page.getByText('Allows HTTPS and SSH')).toHaveCount(0);
  await hit.dispatchEvent('click', { clientX: 500, clientY: 600 });
  const deleteRoute = page.getByRole('button', { name: 'Delete this rule' });
  await expect(deleteRoute).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(deleteRoute).toHaveCount(0);
  await hit.dispatchEvent('click', { clientX: 500, clientY: 600 });
  await deleteRoute.click();
  await confirmDelete(page, 'Delete the rule from servers to lab?');
  await expect(deleteRoute).toHaveCount(0);
  await expect.poll(() => api.calls.length).toBe(3);
  expect(api.take()).toEqual([
    { method: 'DELETE', url: '/admin/policies/11?firewallId=1' },
    { method: 'GET', url: '/admin/vlans' },
    { method: 'GET', url: '/admin/policies?firewallId=1' },
  ]);
});

// Viewport point halfway along a route's hit path, so a real mouse lands on the stroke.
const routeMidpoint = (hit) => hit.evaluate((path) => {
  const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
  return { x: point.x, y: point.y };
});

test('a real mouse hovers and clicks a route line above the node layer', async ({ page }) => {
  await openPage(page);
  const { x, y } = await routeMidpoint(page.locator('svg path[stroke="transparent"]').first());
  await page.mouse.move(x, y);
  await expect(page.getByText('Allows HTTPS and SSH')).toBeVisible();
  await page.mouse.click(x, y);
  await expect(page.getByRole('button', { name: 'Delete this rule' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Delete this rule' })).toHaveCount(0);
  // A pan that starts on a route moves the canvas without opening the popover.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 50, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Recenter' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete this rule' })).toHaveCount(0);
});

test('a real mouse still clicks and drags a VLAN node', async ({ page }) => {
  await openPage(page);
  const center = async () => {
    const box = await node(page, 30).boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  await page.mouse.click(...await center());
  await expect(page.getByText('From iot. Now choose where it may go.')).toBeVisible();
  await page.keyboard.press('Escape');
  await settled(page);
  const before = await node(page, 30).evaluate((el) => el.style.left);
  const [x, y] = await center();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => node(page, 30).evaluate((el) => el.style.left)).not.toBe(before);
});

test('Enter in the search for a service creates no rule', async ({ page }) => {
  const api = await openPage(page);
  await page.route('**/api/admin/objects/services**', (route) => route.fulfill({ json: Array.from({ length: 8 }, (_, i) => ({ name: `Game ${i}`, protocol: 'TCP/UDP/SCTP', tcpPortrange: `2700${i}`, udpPortrange: '' })) }));
  await pickRoute(page, 10, 30);
  const modal = page.getByRole('dialog', { name: 'New network rule' });
  await modal.getByLabel('Find a service').fill('Game 3');
  await modal.getByLabel('Find a service').press('Enter');
  await modal.getByRole('checkbox', { name: 'Game 3' }).check();
  await modal.getByRole('button', { name: 'Create rule' }).click();
  await expect(modal).toHaveCount(0);
  expect(api.calls.filter((call) => call.method === 'POST').map((call) => call.body.services)).toEqual([['Game 3']]);
});

test('what belongs to one firewall is gone at once when another is chosen', async ({ page }) => {
  await openPage(page);
  await tab(page, 'Addresses').click();
  await expect(row(page, 'docs-site')).toBeVisible();
  await page.route(/firewallId=2/, () => {}); // the other one does not answer
  await page.getByLabel('Firewall', { exact: true }).selectOption('2');
  await expect(row(page, 'docs-site')).toHaveCount(0);
  await expect(page.getByText('Loading the addresses')).toBeAttached();
  await tab(page, 'All rules').click();
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
  await page.getByLabel('Firewall', { exact: true }).selectOption('1');
  await expect(page.getByRole('button', { name: /^Delete/ }).first()).toBeVisible();
});

test('deleting a rule far down the list leaves the page where it is', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await openPage(page);
  let rules = Array.from({ length: 30 }, (_, i) => policy(100 + i, vlans[0], vlans[1], ['SSH']));
  await page.route('**/api/admin/policies**', (route) => {
    if (route.request().method() === 'DELETE') { rules = rules.slice(0, -1); return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ json: rules });
  });
  await page.goto('/admin/policies/rules');
  await expect(tab(page, 'All rules')).toContainText('30');
  await page.getByRole('button', { name: /^Delete/ }).last().click();
  const top = () => page.locator('main').evaluate((main) => main.scrollTop);
  const before = await top();
  expect(before).toBeGreaterThan(300);
  await page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click();
  await expect(tab(page, 'All rules')).toContainText('29');
  expect(await top()).toBeGreaterThan(before - 150); // one row less
});

test('address objects are listed, created and deleted', async ({ page }) => {
  const api = await openPage(page);

  await tab(page, 'Addresses').click();
  await expect(page.getByRole('row')).toHaveCount(3); // the titles and two addresses
  await expect(row(page, 'docs-site')).toContainText('docs.example.test');
  await expect(row(page, 'NET-10.10.0.0_24')).toContainText('network');
  expect(api.take()).toEqual([
    { method: 'GET', url: '/admin/objects/addresses?firewallId=1' },
    { method: 'GET', url: '/admin/objects/services?firewallId=1' },
  ]);

  await page.getByRole('button', { name: 'New address' }).click();
  const modal = page.getByRole('dialog', { name: 'New address' });
  await modal.getByLabel('Name').fill('NET-10.10.5.0_24');
  await modal.getByLabel('Address').fill('10.10.5.0 255.255.255.0');
  await modal.getByLabel('Comment').fill('lab subnet');
  await modal.getByRole('button', { name: 'Create address' }).click();
  await expect(modal).toHaveCount(0);
  await row(page, 'docs-site').getByRole('button').click();
  await confirmDelete(page, 'Delete the address docs-site?');
  await expect.poll(() => api.calls.length).toBe(6);
  expect(api.take()).toEqual([
    { method: 'POST', url: '/admin/objects/addresses', body: { firewallId: 1, name: 'NET-10.10.5.0_24', subnet: '10.10.5.0 255.255.255.0', comment: 'lab subnet' } },
    { method: 'GET', url: '/admin/objects/addresses?firewallId=1' },
    { method: 'GET', url: '/admin/objects/services?firewallId=1' },
    { method: 'DELETE', url: '/admin/objects/addresses/docs-site?firewallId=1' },
    { method: 'GET', url: '/admin/objects/addresses?firewallId=1' },
    { method: 'GET', url: '/admin/objects/services?firewallId=1' },
  ]);

  // Back to the map, which sets itself up again.
  await page.goBack();
  await expect(node(page, 10)).toBeVisible();
  await settled(page);
  await node(page, 10).click();
  await expect(page.getByText('From servers. Now choose where it may go.')).toBeVisible();
});

test('service objects are listed, created and deleted', async ({ page }) => {
  const api = await openPage(page);
  await tab(page, 'Services').click();
  await expect(page.getByRole('row')).toHaveCount(4);
  await expect(row(page, 'Minecraft')).toContainText('25565');
  await expect(row(page, 'SIP')).toContainText('5060');
  await page.getByRole('button', { name: 'New service' }).click();
  const modal = page.getByRole('dialog', { name: 'New service' });
  await modal.getByLabel('Name').fill('Plex');
  await modal.getByLabel('TCP ports').fill('32400');
  await modal.getByLabel('UDP ports').fill('32410-32414');
  await modal.getByLabel('Comment').fill('media');
  await modal.getByRole('button', { name: 'Create service' }).click();
  await expect(modal).toHaveCount(0);
  await row(page, 'SIP').getByRole('button').click();
  await confirmDelete(page, 'Delete the service SIP?');
  await expect.poll(() => api.calls.length).toBe(8);
  expect(api.take()).toEqual([
    { method: 'GET', url: '/admin/objects/addresses?firewallId=1' },
    { method: 'GET', url: '/admin/objects/services?firewallId=1' },
    { method: 'POST', url: '/admin/objects/services', body: { firewallId: 1, name: 'Plex', tcpPortrange: '32400', udpPortrange: '32410-32414', comment: 'media' } },
    { method: 'GET', url: '/admin/objects/addresses?firewallId=1' },
    { method: 'GET', url: '/admin/objects/services?firewallId=1' },
    { method: 'DELETE', url: '/admin/objects/services/SIP?firewallId=1' },
    { method: 'GET', url: '/admin/objects/addresses?firewallId=1' },
    { method: 'GET', url: '/admin/objects/services?firewallId=1' },
  ]);
});

test('a delegated policy manager sees only the rules, also with a link to the rest', async ({ page }) => {
  const api = await mockPolicies(page, { user: delegate });
  await page.goto('/admin/policies');
  await expect(tab(page, 'All rules')).toContainText('4', { timeout: FIRST_RENDER });
  await expect(tab(page, 'Addresses')).toHaveCount(0);
  await expect(tab(page, 'Services')).toHaveCount(0);
  await page.goto('/admin/policies/addresses');
  await expect(page).toHaveURL(/\/admin\/policies$/);
  expect(api.calls.some((call) => call.url.startsWith('/admin/objects'))).toBe(false);
});
