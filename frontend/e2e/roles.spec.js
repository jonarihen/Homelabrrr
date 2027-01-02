import { test, expect } from '@playwright/test';

const admin = {
  id: 1, username: 'root', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {},
};

const baseRoles = [
  { id: 1, name: 'Administrator', description: 'all', builtIn: true, permissions: ['can_manage_users', 'can_operate_all_vms'], userCount: 1, max_cores: null, max_memory_gb: null, max_storage_gb: null },
  { id: 2, name: 'Operator', description: 'ops', builtIn: false, permissions: ['can_manage_vlans'], userCount: 2, max_cores: 8, max_memory_gb: null, max_storage_gb: null },
];

async function mockRoles(page, roles = baseRoles) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
  await page.route('**/api/admin/roles', (route) => route.fulfill({ json: { roles, permissionKeys: [] } }));
}

test('editing a role shows a review diff and impact before applying', async ({ page }) => {
  await mockRoles(page);
  let putBody = null;
  await page.route('**/api/admin/roles/2/users', (route) => route.fulfill({ json: [{ id: 3, username: 'alice' }, { id: 4, username: 'bob' }] }));
  await page.route('**/api/admin/roles/2', (route) => {
    putBody = route.request().postDataJSON();
    return route.fulfill({ json: { ...baseRoles[1] } });
  });
  await page.goto('/admin/roles');
  await page.getByRole('row', { name: /Operator/ }).getByRole('button', { name: 'Manage' }).click();
  await page.getByText('Operate all VMs').click();
  await page.getByRole('button', { name: 'Review 1 change' }).click();

  await expect(page.getByText('2 members have this role')).toBeVisible();
  await expect(page.getByText(/^alice, bob\./)).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveText(['AddsOperate all VMsHigh risk']);
  expect(putBody).toBeNull();

  await page.getByRole('button', { name: 'Save 1 change' }).click();
  await expect.poll(() => putBody?.permissions?.sort()).toEqual(['can_manage_vlans', 'can_operate_all_vms']);
  expect(putBody.expectedHolders).toBe(2);
});

test('keyboard Review and Back refocus a reused role dialog without losing its original trigger', async ({ page }) => {
  await mockRoles(page);
  await page.route('**/api/admin/roles/2/users', (route) => route.fulfill({ json: [{ id: 3, username: 'alice' }, { id: 4, username: 'bob' }] }));
  await page.goto('/admin/roles');
  const trigger = page.getByRole('row', { name: /Operator/ }).getByRole('button', { name: 'Manage', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Role Operator', exact: true });
  const titleId = await editor.getAttribute('aria-labelledby');
  const description = editor.getByRole('textbox').nth(1);
  await description.focus();
  await description.fill('Updated description');
  await expect(description).toBeFocused();
  await editor.getByRole('button', { name: 'Review 1 change', exact: true }).focus();
  await page.keyboard.press('Enter');
  const review = page.getByRole('dialog', { name: 'Review changes to Operator', exact: true });
  await expect(review).toBeVisible();
  expect(await review.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  expect(await review.evaluate(() => document.activeElement.textContent)).toBe('Back');
  await expect(review.getByRole('button', { name: 'Back', exact: true })).toBeFocused();
  expect(await review.getAttribute('aria-labelledby')).toBe(titleId);
  await page.keyboard.press('Enter');
  await expect(editor).toBeVisible();
  expect(await editor.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  expect(await editor.evaluate(() => document.activeElement.value)).toBe('Operator');
  await expect(editor.getByRole('textbox').first()).toBeFocused();
  expect(await editor.getAttribute('aria-labelledby')).toBe(titleId);
  await page.keyboard.press('Escape');
  const discard = page.getByRole('dialog', { name: 'Discard the changes to Operator?' });
  await expect(discard.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await discard.getByRole('button', { name: 'Discard' }).click();
  await expect(editor).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('clone posts to the clone endpoint with the chosen name', async ({ page }) => {
  await mockRoles(page);
  let cloneBody = null;
  await page.route('**/api/admin/roles/2/clone', (route) => {
    cloneBody = route.request().postDataJSON();
    return route.fulfill({ json: { ...baseRoles[1], id: 3, name: 'Operator Lite' } });
  });
  await page.goto('/admin/roles');
  await page.getByRole('row', { name: /Operator/ }).getByRole('button', { name: 'Clone' }).click();
  await page.getByPlaceholder('Operator (copy)').fill('Operator Lite');
  await page.getByRole('button', { name: 'Clone role' }).click();
  await expect.poll(() => cloneBody).toEqual({ name: 'Operator Lite' });
});

test('deleting a held role can reassign holders', async ({ page }) => {
  await mockRoles(page);
  await page.route('**/api/admin/roles/2/users', (route) => route.fulfill({ json: [{ id: 3, username: 'alice' }, { id: 4, username: 'bob' }] }));
  let deleteUrl = null;
  await page.route('**/api/admin/roles/2?**', (route) => {
    deleteUrl = route.request().url();
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/admin/roles');
  await page.getByRole('row', { name: /Operator/ }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('2 members have this role')).toBeVisible();
  await page.getByRole('combobox').selectOption({ label: 'Administrator' });
  await page.getByRole('button', { name: 'Delete role' }).click();
  await expect.poll(() => deleteUrl).toContain('reassignTo=1');
  expect(deleteUrl).toContain('expectedHolders=2');
});

test('shared modal semantics, keyboard focus, dismissal and scroll restoration', async ({ page }) => {
  await mockRoles(page);
  await page.goto('/admin/roles');
  await page.evaluate(() => {
    document.body.style.setProperty('overflow-y', 'scroll', 'important');
    document.documentElement.style.setProperty('overflow-x', 'clip');
  });
  const trigger = page.getByRole('row', { name: /Operator/ }).getByRole('button', { name: 'Clone' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Clone Operator', exact: true });
  const input = dialog.getByPlaceholder('Operator (copy)');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const last = dialog.getByRole('button', { name: 'Clone role', exact: true });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(await dialog.evaluate((element) => document.getElementById(element.getAttribute('aria-labelledby'))?.textContent)).toBe('Clone Operator');
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => [document.body.style.overflowY, document.documentElement.style.overflowY])).toEqual(['hidden', 'hidden']);
  await expect(page.getByRole('main')).toHaveCSS('overflow-y', 'hidden');
  await last.focus();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  await trigger.evaluate((element) => element.focus());
  await expect(last).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => [
    document.body.style.overflowY, document.body.style.getPropertyPriority('overflow-y'),
    document.documentElement.style.overflowX, document.documentElement.style.overflowY,
  ])).toEqual(['scroll', 'important', 'clip', '']);
  await expect(page.getByRole('main')).toHaveCSS('overflow-y', 'auto');

  await trigger.click();
  await close.click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.locator('..').click({ position: { x: 5, y: 5 } });
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('the filter narrows roles by permission label', async ({ page }) => {
  await mockRoles(page);
  await page.goto('/admin/roles');
  await page.getByLabel('Filter roles').fill('manage vlans');
  await expect(page.getByRole('row', { name: /Operator/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Administrator/ })).toHaveCount(0);
});

test('a role shows what it allows, where to read its history, and how it differs from another', async ({ page }) => {
  await mockRoles(page);
  await page.goto('/admin/roles');
  await page.getByRole('button', { name: '1 permission', exact: true }).click();
  await expect(page.getByRole('cell', { name: /^Manage networks/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'History', exact: true })).toHaveAttribute('href', '/admin/audit-log?targetRef=role%3A2&label=Operator');
  await expect(page.getByRole('link', { name: 'Older history' })).toHaveAttribute('href', '/admin/audit-log?target=Operator&legacy=true&label=Operator');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  expect((await download).suggestedFilename()).toBe('role-Operator.json');

  await page.getByRole('button', { name: 'Compare' }).click();
  const compare = page.getByRole('dialog', { name: 'Compare roles' });
  await expect(compare.getByText('4 differences, first in the list.')).toBeVisible();
  const first = compare.getByRole('row').nth(1);
  await expect(first).toContainText('Operate all VMs');
  await expect(first.getByText(/^(Yes|No)$/)).toHaveText(['Yes', 'No']);
});

test('a role is given to members from its own dialog, which says who loses another one', async ({ page }) => {
  await mockRoles(page);
  await page.route('**/api/admin/roles/2/users', (route) => route.fulfill({ json: [{ id: 3, username: 'alice' }] }));
  await page.route('**/api/admin/users', (route) => route.fulfill({ json: [{ id: 3, username: 'alice', role_id: 2 }, { id: 4, username: 'bob', role_id: 1, role_name: 'Administrator' }, { id: 5, username: 'carl' }] }));
  let body = null;
  await page.route('**/api/admin/roles/2/assign', (route) => { body = route.request().postDataJSON(); return route.fulfill({ json: { ok: true } }); });
  await page.goto('/admin/roles');
  await page.getByRole('button', { name: '2 members with the role Operator' }).click();
  const dialog = page.getByRole('dialog', { name: 'Members with the role Operator' });
  await expect(dialog.getByRole('link', { name: 'Manage alice' })).toHaveAttribute('href', '/admin/users?user=3');
  await dialog.getByRole('checkbox', { name: /^bob/ }).check();
  await dialog.getByRole('checkbox', { name: /^carl/ }).check();
  await dialog.getByRole('button', { name: 'Give it to 2 members' }).click();
  const question = page.getByRole('dialog', { name: 'Give Operator to 2 members?' });
  await expect(question).toContainText('bob loses the role they have now.');
  await question.getByRole('button', { name: 'Give role' }).click();
  await expect.poll(() => body).toEqual({ userIds: [4, 5] });
});

test('an imported role opens in the form, without what this portal does not know', async ({ page }) => {
  await mockRoles(page);
  await page.route('**/api/admin/roles', (route) => route.fulfill({ json: { roles: baseRoles, permissionKeys: ['can_manage_vlans'] } }));
  await page.goto('/admin/roles');
  await page.getByRole('button', { name: 'Import' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a role' });
  await dialog.getByLabel('Or paste its content').fill('{}');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByRole('alert')).toContainText('not a role from Homelabrrr');
  await dialog.getByLabel('Or paste its content').fill(JSON.stringify({ kind: 'homelabrrr-role', version: 1, name: 'Net helper', permissions: ['can_manage_vlans', 'can_fly'], maxCores: 4 }));
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('dialog', { name: 'Import without 1 permission?' }).getByRole('button', { name: 'Import the rest' }).click();
  const form = page.getByRole('dialog', { name: 'New role' });
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Net helper');
  await expect(form.getByRole('checkbox', { name: /^Manage networks/ })).toBeChecked();
  await expect(form.getByLabel('Cores')).toHaveValue('4');
});

test('in-app navigation away from a dirty role editor asks first', async ({ page }) => {
  await mockRoles(page);
  await page.route(/\/api\/admin\/audit-log(\?.*)?$/, (route) => route.fulfill({ json: { rows: [], total: 0, page: 1, limit: 50 } }));
  await page.route('**/api/admin/audit-log/actions', (route) => route.fulfill({ json: [] }));
  await page.goto('/admin/audit-log');
  await page.locator('a[href="/admin/roles"]').first().click(); // client-side, so Back is a router POP
  await page.getByRole('row', { name: /Operator/ }).getByRole('button', { name: 'Manage' }).click();
  await page.getByText('Manage hosts').click();

  await page.evaluate(() => window.history.back());
  const discard = page.getByRole('dialog', { name: 'Discard the changes to Operator?' });
  await expect(discard.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await discard.getByRole('button', { name: 'Cancel' }).click();
  await expect(discard).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/roles$/);
  await expect(page.getByRole('button', { name: 'Review 1 change' })).toBeVisible();
});
