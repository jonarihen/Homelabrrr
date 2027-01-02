import { test, expect } from '@playwright/test';

const admin = {
  id: 1, username: 'root', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {},
};

const target = {
  id: 5, username: 'alice', is_admin: false, role_id: null, role_name: null, vm_count: 0,
  see_all_vms: false, can_operate_all_vms: false, created_at: '2026-01-01T00:00:00Z',
};

const state = {
  id: 5, username: 'alice', is_admin: false, version: 'v1', role_id: null,
  permissions: { see_all_vms: false, can_operate_all_vms: false, can_provision: false, can_create_vms: false, can_manage_hosts: false },
  require_2fa: false,
  quotas: { max_cores: null, max_memory_gb: null, max_storage_gb: null },
  vms: [],
  vlan_ids: [],
  roleDefinitions: [],
};

async function mockUsersPage(page, { onPatch, onLegacyWrite } = {}) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
  await page.route('**/api/admin/users', (route) => route.fulfill({ json: [target] }));
  await page.route('**/api/admin/vms', (route) => route.fulfill({ json: [{ vmid: 101, node: 'pve', nodeRef: '1~pve', name: 'web', status: 'running' }] }));
  await page.route('**/api/admin/vlans', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/admin/roles', (route) => route.fulfill({ json: { roles: [], permissionKeys: [] } }));
  await page.route('**/api/admin/invites', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/admin/user-usage', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/admin/users/5/state', (route) => route.fulfill({ json: state }));
  await page.route('**/api/admin/users/5', (route) => {
    if (route.request().method() === 'PATCH') return onPatch ? onPatch(route) : route.fulfill({ json: state });
    return route.fallback();
  });
  await page.route(/\/api\/admin\/(users\/5\/(permission|see-all-vms|can-provision|require-2fa|role)|assignments)/, (route) => {
    onLegacyWrite?.(route.request().url());
    return route.fulfill({ json: { ok: true } });
  });
}

test('toggles are staged and only sent after review and username confirmation', async ({ page }) => {
  let patchBody = null;
  const legacy = [];
  await mockUsersPage(page, {
    onPatch: (route) => {
      patchBody = route.request().postDataJSON();
      return route.fulfill({ json: { ...state, version: 'v2', permissions: { ...state.permissions, can_operate_all_vms: true } } });
    },
    onLegacyWrite: (url) => legacy.push(url),
  });
  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'Manage' }).click();

  await page.getByText('Operate all VMs').click();
  await page.getByText('Manage hosts').click();
  await expect(page.getByText('2 changes not saved')).toBeVisible();

  await page.getByRole('tab', { name: /^VMs/ }).click();
  await page.getByRole('checkbox', { name: /^web/ }).check();
  await expect(page.getByText('Added', { exact: true })).toBeVisible();
  await expect(page.getByText('3 changes not saved')).toBeVisible();

  expect(patchBody).toBeNull();
  expect(legacy).toEqual([]);

  await page.getByRole('button', { name: 'Review 3 changes' }).click();
  const review = page.getByRole('dialog', { name: 'Review changes to alice' });
  await expect(review.getByRole('listitem')).toHaveText(['AddsManage hosts', 'AddsOperate all VMsHigh risk', 'AddsVM web (101 on pve)']);
  const save = review.getByRole('button', { name: 'Save 3 changes' });
  await expect(save).toBeDisabled();
  await review.getByLabel('Type alice to confirm').fill('alice');
  await save.click();

  await expect.poll(() => patchBody).toEqual({
    version: 'v1',
    permissions: { can_operate_all_vms: true, can_manage_hosts: true },
    vms: { add: [{ node: '1~pve', vmid: 101 }], remove: [] },
  });
  expect(legacy).toEqual([]);
  await expect(page.getByText('Saved 3 changes to alice.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Manage alice' }).getByRole('button', { name: 'Done' })).toBeVisible();
});

test('unticking and ticking again is no change, and a role says what it allows', async ({ page }) => {
  await mockUsersPage(page);
  const viewer = { id: 9, name: 'Viewer', version: 'r1', permissions: ['see_all_vms'], max_cores: 8, max_memory_gb: null, max_storage_gb: null };
  await page.route('**/api/admin/users/5/state', (route) => route.fulfill({ json: { ...state, permissions: { ...state.permissions, can_manage_hosts: true }, vms: [{ id: 3, node: '1~pve', vmid: 101 }], roleDefinitions: [viewer] } }));
  await page.goto('/admin/users?user=5');
  const dialog = page.getByRole('dialog', { name: 'Manage alice' });
  await dialog.getByRole('tab', { name: /^VMs/ }).click();
  const vm = dialog.getByRole('checkbox', { name: /^web/ });
  await vm.uncheck();
  await expect(dialog.getByText('Taken away')).toBeVisible();
  await expect(dialog.getByText('1 change not saved')).toBeVisible();
  await vm.check();
  await expect(dialog.getByText(/not saved/)).toHaveCount(0);

  await dialog.getByRole('tab', { name: 'Access' }).click();
  await dialog.getByRole('combobox', { name: 'Role' }).selectOption({ label: 'Viewer (1 permission)' });
  await expect(dialog.getByRole('group', { name: /^What Viewer allows/ }).getByRole('listitem')).toHaveText(['See all VMs']);
  await expect(dialog.getByText('They also have 1 permission of their own.')).toBeVisible();
  await dialog.getByRole('tab', { name: 'Limits' }).click();
  await expect(dialog.getByLabel('Cores')).toHaveAttribute('placeholder', '8, from the role');
  await dialog.getByLabel('Cores').fill('1.5');
  await expect(dialog.getByRole('button', { name: /^Review/ })).toBeDisabled();
});

test('the account acts at once and says how it ended', async ({ page }) => {
  await mockUsersPage(page);
  const sent = [];
  await page.route('**/api/admin/users/5/tokens', (route) => route.fulfill({ json: [{ id: 2, name: 'backup-script', createdAt: '2026-05-01T10:00:00Z', expiresAt: null, lastUsedAt: null, expired: false }] }));
  await page.route(/\/api\/admin\/(users\/5\/(username|password)|tokens\/2)$/, (route) => {
    sent.push([route.request().method(), route.request().url().split('/api')[1], route.request().postDataJSON()]);
    return sent.length === 1 ? route.fulfill({ status: 400, json: { error: 'Username already taken' } }) : route.fulfill({ json: { ok: true } });
  });
  await page.goto('/admin/users?user=5');
  const dialog = page.getByRole('dialog', { name: 'Manage alice' });
  await dialog.getByRole('tab', { name: 'Account' }).click();
  await dialog.getByLabel('User name').fill('bob');
  await dialog.getByRole('button', { name: 'Change name' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Username already taken');
  await dialog.getByLabel('New password').fill('correct-horse-battery');
  await dialog.getByRole('tab', { name: /^VMs/ }).click(); // a look at another tab loses nothing
  await dialog.getByRole('tab', { name: 'Account' }).click();
  await dialog.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByText('alice has a new password.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Revoke backup-script' }).click();
  await page.getByRole('dialog', { name: 'Revoke backup-script?' }).getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByText('Revoked backup-script.')).toBeVisible();
  expect(sent).toEqual([['PUT', '/admin/users/5/username', { username: 'bob' }], ['PUT', '/admin/users/5/password', { password: 'correct-horse-battery' }], ['DELETE', '/admin/tokens/2', null]]);
});

test('an open invite link is revoked after a question, and an old one says who used it', async ({ page }) => {
  await mockUsersPage(page);
  const preset = { isAdmin: false, role: { id: 3, name: 'Viewer' }, grantedPermissions: [], quotas: { maxCores: 4 }, vlans: [{ id: 1, name: 'lab', tag: 1020 }], vms: [], notGiven: [] };
  await page.route('**/api/admin/invites', (route) => route.fulfill({ json: [
    { id: 8, status: 'open', createdBy: 'root', expiresAt: null, usedBy: '', requires2fa: true, preset: { ...preset, username: 'carl' } },
    { id: 7, status: 'used', createdBy: 'root', expiresAt: null, usedAt: '2026-05-01T10:00:00Z', usedBy: 'bob', requires2fa: false, preset: { isAdmin: false, role: null, grantedPermissions: [], quotas: {}, vlans: [], vms: [], username: '', notGiven: [] } },
  ] }));
  let revoked = '';
  await page.route('**/api/admin/invites/*', (route) => { revoked = `${route.request().method()} ${route.request().url().split('/').at(-1)}`; return route.fulfill({ json: { ok: true } }); });
  await page.goto('/admin/users');
  const links = page.getByRole('table', { name: 'Invite links' });
  const row = links.getByRole('row', { name: /^carl/ });
  await expect(row).toContainText('Role Viewer; network lab; at most 4 cores; two-factor sign-in required');
  await expect(links.getByRole('row', { name: /^bob/ })).toContainText('Basic account');
  await expect(links.getByRole('button', { name: 'Revoke' })).toHaveCount(1);
  await row.getByRole('button', { name: 'Revoke' }).click();
  await page.getByRole('dialog', { name: 'Revoke the link for carl?' }).getByRole('button', { name: 'Revoke' }).click();
  await expect.poll(() => revoked).toBe('DELETE 8');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the list and the dialog fit, and the buttons of a draft stay in view', async ({ page }) => {
    await mockUsersPage(page);
    await page.goto('/admin/users');
    await page.getByRole('button', { name: 'Manage' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Manage alice' });
    await dialog.getByRole('checkbox', { name: /^See all VMs/ }).tap();
    await expect(dialog.getByRole('button', { name: 'Review 1 change' })).toBeInViewport({ ratio: 1 });
    for (const tab of ['Access', 'Limits', 'VMs', 'Networks', 'Account']) {
      await dialog.getByRole('tab', { name: new RegExp(`^${tab}`) }).tap();
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth && document.querySelector('main').scrollWidth <= 390), tab).toBe(true);
    }
  });
});

test('discard drops staged edits without any request', async ({ page }) => {
  let patched = false;
  await mockUsersPage(page, { onPatch: (route) => { patched = true; return route.fulfill({ json: state }); } });
  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.getByText('Manage hosts').click();
  await expect(page.getByText('1 change not saved')).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByText(/not saved/)).toHaveCount(0);
  expect(patched).toBe(false);
});

test('a 409 conflict reloads the latest state and reports it', async ({ page }) => {
  await mockUsersPage(page, {
    onPatch: (route) => route.fulfill({ status: 409, json: { error: 'This user was changed by someone else.' } }),
  });
  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.getByText('Manage hosts').click();
  await page.getByRole('button', { name: 'Review 1 change' }).click();
  await page.getByRole('button', { name: 'Save 1 change' }).click();
  await expect(page.getByText(/changed by someone else.*Your changes were discarded/)).toBeVisible();
  await expect(page.getByText(/not saved/)).toHaveCount(0);
});

test('nested review keeps focus and scroll locked until the final modal closes', async ({ page }) => {
  await mockUsersPage(page);
  await page.goto('/admin/users');
  const trigger = page.getByRole('button', { name: 'Manage', exact: true });
  await trigger.click();
  const parent = page.getByRole('dialog', { name: 'Manage alice', exact: true });
  await expect(parent).toBeVisible();
  await parent.getByRole('checkbox', { name: /^Operate all VMs/ }).check();
  const reviewTrigger = parent.getByRole('button', { name: 'Review 1 change', exact: true });
  await reviewTrigger.click();
  const review = page.getByRole('dialog', { name: 'Review changes to alice', exact: true });
  const confirmation = review.getByLabel('Type alice to confirm');
  await expect(confirmation).toBeFocused();
  await expect(page.getByRole('main')).toHaveCSS('overflow-y', 'hidden');
  expect(await parent.getAttribute('aria-labelledby')).not.toBe(await review.getAttribute('aria-labelledby'));
  await confirmation.fill('alice');
  await expect(confirmation).toBeFocused();
  const last = review.getByRole('button', { name: 'Save 1 change', exact: true });
  const close = review.getByRole('button', { name: 'Close', exact: true });
  await last.focus();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  await parent.getByRole('tab', { name: 'Access', exact: true }).evaluate((element) => element.focus());
  await expect(last).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  await expect(parent).toBeVisible();
  await expect(reviewTrigger).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflowY)).toBe('hidden');
  await expect(page.getByRole('main')).toHaveCSS('overflow-y', 'hidden');
  await parent.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(parent).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => [document.body.style.overflowY, document.documentElement.style.overflowY])).toEqual(['', '']);
  await expect(page.getByRole('main')).toHaveCSS('overflow-y', 'auto');
});

test('browser Back asks before discarding staged user changes', async ({ page }) => {
  await mockUsersPage(page);
  await page.route(/\/api\/admin\/audit-log(\?.*)?$/, (route) => route.fulfill({ json: { rows: [], total: 0, page: 1, limit: 50 } }));
  await page.route('**/api/admin/audit-log/actions', (route) => route.fulfill({ json: [] }));
  await page.goto('/admin/audit-log');
  await page.locator('a[href="/admin/users"]').first().click(); // client-side, so Back is a router POP
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.getByText('Manage hosts').click();

  await page.evaluate(() => window.history.back());
  const discard = page.getByRole('dialog', { name: 'Discard the changes to alice?' });
  await expect(discard.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await discard.getByRole('button', { name: 'Cancel' }).click();
  await expect(discard).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/users$/);
  await expect(page.getByText('1 change not saved')).toBeVisible();
});
