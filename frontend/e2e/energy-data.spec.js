import { test, expect } from '@playwright/test';

// Energy data for administrators (meter, contracts, months, bills) with a mocked API only.
const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const contract = { id: 3, label: 'Andel spot', kind: 'spot', area: 'DK2', valid_from: '2026-01-01T00:00:00Z', valid_to: null, active: true, end_reason: null };
const tariff = { id: 8, component: 'network', dkk_per_kwh: '0.382100', valid_from: '2026-01-01T00:00:00Z', valid_to: '2036-01-01T00:00:00Z', vat_included: true };
const calculation = { closed: true, serverKwh: '301.4', estimatedExtraKwh: '0', labKwh: '301.4', labCoveredSeconds: 2592000, expectedSeconds: 2592000, variableCostOre: '61810', calculatedLabCostOre: '61810', variableCostComplete: true,
  household: { status: 'household_unavailable', labShare: null }, allocatedFixedFeeOre: '0', fixedFeeStatus: 'known', forecast: null, actualBills: [], contractRefs: ['3'] };
const meter = { configured: true, enabled: false, selectedMeter: null, scope: 'household', retry: {}, backfill: {}, gaps: [], skippedRanges: [], attention: null };

// The browser stands in New York, to show that every time is Danish all the same.
test.use({ timezoneId: 'America/New_York' });

async function mock(page, { contracts = [contract], preview = calculation, status = meter, refuse = {} } = {}) {
  const posts = [];
  const pricing = '**/api/admin/electricity-pricing';
  await page.route('**/api/**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    const path = new URL(route.request().url()).pathname.replace('/api/admin', '');
    posts.push({ path, body: route.request().postDataJSON() });
    return refuse[path] ? route.fulfill({ status: 400, json: { error: refuse[path] } }) : route.fulfill({ json: {} });
  });
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
  const get = (url, body) => page.route(url, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback()));
  await get(`${pricing}/contracts`, contracts);
  await get(`${pricing}/contracts/3/tariffs`, [tariff]);
  await get(`${pricing}/current?**`, { status: 'incomplete', reason: 'TARIFF_TAX_MISSING', basis: 'variable_retail_including_vat' });
  await get(`${pricing}/months/**`, preview);
  await get('**/api/admin/energy-data/status', status);
  await get('**/api/admin/energy-data/meters', { meters: [{ id: '571313100000005678', hasRelation: true, type: 'E17' }, { id: '571313100000009999', hasRelation: false }] });
  return posts;
}

test('the prices say what is in force and why there is no price', async ({ page }) => {
  await mock(page);
  await page.goto('/admin/energy-data/prices');
  await expect(page.getByText('Price now, Andel spot').locator('..')).toContainText('No electricity tax covers this hour.');
  await expect(page.getByRole('row', { name: /Andel spot/ }).getByText('In force')).toBeVisible();
  await expect(page.getByRole('row', { name: /Grid tariff/ })).toContainText('0,3821 kr./kWh');
});

test('a contract replaces the current one at a Danish time, and a refusal stays in the dialog', async ({ page }) => {
  const posts = await mock(page, { refuse: { '/electricity-pricing/contracts/3/supersede': 'INVALID_RATE' } });
  await page.goto('/admin/energy-data/prices');
  await page.getByRole('button', { name: 'Replace Andel spot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Replace Andel spot' });
  await dialog.getByLabel('Name').fill('Norlys fixed');
  await dialog.getByLabel('Agreement').selectOption('fixed_plus_tariffs');
  await dialog.getByLabel('Valid from').fill('2026-12-01T00:00');
  await dialog.getByLabel('Energy price without VAT').fill('0,61');
  await dialog.getByLabel('VAT as a fraction').fill('0,25');
  await dialog.getByLabel('Electricity tax').uncheck();
  await dialog.getByLabel('Where this comes from').fill('Contract');
  await dialog.getByLabel('Why it is replaced').fill('Cheaper');
  await dialog.getByRole('button', { name: 'Save contract' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Write rates as a number');
  expect(posts).toHaveLength(1);
  const { successor, ...rest } = posts[0].body;
  expect(rest).toEqual({ effectiveAt: '2026-11-30T23:00:00.000Z', reason: 'Cheaper' });
  expect(successor).toEqual({ label: 'Norlys fixed', kind: 'fixed_plus_tariffs', area: 'DK2', validFrom: '2026-11-30T23:00:00.000Z', validTo: null, fixedDkkPerKwh: '0,61', spotMarginDkkPerKwh: '', vatRate: '0,25',
    fixedMonthlyOre: null, fixedFeeAllocation: 'none', fixedFeeManualShare: '', provenance: 'Contract', requiredComponents: ['network', 'system'], active: false });
});

test('the rate of a tariff changes within its period, and keeps its VAT unless told otherwise', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/energy-data/prices');
  await page.getByRole('button', { name: /Change the rate of Grid tariff/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Change the rate: Grid tariff' });
  await expect(dialog.getByLabel('The new rate includes VAT')).toBeChecked();
  await dialog.getByLabel('New rate, kr./kWh').fill('0.4');
  await dialog.getByLabel('From').fill('2027-01-01T00:00');
  await dialog.getByLabel('Why').fill('New year');
  await dialog.getByRole('button', { name: 'Save new rate' }).click();
  await expect(page.getByText('The new rate is saved.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(posts).toEqual([{ path: '/electricity-pricing/contracts/3/tariffs/8/revise', body: { effectiveFrom: '2026-12-31T23:00:00.000Z', dkkPerKwh: '0.4', vatIncluded: true, reason: 'New year' } }]);
});

test('withdrawing a contract asks first and says what it does', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/energy-data/prices');
  await page.getByRole('button', { name: 'Withdraw Andel spot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Withdraw Andel spot?' });
  await expect(dialog).toContainText('fall back to the weekly schedule');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(posts).toEqual([]);
  await page.getByRole('button', { name: 'Withdraw Andel spot' }).click();
  await dialog.getByRole('button', { name: 'Withdraw contract' }).click();
  await expect.poll(() => posts).toEqual([{ path: '/electricity-pricing/contracts/3/deactivate', body: null }]);
});

test('a month is calculated first, and finalizing a partial one has to be agreed to', async ({ page }) => {
  const posts = await mock(page, { preview: { ...calculation, labCoveredSeconds: 2000000 } });
  await page.goto('/admin/energy-data/months?month=2026-09');
  await expect(page.getByRole('heading', { name: 'Finalize' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByText('Lab cost', { exact: true }).locator('..')).toContainText('618,10');
  await expect(page.getByText('Time measured').locator('..')).toContainText('77,2%');
  const finalize = page.getByRole('button', { name: 'Finalize September 2026' });
  await page.getByLabel('Why').fill('Month is over');
  await expect(finalize).toBeDisabled();
  await page.getByLabel(/Finalize it although something is missing/).check();
  await finalize.click();
  await expect(page.getByText('September 2026 is finalized. Members see its cost now.')).toBeVisible();
  expect(posts).toEqual([{ path: '/electricity-pricing/months/2026-09/finalize', body: { contractRef: '3', reason: 'Month is over', acknowledgePartial: true } }]);
});

test('a bill is added for a contract, with the amount shown in kroner', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/energy-data/bills');
  await page.getByRole('button', { name: 'Add bill' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a bill' });
  await dialog.getByLabel('From').fill('2026-09-01T00:00');
  await dialog.getByLabel('Until').fill('2026-10-01T00:00');
  await dialog.getByLabel('Amount, in øre').fill('150000');
  await expect(dialog.getByText(/That is 1\.500,00/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Save bill' }).click();
  await expect(page.getByText('Bill saved.')).toBeVisible();
  expect(posts).toEqual([{ path: '/electricity-pricing/bills', body: { contractId: 3, periodStart: '2026-08-31T22:00:00.000Z', periodEnd: '2026-09-30T22:00:00.000Z', amountOre: 150000, billedKwh: null, kind: 'settlement', reference: '', note: '' } }]);
});

test('an extra load is saved only after agreeing that it is not measured elsewhere', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/energy-data/extra-loads');
  await page.getByRole('button', { name: 'Add load' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an extra load' });
  await dialog.getByLabel('Name').fill('Rack switch');
  await dialog.getByLabel('Key').fill('switch-rack-1');
  await dialog.getByLabel('Watts, all the time').fill('35');
  await dialog.getByLabel('How you know').fill('Plug');
  await dialog.getByLabel('From').fill('2026-09-01T00:00');
  await dialog.getByLabel('Until').fill('2027-09-01T00:00');
  await expect(dialog.getByRole('button', { name: 'Save load' })).toBeDisabled();
  await dialog.getByLabel(/These watts are not part of what the servers measure/).check();
  await dialog.getByRole('button', { name: 'Save load' }).click();
  await expect.poll(() => posts).toEqual([{ path: '/electricity-pricing/extra-loads', body: { sourceKey: 'switch-rack-1', label: 'Rack switch', estimatedWatts: '35', validFrom: '2026-08-31T22:00:00.000Z', validTo: '2027-08-31T22:00:00.000Z', provenance: 'Plug', sourceScope: 'incremental_excluding_servers', excludesServerEnergy: true } }]);
});

test('the meter is chosen from the linked ones, and the history is deleted only after a question', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/energy-data');
  await expect(page.getByLabel('Meter').getByRole('option')).toHaveCount(2); // "Choose a meter" and the linked one
  await page.getByLabel('Meter').selectOption('571313100000005678');
  await page.getByRole('button', { name: 'Use this meter' }).click();
  await expect(page.getByText('Saved. The import is on.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete history' }).click();
  await page.getByRole('dialog', { name: 'Delete the meter history?' }).getByRole('button', { name: 'Delete history' }).click();
  await expect.poll(() => posts).toEqual([{ path: '/energy-data/meter', body: { meterId: '571313100000005678', scope: 'household' } }, { path: '/energy-data/disconnect', body: { purgeHistory: true } }]);
});

test('no part of the page scrolls sideways on a phone', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ['', '/prices', '/months', '/bills', '/extra-loads']) {
    await page.goto(`/admin/energy-data${path}`);
    await expect(page.getByRole('heading', { name: 'Energy data', level: 1 })).toBeVisible();
    await expect(page.getByRole('main').getByText(/^Loading/)).toHaveCount(0);
    expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.querySelector('main').scrollWidth) - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});
