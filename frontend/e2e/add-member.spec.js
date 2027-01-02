import { test, expect } from '@playwright/test';

const admin = { id: 1, username: 'root', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const vm = (vmid, name, extra = {}) => ({ vmid, name, node: 'pve', nodeRef: '1~pve', status: 'running', assignment: null, ...extra });
const vms = [vm(101, 'db-01', { assignment: { username: 'maja' } }), vm(102, 'api-01'), vm(103, 'web-01'), vm(900, 'debian-13', { template: 1, status: 'stopped' })];
const networks = [{ id: 7, name: 'shared', tag: 1001, subnet: { network: '10.10.1.0/24' }, firewallSync: [] }, { id: 8, name: 'shop', tag: 1002, subnet: null, firewallSync: [] }];
const roles = [{ id: 3, name: 'Member', permissions: ['can_provision'], max_cores: 8, max_memory_gb: 16, max_storage_gb: null }];
const preset = { isAdmin: false, role: { id: 3, name: 'Member' }, grantedPermissions: [], quotas: { maxCores: null, maxMemoryGb: null, maxStorageGb: null }, vlans: [{ id: 8, name: 'shop', tag: 1002 }, { id: 9, name: 'tobias-lab', tag: 1003 }], vms: [{ node: '2~pve', vmid: 103, name: 'web-01' }] };

async function open(page, { me = admin, answer, sync = [{ firewall: 'fw-01', status: 'ok' }], networksAnswer } = {}) {
  const seen = { posts: [], syncs: 0 };
  await page.route('**/api/**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: me }));
  await page.route('**/api/admin/vms', (route) => route.fulfill({ json: vms }));
  await page.route('**/api/admin/roles', (route) => route.fulfill({ json: { roles } }));
  await page.route('**/api/admin/vlans', networksAnswer || ((route) => route.fulfill({ json: networks })));
  await page.route('**/api/admin/vlans/usage', (route) => route.fulfill({ json: { 8: { vms: [{ node: '1~pve', vmid: 103, name: 'web-01' }], members: [] } } }));
  await page.route('**/api/admin/vlans/next-tag', (route) => route.fulfill({ json: { tag: 1003 } }));
  await page.route('**/api/admin/firewalls', (route) => route.fulfill({ json: [{ id: 1, name: 'fw-01' }] }));
  await page.route('**/api/admin/vlans/9/sync', (route) => { seen.syncs += 1; return route.fulfill({ json: typeof sync === 'function' ? sync(seen.syncs) : sync }); });
  await page.route(/\/api\/admin\/(users|invites)$/, (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: [] });
    const body = route.request().postDataJSON();
    const link = route.request().url().endsWith('/invites');
    seen.posts.push({ to: link ? 'invites' : 'users', body });
    const reply = answer?.(seen.posts.length);
    if (reply) return route.fulfill(reply);
    return route.fulfill({ json: { id: 5, preset, requires2fa: body.require2fa, newNetwork: body.newNetwork ? { id: 9, name: 'tobias-lab', tag: 1003 } : null, ...(link ? { token: 'one-time', expiresAt: '2027-01-09T10:00:00Z' } : { username: body.username }) } });
  });
  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'Add member' }).click();
  return { seen, form: page.getByRole('dialog', { name: 'Add a member' }) };
}

test('a member with a role, a new network and a VM is one form, ending with a text to send', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { seen, form } = await open(page);
  await form.getByRole('textbox', { name: /^User name/ }).fill('tobias');
  await form.getByRole('combobox', { name: 'Role' }).selectOption({ label: 'Member' });
  await expect(form.getByText('1 permission. Limits: 8 cores, 16 GB memory.')).toBeVisible();

  // Free VMs first, then the taken one with its owner. No templates.
  const rows = form.getByRole('group', { name: /^VMs/ }).getByRole('checkbox');
  await expect(rows).toHaveCount(3);
  await expect(rows.last()).toBeDisabled();
  await expect(form.getByText('VM 101 on pve, belongs to maja')).toBeVisible();
  await form.getByRole('checkbox', { name: /web-01/ }).check();
  await expect(form.getByText('web-01 is on the network shop.')).toBeVisible();
  await form.getByRole('button', { name: 'Give the network too' }).click();
  await expect(form.getByRole('checkbox', { name: /^shop/ })).toBeChecked();

  await form.getByRole('button', { name: 'New network for them' }).click();
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('tobias-lab');
  await expect(form.getByRole('spinbutton', { name: 'Tag' })).toHaveValue('1003');
  await form.getByRole('checkbox', { name: /Two-factor/ }).check();
  await form.getByRole('button', { name: 'Create link' }).click();

  const done = page.getByRole('dialog', { name: 'The link is ready' });
  await expect(done.getByText('It is set up on fw-01.')).toBeVisible();
  expect(seen.posts).toEqual([{ to: 'invites', body: {
    username: 'tobias', expiresInDays: '7', roleId: 3, maxCores: '', maxMemoryGb: '', maxStorageGb: '', vlanIds: [8], vms: [{ node: '1~pve', vmid: 103 }], newNetwork: { name: 'tobias-lab', tag: 1003 }, require2fa: true,
  } }]);
  expect(seen.syncs).toBe(1);
  const text = done.getByLabel('Text to send');
  await expect(text).toHaveValue(/Hi tobias,[^]*\/invite\/one-time[^]*Networks: shop, tobias-lab[^]*VM: web-01[^]*two-factor/);
  // Nothing leads to the link again, so closing asks first.
  await done.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('dialog', { name: 'Close without copying?' }).getByRole('button', { name: 'Cancel' }).click();
  await done.getByRole('button', { name: 'Copy text' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await text.inputValue());

  // The next thing many need: a port to the VM, with the VM filled in.
  await page.route('**/api/admin/firewalls/1/vm-targets', (route) => route.fulfill({ json: { targets: ['1~pve', '2~pve'].map((nodeRef, i) => ({ node: 'pve', nodeRef, vmid: 103, name: 'web-01', ip: `192.0.2.${3 + i}`, eligible: true, dstInterface: 'vlan1002' })) } }));
  await page.route('**/api/admin/firewalls', (route) => route.fulfill({ json: [{ id: 1, name: 'fw-01', external_ip: '203.0.113.1' }] }));
  await done.getByRole('button', { name: 'Forward a port to web-01' }).click();
  await expect(page.getByRole('heading', { name: 'New Port Forward' })).toBeVisible();
  // Another host has a VM with the same number and name.
  await expect(page.getByRole('combobox').first()).toHaveValue('2~pve/103');
});

test('the link shows what it gives and suggests the name', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: {} }));
  await page.route('**/api/auth/invite/one-time', (route) => route.fulfill({ json: { requires2fa: false, preset: { ...preset, username: 'tobias' } } }));
  await page.goto('/invite/one-time');
  await expect(page.getByLabel('Username')).toHaveValue('tobias');
  await expect(page.getByText('web-01', { exact: true })).toBeVisible();
});

test('with a password one is made up, and a refusal keeps the form', async ({ page }) => {
  const { seen, form } = await open(page, { answer: (n) => (n === 1 ? { status: 409, json: { error: 'api-01 belongs to maja now. Nothing was created. Reload the page and choose again' } } : null) });
  await form.getByRole('radio', { name: /Set a password/ }).click();
  await form.getByRole('textbox', { name: /^User name/ }).fill('tobias');
  const password = await form.getByLabel('Password', { exact: true }).inputValue();
  expect(password).toMatch(/^(\w{5}-){3}\w{5}$/);
  await form.getByRole('button', { name: 'New one' }).click();
  await expect(form.getByLabel('Password', { exact: true })).not.toHaveValue(password);
  await form.getByRole('button', { name: 'Add member' }).click();
  await expect(form.getByRole('alert')).toContainText('api-01 belongs to maja now. Nothing was created.');
  await expect(form.getByRole('textbox', { name: /^User name/ })).toHaveValue('tobias');
  await form.getByRole('button', { name: 'Add member' }).click();
  const done = page.getByRole('dialog', { name: 'tobias can sign in now' });
  await expect(done).toBeVisible();
  const sent = seen.posts[1];
  expect(sent.to).toBe('users');
  await expect(done.getByLabel('Text to send')).toHaveValue(new RegExp(`User name: tobias\nPassword: ${sent.body.password}`));
});

test('a firewall that fails does not undo the member, and can be tried again', async ({ page }) => {
  const { seen, form } = await open(page, { sync: (n) => [{ firewall: 'fw-01', ...(n === 1 ? { status: 'error', error: 'The firewall did not answer' } : { status: 'ok' }) }] });
  await form.getByRole('button', { name: 'New network for them' }).click();
  await form.getByLabel('Name', { exact: true }).fill('tobias-lab');
  await expect(form.getByRole('checkbox', { name: /Set it up on fw-01/ })).toBeChecked();
  await form.getByRole('button', { name: 'Create link' }).click();
  const done = page.getByRole('dialog', { name: 'The link is ready' });
  await expect(done.getByText('It could not be set up on fw-01: The firewall did not answer')).toBeVisible();
  await expect(done.getByLabel('Text to send')).toHaveValue(/one-time/);
  await done.getByRole('button', { name: 'Try again' }).click();
  await expect(done.getByText('It is set up on fw-01.')).toBeVisible();
  expect([seen.posts.length, seen.syncs]).toEqual([1, 2]);
});

test('closing asks only when something was typed', async ({ page }) => {
  const { form } = await open(page);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Add member' }).click();
  await form.getByRole('textbox', { name: /^User name/ }).fill('tobias');
  await page.keyboard.press('Escape');
  const question = page.getByRole('dialog', { name: 'Discard this member?' });
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(form.getByRole('textbox', { name: /^User name/ })).toHaveValue('tobias');
  await page.keyboard.press('Escape');
  await question.getByRole('button', { name: 'Discard' }).click();
  await expect(form).toHaveCount(0);
});

test('a user manager is offered what they may give, also without access to the networks', async ({ page }) => {
  const me = { ...admin, id: 2, isAdmin: false, permissions: { canManageUsers: true } };
  const { form, seen } = await open(page, { me, networksAnswer: (route) => route.fulfill({ status: 403, json: { error: 'Forbidden' } }) });
  await expect(form.getByText('A link from you gives a basic account.')).toBeVisible();
  await expect(form.getByRole('combobox', { name: 'Role' })).toHaveCount(0);
  await expect(form.getByRole('checkbox', { name: /Administrator/ })).toHaveCount(0);
  await form.getByRole('radio', { name: /Set a password/ }).click();
  await expect(form.getByRole('button', { name: 'New network for them' })).toHaveCount(0);
  await form.getByRole('textbox', { name: /^User name/ }).fill('tobias');
  await form.getByRole('checkbox', { name: /api-01/ }).check();
  await form.getByRole('button', { name: 'Add member' }).click();
  await expect.poll(() => Object.keys(seen.posts[0]?.body || {}).sort()).toEqual(['password', 'require2fa', 'username', 'vlanIds', 'vms']);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the form fits, and the search leads to it', async ({ page }) => {
    const { form } = await open(page);
    await form.getByRole('radio', { name: /Set a password/ }).tap();
    expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth && document.documentElement.scrollWidth <= 390)).toBe(true);
    await form.getByRole('button', { name: 'Close' }).tap();
    await page.getByRole('dialog', { name: 'Discard this member?' }).getByRole('button', { name: 'Discard' }).tap();
    await page.getByRole('banner').getByRole('button', { name: 'Search the portal' }).tap();
    await page.getByRole('combobox', { name: 'Search the portal' }).fill('add member');
    await page.getByRole('option', { name: /Add a member/ }).tap();
    await expect(form).toBeVisible();
  });
});
