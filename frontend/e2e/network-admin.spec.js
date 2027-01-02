import { test, expect } from '@playwright/test';

// Networks, firewalls, workflows and the Caddy servers, with a mocked API only.
const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const firewall = { id: 1, name: 'edge-fw', host: '192.0.2.1', port: 443, vdom: 'lab', parent_interface: 'fortilink', wan_interface: 'wan1', vlan_range_start: 1001, vlan_range_end: 1999, verify_tls: true };
const lab = { id: 4, name: 'lab', tag: 1020, mode: 'managed', subnet: { network: '10.10.20.0/24' }, firewallSync: [{ firewallId: 1, firewallName: 'edge-fw', subnet: '10.10.20.0/24' }] };
const PHONE = { width: 390, height: 780 };

// `mocks` by path, or by method and path. Everything that changes something is recorded.
async function open(page, path, mocks) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const url = new URL(request.url()).pathname.replace(/^\/api/, '');
    if (request.method() !== 'GET') sent.push({ call: `${request.method()} ${url}`, body: request.postDataJSON() });
    const answer = mocks[`${request.method()} ${url}`] ?? (request.method() === 'GET' ? mocks[url] ?? [] : { ok: true });
    return route.fulfill({ json: answer });
  });
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
  await page.goto(path);
  return sent;
}
const fitsPhone = async (page) => {
  await page.setViewportSize(PHONE);
  expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.querySelector('main').scrollWidth) <= window.innerWidth)).toBe(true);
};
const dialog = (page, name) => page.getByRole('dialog', { name });

test('a network is created and put on the firewall, and a refusal there is not lost', async ({ page }) => {
  const sent = await open(page, '/admin/vlans', {
    '/admin/vlans': [lab], '/admin/firewalls': [firewall], '/admin/vlans/usage': { 4: { members: [], vms: [] } },
    '/admin/vlans/subnet/1001': { network: '10.10.1.0/24', gateway: '10.10.1.1' },
    'POST /admin/vlans': { id: 9 }, 'POST /admin/vlans/9/sync': [{ firewall: 'edge-fw', status: 'error', error: 'The interface exists already' }],
  });
  const row = page.getByRole('row', { name: /^lab/ });
  await expect(row).toContainText('On edge-fw', { timeout: 15_000 });
  await expect(row).toContainText('Nobody yet');
  await page.getByRole('button', { name: 'New network' }).click();
  const form = dialog(page, 'New network');
  await expect(form.getByLabel('Name')).toBeFocused();
  await expect(form.getByLabel('Tag', { exact: true })).toHaveValue('1001');
  await expect(form).toContainText('10.10.1.0/24');
  await form.getByLabel('Name').fill('games');
  await form.getByLabel(/Give out addresses/).uncheck();
  await form.getByRole('button', { name: 'Create network' }).click();
  await expect(form.getByRole('alert')).toContainText('games was created, but it is not on the firewall. edge-fw: The interface exists already');
  expect(sent).toEqual([
    { call: 'POST /admin/vlans', body: { name: 'games', description: '', tag: 1001, mode: 'managed', subnetCidr: '' } },
    { call: 'POST /admin/vlans/9/sync', body: { allowInternet: true, enableDhcp: false } },
  ]);
  // It is there now, so it cannot be created twice.
  await expect(form.getByRole('button', { name: 'Create network' })).toHaveCount(0);
  await form.getByText('Close', { exact: true }).click();

  // One that exists elsewhere, with a tag that no firewall takes.
  await page.getByRole('button', { name: 'New network' }).click();
  await form.getByLabel('Tag', { exact: true }).fill('3000');
  await expect(form).toContainText('No firewall takes the tag 3000');
  await form.getByLabel(/Exists already/).check();
  await form.getByLabel('Name').fill('home');
  await form.getByLabel('Tag', { exact: true }).fill('11');
  await form.getByLabel('Addresses', { exact: true }).fill('192.168.11.0/24');
  await form.getByRole('button', { name: 'Create network' }).click();
  await expect(form).toHaveCount(0);
  expect(sent.at(-1)).toEqual({ call: 'POST /admin/vlans', body: { name: 'home', description: '', tag: '11', mode: 'tagged_only', subnetCidr: '192.168.11.0/24' } });
  await fitsPhone(page);
  await expect(row.getByRole('button', { name: 'Edit' })).toBeVisible();
});

test('a firewall shows how it is doing, groups its rules and keeps what is saved', async ({ page }) => {
  const sent = await open(page, '/admin/firewalls', {
    '/admin/firewalls': [firewall], '/admin/firewalls/1/status': { online: true, version: 'v7.6.4', serial: 'FGT1', vlanCount: 3 },
    '/admin/firewalls/1/switches': [{ name: 'sw-01', serial: 'S1', ports: [{ name: 'port1' }, { name: 'port2' }] }],
    'POST /admin/firewalls/1/regroup-policies': { rootRelabeled: 1, rootMoved: 0, labRelabeled: 2, labMoved: 1, warnings: ['lab policy 12 move: refused'] },
  });
  await expect(page.getByText('Online')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Group rules' }).click();
  await dialog(page, 'Group the rules on edge-fw?').getByRole('button', { name: 'Group the rules' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done' })).toHaveText('Done: 3 rules got another group, 1 rule moved.Not all of them: look at rule 12 on the firewall.');

  await page.getByRole('button', { name: 'Edit firewall edge-fw' }).click();
  const form = dialog(page, 'Edit edge-fw');
  await form.getByLabel(/^Switch/).selectOption('sw-01');
  await form.getByLabel('Port (optional)').selectOption('port2');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toHaveCount(0);
  expect(sent.at(-1)).toMatchObject({ call: 'PUT /admin/firewalls/1', body: { name: 'edge-fw', host: '192.0.2.1', port: 443, apiKey: '', verifyTls: true, vlanRangeStart: 1001, trunkSwitchSerial: 'sw-01', trunkSwitchPort: 'port2' } });
  await fitsPhone(page);
});

const step = (key, action, label, params, more = {}) => ({ id: key.length, step_key: key, action, label, params, condition: '', enabled: 1, continue_on_error: 0, ...more });
const workflowMocks = {
  '/admin/firewalls': [firewall],
  '/workflows/catalog': {
    actions: [
      { action: 'create_policy', label: 'Create firewall policy', description: 'Makes one.', params: [
        { name: 'name', type: 'string', required: true }, { name: 'srcintf', type: 'stringlist', required: true },
        { name: 'action', type: 'select', options: ['accept', 'deny'], default: 'accept' }, { name: 'skipIfExists', type: 'boolean', default: true, help: 'Skip if it is there' },
      ] },
      { action: 'create_route', label: 'Create static route', params: [{ name: 'dst', type: 'string', required: true }] },
    ],
    triggers: [{ trigger: 'vlan_provision', label: 'VLAN' }, { trigger: 'policy_create', label: 'Policy' }],
    variables: { policy_create: ['{{action}}', '{{srcVlan.name}}'] },
  },
  '/workflows': [{ id: 7, trigger: 'vlan_provision', enabled: 1 }, { id: 8, trigger: 'policy_create', enabled: 0 }],
  '/workflows/7': { id: 7, trigger: 'vlan_provision', name: 'Networks', enabled: 1, is_default: true, settings: {}, steps: [] },
  '/workflows/8': { id: 8, trigger: 'policy_create', name: 'Rules', enabled: 0, is_default: true, settings: {}, steps: [
    step('forward', 'create_policy', 'Forward policy', { name: 'a', srcintf: ['x'], action: '{{action}}' }),
    step('route', 'create_route', 'Route back', { dst: '10.0.0.0' }, { condition: '{{bidirectional}}', continue_on_error: 1 }),
  ] },
  '/workflows/runs': [{ id: 3, status: 'failed', subject_label: 'lab to dmz', created_at: '2026-12-31T10:00:00Z' }],
  '/workflows/runs/3': { id: 3, status: 'failed', subject_label: 'lab to dmz', created_at: '2026-12-31T10:00:00Z', log: [{ label: 'Forward policy', status: 'error', error: 'The firewall refused it.', calls: [{ method: 'POST', path: 'cmdb/firewall/policy', body: { a: 1 } }] }], artifacts: [] },
  'POST /workflows/8/dry-run': { preview: [{ position: 0, label: 'Forward policy', calls: [{ method: 'POST', path: 'cmdb/firewall/policy' }] }, { position: 1, label: 'Route back', skipped: 'condition not met ({{bidirectional}})', calls: [] }] },
};

test('a workflow step is changed with a placeholder, and nothing is lost by leaving', async ({ page }) => {
  const sent = await open(page, '/admin/workflows/policy_create', workflowMocks);
  await expect(page.getByRole('link', { name: 'New network rule, off' })).toHaveAttribute('aria-current', 'page', { timeout: 15_000 });
  await expect(page.getByText('While it is off, nobody can create a network rule on this firewall.')).toBeVisible();
  await expect(page.getByText('Create static route, only with {{bidirectional}}')).toBeVisible();

  await page.getByRole('button', { name: 'Edit step 1, Forward policy' }).click();
  // A placeholder in place of a choice is shown as what it is.
  await expect(page.getByLabel('action', { exact: true })).toHaveValue('{{action}}');
  await page.getByLabel('name (required)').focus();
  await page.getByRole('button', { name: '{{srcVlan.name}}' }).click();
  await expect(page.getByLabel('name (required)')).toHaveValue('a{{srcVlan.name}}');
  await page.getByLabel('srcintf (required)').fill('');
  await page.getByLabel('srcintf (required)').pressSequentially('lan1, lan2');
  await expect(page.getByText('The preview uses the saved steps.')).toBeVisible();

  // Another tab, and another page, ask first.
  await page.getByRole('link', { name: 'New network', exact: true }).click();
  await dialog(page, 'Leave without saving?').getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/policy_create$/);

  await page.getByRole('button', { name: 'Move down' }).first().click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('region', { name: 'Unsaved changes' })).toHaveCount(0);
  await expect(page.getByLabel('name (required)')).toBeVisible(); // still open
  await expect(page.getByText('changed steps')).toBeVisible();
  const [saved, steps] = sent;
  expect(saved).toEqual({ call: 'PUT /workflows/8', body: { name: 'Rules', enabled: 0, settings: {} } });
  expect(steps.call).toBe('PUT /workflows/8/steps');
  expect(steps.body.steps.map((s) => s.step_key)).toEqual(['route', 'forward']);
  expect(steps.body.steps[1]).toEqual(step('forward', 'create_policy', 'Forward policy', { name: 'a{{srcVlan.name}}', srcintf: ['lan1', 'lan2'], action: '{{action}}' }));

  await page.getByRole('link', { name: 'New network', exact: true }).click();
  await expect(page.getByLabel('First number of the addresses')).toBeVisible();
});

test('a workflow is previewed, its runs are explained, and a phone has room for it', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const sent = await open(page, '/admin/workflows/policy_create', workflowMocks);
  await page.getByLabel('Interface it comes from').fill('vlan10', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Preview calls' }).click();
  await expect(page.getByText('Would run')).toBeVisible();
  await expect(page.getByText('Left out')).toBeVisible();
  expect(sent).toEqual([{ call: 'POST /workflows/8/dry-run', body: { inputs: { srcInterface: 'vlan10' } } }]);
  await page.getByRole('button', { name: 'Show what the run for lab to dmz did' }).click();
  await expect(dialog(page, 'Run for lab to dmz')).toContainText('The firewall refused it.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit step 2, Route back' }).click();
  await page.getByRole('button', { name: 'Remove step' }).click();
  await expect(page.getByRole('button', { name: /step 2/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeInViewport();
  await fitsPhone(page);
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('button', { name: 'Edit step 2, Route back' })).toBeVisible();
});

test('Caddy servers say what is wrong, sites change owners, and a new server shows what it has', async ({ page }) => {
  const sent = await open(page, '/admin/websites', {
    '/websites/servers': [{ id: 2, name: 'caddy-01', apiUrl: 'http://192.0.2.5:2019', authType: 'none', mode: 'api', siteCount: 1 }],
    '/websites/servers/2/status': { online: true, missingRoutes: ['wiki.example.com'] },
    '/websites/admin/users': [{ id: 5, username: 'maja' }],
    '/websites/admin/sites': [{ id: 7, domain: 'wiki.example.com', url: 'https://wiki.example.com', status: 'conflict', statusDetail: 'Another route answers first.', upstreamHost: '192.0.2.21', upstreamPort: 80, steps: [] }],
    'POST /websites/servers': { id: 3 },
    '/websites/servers/3/discover': { managedCount: 0, sites: [{ domain: 'old.example.com', importable: true, kind: 'reverse_proxy', upstreamHost: '192.0.2.8', upstreamPort: 80 }, { domain: 'odd.example.com', importable: false, kind: 'file_server', blockedReason: 'Cannot be shown.' }] },
    'POST /websites/servers/3/import': { imported: ['old.example.com'] },
  });
  await expect(page.getByText('1 site missing on the server: wiki.example.com')).toBeVisible({ timeout: 15_000 });
  const row = page.getByRole('row', { name: /wiki\.example\.com/ });
  await expect(row).toContainText('Conflict');
  await expect(row).toContainText('Another route answers first.');
  await page.getByLabel('Owner of wiki.example.com').selectOption('maja');
  await expect.poll(() => sent).toEqual([{ call: 'POST /websites/admin/sites/7/assign', body: { userId: '5' } }]);

  await page.getByRole('button', { name: 'Add Caddy server' }).click();
  const form = dialog(page, 'Add Caddy server');
  await expect(form).toContainText('Never open port 2019 to others.');
  await form.getByLabel('Name', { exact: true }).fill('caddy-02');
  await form.getByLabel('Address of its admin API').fill('http://192.0.2.6:2019');
  await form.getByLabel(/^SSH address/).fill('192.0.2.6');
  await form.getByLabel('Private key').fill('key');
  await form.getByRole('button', { name: 'Add server' }).click();
  const found = dialog(page, 'Import sites from caddy-02');
  await expect(found.getByLabel(/odd\.example\.com/)).toBeDisabled();
  await found.getByRole('button', { name: 'Import 1 site' }).click();
  await expect(found).toHaveCount(0);
  expect(sent[1]).toMatchObject({ call: 'POST /websites/servers', body: { name: 'caddy-02', apiUrl: 'http://192.0.2.6:2019', authType: 'none', verifyTls: true, sshHost: '192.0.2.6', sshSecret: 'key', snippetPath: '/etc/caddy/homelabrrr.caddy' } });
  expect(sent[2]).toEqual({ call: 'POST /websites/servers/3/import', body: { domains: ['old.example.com'] } });
  await fitsPhone(page);
});
