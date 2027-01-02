import { test, expect } from '@playwright/test';

// /admin/audit-log with a mocked API only: no backend is contacted.
const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const rows = [
  { id: 3, username: 'maja', action: 'vm_hardware_change', target: '1~pve1/104', detail: 'cores=2, memory=4096', ip: '203.0.113.7', created_at: '2026-12-31T23:30:05.123Z' },
  { id: 2, username: 'owner', action: 'admin_update_role', target: 'Member', detail: 'cores: 4 → 2', ip: '203.0.113.9', created_at: '2026-12-31T20:00:00.000Z' },
];

test.use({ timezoneId: 'Europe/Copenhagen', locale: 'en-GB' });

async function open(page) {
  const asked = [];
  await page.route('**/api/**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
  await page.route('**/api/admin/audit-log/actions', (route) => route.fulfill({ json: ['admin_update_role', 'api_mutation', 'vm_hardware_change'] }));
  await page.route(/\/api\/admin\/audit-log(\.csv)?(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    const params = Object.fromEntries(url.searchParams);
    if (url.pathname.endsWith('.csv')) {
      asked.push({ csv: true, ...params });
      return route.fulfill({ contentType: 'text/csv', body: 'time,user\r\n' });
    }
    asked.push(params);
    return route.fulfill({ json: { rows, total: rows.length, page: 1, limit: 50 } });
  });
  await page.goto('/admin/audit-log');
  await expect(page.getByText('cores=2, memory=4096')).toBeVisible({ timeout: 15_000 });
  return { last: () => asked.at(-1) };
}

test('technical entries stay hidden until asked for, and the filters reach the export', async ({ page }) => {
  const api = await open(page);
  expect(api.last()).toEqual({ page: '1', limit: '50', technical: 'false' });

  // Enter in a field searches by what is in both of them.
  await page.getByLabel('Who').fill(' Maja ');
  await page.getByLabel('VM or target').fill('104');
  await page.getByLabel('VM or target').press('Enter');
  await expect.poll(api.last).toEqual({ page: '1', limit: '50', technical: 'false', user: 'Maja', about: '104' });

  await page.getByLabel(/Show technical entries/).check();
  await expect.poll(api.last).toEqual({ page: '1', limit: '50', user: 'Maja', about: '104' });

  // A day is the reader's own day, here an hour ahead of UTC.
  await page.getByLabel('From').fill('2026-12-31');
  await page.getByLabel(/^To/).fill('2026-12-31');
  const filters = { user: 'Maja', about: '104', from: '2026-12-30T23:00:00.000Z', to: '2026-12-31T23:00:00.000Z' };
  await expect.poll(api.last).toEqual({ page: '1', limit: '50', ...filters });
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect.poll(api.last).toEqual({ csv: true, ...filters });

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(api.last).toEqual({ page: '1', limit: '50' });
  await expect(page.getByLabel('Who')).toHaveValue('');
});

test('times are local and the page has a margin', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('cell', { name: /^1 Jan 2027, 00:30:\d\d$/ })).toBeVisible();
  const [main, title] = await Promise.all([page.locator('main').boundingBox(), page.getByRole('heading', { name: 'Audit log' }).boundingBox()]);
  expect(title.x - main.x).toBeGreaterThanOrEqual(24);
});

test('a role history link still asks for exactly that role', async ({ page }) => {
  const api = await open(page);
  await page.goto('/admin/audit-log?targetRef=role%3A12&label=Member');
  await expect.poll(api.last).toEqual({ page: '1', limit: '50', technical: 'false', targetRef: 'role:12' });
  await expect(page.getByText('Only entries about Member')).toBeVisible();
  await page.getByRole('button', { name: 'Show everything' }).click();
  await expect.poll(api.last).toEqual({ page: '1', limit: '50', technical: 'false' });
});

test('on a phone every entry fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const api = await open(page);
  await expect(page.getByText('cores=2, memory=4096')).toBeInViewport();
  await expect(page.getByText(/^maja, 1 Jan 2027, 00:30/)).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.locator('table').evaluate((table) => table.parentElement.scrollWidth <= table.parentElement.clientWidth)).toBe(true);

  // The filters wait behind a button, which says how many of them are on.
  await expect(page.getByLabel('Who')).toBeHidden();
  await page.getByRole('button', { name: 'Filter' }).click();
  await page.getByLabel('What').selectOption({ label: 'VM hardware changed' });
  await expect.poll(api.last).toMatchObject({ action: 'vm_hardware_change' });
  await expect(page.getByRole('button', { name: 'Filter, 1 on' })).toBeVisible();
});

test('the next page replaces the entries and starts at its top', async ({ page }) => {
  await open(page);
  await page.route(/\/api\/admin\/audit-log\?/, (route) => {
    const at = Number(new URL(route.request().url()).searchParams.get('page'));
    return route.fulfill({ json: { total: 120, page: at, limit: 50, rows: Array.from({ length: 50 }, (_, n) => ({ id: at * 100 + n, username: 'maja', action: 'login', target: 'maja', detail: `page ${at} entry ${n}`, ip: '203.0.113.7', outcome: 'success', created_at: rows[0].created_at })) } });
  });
  await page.getByRole('switch', { name: /Show technical entries/ }).check();
  await expect(page.getByText('120 entries, page 1 of 3')).toBeVisible();
  const next = page.getByRole('button', { name: 'Next' });
  await next.click();
  await expect(page.getByText('page 2 entry 0', { exact: true })).toBeInViewport();
  await expect(page.getByText('120 entries, page 2 of 3')).toBeAttached();
  await expect(next).toBeFocused();
});
