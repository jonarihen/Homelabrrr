import { test, expect } from '@playwright/test';

// The energy page against a mocked API only: no backend, iLO, meter or
// PayPal is contacted.
const member = { id: 7, username: 'friend', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {} };
const admin = { ...member, id: 1, username: 'owner', isAdmin: true };
const privateSentinels = ['payer-private@example.test', 'meter-secret-123', 'ilo-secret.internal', 'Contributor Alice'];

function summary(overrides = {}) {
  return {
    month: '2026-10', closed: false, snapshot: { consistent: true, attempts: 1 },
    telemetry: { status: 'measured', watts: 250, observedAt: '2026-10-08T12:00:00Z', kwh: 12.5, energyStatus: 'measured', coveragePercent: 100, monitoredHosts: 1, configuredHosts: 1 },
    price: { status: 'valid', orePerKwh: 245, basis: 'variable_retail_including_vat', validUntil: '2026-10-08T13:00:00Z' },
    cost: { status: 'calculated', actualOre: '25678', forecastOre: null, source: 'live_calculation', observedThrough: '2026-10-08T12:00:00Z',
      estimate: { status: 'estimated', totalOre: '40000', lowOre: '36000', highOre: '44000', measuredOre: '25678', unmeasuredOre: '1322', remainingOre: '13000', fixedFeeOre: '0', basisDays: 7.5, estimatedPriceShare: 0.9 },
      components: [{ key: 'server_variable', label: 'Measured server energy (purchase and variable charges)', ore: '25678', status: 'calculated' },
        { key: 'extra_variable', label: 'Estimated extra loads', ore: '0', status: 'estimated' },
        { key: 'fixed_fees', label: 'Allocated fixed fees', ore: '0', status: 'pending_month_end' }] },
    funding: { status: 'partial', grossOre: 15000, feeDebitsOre: 500, feeCreditsOre: 0, refundDebitsOre: 0, knownNetOre: 14500,
      openingCreditOre: null, eligibleNetOre: null, appliedOre: null, ownerFundedOre: null, ownerAdjustmentOre: null, carryForwardOre: null,
      unresolvedOre: 0, held: { pendingCount: 1, pendingOre: 2500, disputeCount: 0, disputedOre: 0 }, reconciledAt: '2026-10-08T12:00:00Z',
      progress: { status: 'estimate', basis: 'current_estimate', costOre: 25678, appliedOre: 14500, ownerRemainderOre: 11178, percent: 56.5 },
      payerEmail: privateSentinels[0], contributorName: privateSentinels[3] },
    household: { shared: false },
    meterId: privateSentinels[1], ...overrides,
  };
}
const emptyHistory = { from: '2026-10-07T12:00:00Z', through: '2026-10-08T12:00:00Z', points: [], energy: { points: [], binSeconds: 3600 }, modeChanges: [] };

const emptyPrices = { from: '2026-10-08T00:00:00Z', through: '2026-10-10T00:00:00Z', now: '2026-10-08T12:00:00Z', timeZone: 'Europe/Copenhagen', status: 'unavailable', basis: null, area: null, source: null, knownThrough: null, points: [] };

async function mockEnergy(page, { values = summary(), hosts = { status: 'available', hosts: [] }, history = emptyHistory,
  preview = { hosts: [] }, months = { months: [] }, prices = emptyPrices, user = member, overview = null } = {}) {
  const writes = [];
  page.on('request', (request) => { if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: user }));
  await page.route('**/api/payments/status', (route) => route.fulfill({ json: { checkoutEnabled: true, bankTransfer: { enabled: true }, showSupport: true } }));
  await page.route('**/api/energy/summary?**', (route) => route.fulfill({ json: values }));
  await page.route('**/api/energy/hosts', (route) => route.fulfill({ json: hosts }));
  await page.route('**/api/energy/history**', (route) => route.fulfill({ json: history }));
  await page.route('**/api/energy/preview', (route) => route.fulfill({ json: preview }));
  await page.route('**/api/energy/prices', (route) => route.fulfill({ json: prices }));
  await page.route('**/api/energy/months**', (route) => route.fulfill({ json: months }));
  if (overview) await page.route('**/api/energy/admin/overview', (route) => route.fulfill({ json: overview }));
  return writes;
}

// A figure in a tile, by its label.
const tile = (page, label) => page.getByText(label, { exact: true }).locator('..');
// A line of a bill, by its title.
const line = (page, title) => page.getByText(title, { exact: true }).locator('../..');

test('direct anonymous access redirects before any private energy request', async ({ page }) => {
  let privateRequests = 0;
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: { error: 'Unauthorized' } }));
  await page.route('**/api/energy/**', (route) => { privateRequests += 1; return route.fulfill({ status: 401, json: { error: 'Unauthorized' } }); });
  await page.goto('/energy');
  await expect(page).toHaveURL(/\/login$/);
  expect(privateRequests).toBe(0);
});

test('authenticated member sees aggregate funding and calculated cost without contributor or infrastructure identifiers', async ({ page }) => {
  const writes = await mockEnergy(page, { hosts: { status: 'available', hosts: [{ alias: 'Server 01', stale: false, monitoring: 'enabled', observedMode: 'dynamic', watts: 250,
    ageSeconds: 30, reason: 'schedule', baseMode: 'dynamic', desiredMode: 'dynamic', managementHost: privateSentinels[2] }] } });
  await page.goto('/energy');
  await expect(page.getByRole('heading', { name: 'Energy and budget', level: 1 })).toBeVisible();
  await expect(tile(page, 'Power now')).toContainText('250 W');
  await expect(tile(page, 'Cost this month')).toContainText('256,78');
  await expect(tile(page, 'Cost this month')).toContainText('About 400,00 kr. for the whole month');
  await expect(tile(page, 'Covered by members')).toContainText('56,5 %');
  await expect(page.getByRole('link', { name: 'Administration' })).toHaveCount(0);
  for (const sentinel of privateSentinels) await expect(page.getByText(sentinel)).toHaveCount(0);
  await page.getByRole('link', { name: 'Cost and support' }).click();
  await expect(line(page, 'Received before fees')).toContainText('150,00');
  await expect(line(page, 'Lab cost').locator('..')).toContainText('256,78');
  await expect(page.getByRole('main').getByRole('link', { name: 'Support the lab' })).toHaveAttribute('href', '/support');
  await expect(page.getByText('The owner does not share what the whole household uses.')).toBeVisible();
  for (const sentinel of privateSentinels) await expect(page.getByText(sentinel)).toHaveCount(0);
  await page.getByRole('link', { name: 'Servers' }).click();
  await expect(page.getByRole('heading', { name: 'Server 01' })).toBeVisible();
  for (const sentinel of privateSentinels) await expect(page.getByText(sentinel)).toHaveCount(0);
  expect(writes, 'a page read never sends a write').toEqual([]);
});

test('funding progress renders from the server value with its basis, even when cost is a decimal string', async ({ page }) => {
  await mockEnergy(page);
  await page.goto('/energy/cost');
  const bar = page.getByRole('meter', { name: 'Cost covered by members' });
  await expect(bar).toHaveAttribute('aria-valuenow', '57');
  await expect(bar).toHaveAttribute('aria-valuetext', '56,5 %');
  await expect(page.getByText(/Of the cost so far\. This is an estimate, because the month is not over\. Left for the owner so far: 111,78/)).toBeVisible();
  await expect(line(page, 'Pending or disputed, not counted')).toContainText('1 open');
  await mockEnergy(page, { values: summary({ funding: { ...summary().funding, progress: { status: 'no_cost', basis: 'finalized_lab_cost', percent: null } } }) });
  await page.reload();
  await expect(page.getByText(/How much is covered is shown once/)).toBeVisible();
  await expect(page.getByRole('meter')).toHaveCount(0);
});

test('missing price and stale hardware display unknowns, coverage gaps and no invented zero', async ({ page }) => {
  const unknown = summary({
    telemetry: { status: 'unavailable', watts: null, observedAt: null, kwh: null, energyStatus: 'unavailable', coveragePercent: null },
    price: { status: 'incomplete', orePerKwh: null, basis: 'spot_only_excluding_retail_additions', validUntil: null },
    cost: { status: 'unavailable', actualOre: null, forecastOre: null, components: [] },
  });
  await mockEnergy(page, { values: unknown, hosts: { status: 'available', hosts: [{ alias: 'Server 01', stale: true, monitoring: 'degraded', observedMode: 'low', watts: 250, ageSeconds: 7200 }] } });
  await page.goto('/energy');
  for (const label of ['Power now', 'Energy this month', 'Cost this month']) await expect(tile(page, label)).toContainText('Unknown');
  await expect(tile(page, 'Cost this month')).toContainText('Not calculated.');
  await expect(tile(page, 'Covered by members')).toContainText('56,5 %');
  await expect(page.getByText(/Spot price only \(tariffs, taxes and VAT excluded\)/)).toBeVisible();
  await expect(page.getByText('No power has been measured yet.')).toBeVisible();
  await expect(page.getByText('No energy has been measured yet.')).toBeVisible();
  await page.goto('/energy/servers');
  await expect(page.getByText('Stale', { exact: true })).toBeVisible();
});

test('mode reasons are explained in words and unpublished price periods are unknown', async ({ page }) => {
  await mockEnergy(page, {
    hosts: { status: 'available', hosts: [{ alias: 'Server 02', stale: false, monitoring: 'enabled', observedMode: 'dynamic', watts: 180, ageSeconds: 20,
      reason: 'price_high', baseMode: 'high', desiredMode: 'dynamic', priceValidUntil: '2026-10-08T12:15:00Z', priceRulesEnabled: true }] },
    preview: { hosts: [{ alias: 'Server 02', status: 'available', nextKnownChangeAt: '2026-10-08T12:15:00Z', nextKnownMode: 'high', priceKnownUntil: '2026-10-08T22:00:00Z', priceRulesEnabled: true,
      segments: [
        { startAt: '2026-10-08T12:00:00Z', endAt: '2026-10-08T12:15:00Z', baseMode: 'high', selectedMode: 'dynamic', reason: 'price_high', unknown: false, orePerKwh: 412 },
        { startAt: '2026-10-08T12:15:00Z', endAt: '2026-10-08T22:00:00Z', baseMode: 'high', selectedMode: 'high', reason: 'schedule', unknown: false, orePerKwh: 210 },
        { startAt: '2026-10-08T22:00:00Z', endAt: '2026-10-09T12:00:00Z', baseMode: 'low', selectedMode: null, reason: 'schedule', unknown: true, orePerKwh: null }] }] },
  });
  await page.goto('/energy/servers');
  await expect(page.getByText('Dynamic: the price is above the upper limit until 14:15')).toBeVisible();
  await expect(page.getByText(/Prices are published until .*what follows is unknown/)).toBeVisible();
  await page.getByText('The next 24 hours on Server 02').click();
  await expect(page.getByText('Unknown, the price is not published')).toBeVisible();
  await expect(page.getByRole('button', { name: /Set mode|High|Low/ })).toHaveCount(0);
});

test('a shared household total is labeled as whole-household and kept apart from lab cost', async ({ page }) => {
  await mockEnergy(page, { values: summary({ household: { shared: true, basis: 'invoiced', status: 'available', totalOre: 150000, billKind: 'settlement', billStatus: 'partially_paid' } }) });
  await page.goto('/energy/cost');
  await expect(line(page, 'Bill for the household')).toContainText('1.500,00');
  await expect(page.getByText(/Settlement bill, partially paid\. This is the whole household, servers included\. It is not part of the lab cost/)).toBeVisible();
});

test('history range selection asks only for the bounded seven-day series', async ({ page }) => {
  const ranges = [];
  await mockEnergy(page);
  await page.unroute('**/api/energy/history**');
  await page.route('**/api/energy/history**', (route) => {
    ranges.push(new URL(route.request().url()).searchParams.get('range'));
    return route.fulfill({ json: { ...emptyHistory, energy: { points: [], binSeconds: 7200 } } });
  });
  await page.goto('/energy');
  await page.getByRole('button', { name: '7 days' }).click();
  await expect.poll(() => ranges.includes('7d')).toBe(true);
  await expect(page.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
});

test('the price curve shows published hours ahead and does not invent a zero', async ({ page }) => {
  await mockEnergy(page, { prices: {
    from: '2026-10-08T10:00:00Z', through: '2026-10-09T22:00:00Z', now: '2026-10-08T12:00:00Z', timeZone: 'Europe/Copenhagen',
    status: 'partial', basis: 'variable_retail_including_vat', area: 'DK2', source: 'day_ahead', knownThrough: '2026-10-08T13:00:00Z',
    points: [
      { at: '2026-10-08T11:30:00Z', orePerKwh: 200, projected: false },
      { at: '2026-10-08T11:45:00Z', orePerKwh: 180, projected: false },
      { at: '2026-10-08T12:00:00Z', orePerKwh: 90, projected: true },
      { at: '2026-10-08T12:15:00Z', orePerKwh: 90, projected: true },
      { at: '2026-10-08T12:30:00Z', orePerKwh: 40, projected: true },
    ],
  } });
  await page.goto('/energy');
  await expect(page.getByRole('img', { name: /published electricity price/i })).toBeVisible();
  // The price now stands above the curve until somebody reads another hour with the keyboard.
  await expect(page.getByText('2,45 kr./kWh')).toBeVisible();
  await page.getByRole('group', { name: /Published electricity price/ }).focus();
  await page.keyboard.press('Home');
  await expect(page.getByText('2 kr./kWh', { exact: true })).toBeVisible();
  await expect(page.getByText('2,45 kr./kWh')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByText('2,45 kr./kWh')).toBeVisible();
  await page.getByText('Prices as a table').click();
  await expect(page.getByRole('cell', { name: 'Ahead' }).first()).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Ahead' })).toHaveCount(3);
  await expect(page.getByRole('cell', { name: '0,9' })).toHaveCount(2);
  await expect(page.getByRole('cell', { name: '0,4' })).toHaveCount(1);
});

test('a curve that is published until now leaves the later hours blank and says so', async ({ page }) => {
  await mockEnergy(page, { prices: { ...emptyPrices, status: 'partial', area: 'DK2', source: 'day_ahead', knownThrough: '2026-10-08T12:45:00Z',
    points: [{ at: '2026-10-08T12:30:00Z', endAt: '2026-10-08T12:45:00Z', orePerKwh: 40, projected: true }] } });
  await page.goto('/energy');
  await expect(page.getByText('Day-ahead prices for DK2. Later hours are left blank, not estimated. Published until 8 Oct 2026, 14:45.')).toBeVisible();
});

test('a month has an address, and the keyboard reaches it', async ({ page }) => {
  const asked = [];
  await mockEnergy(page, { months: { months: [{ month: '2026-09', open: false, kwh: 400, costStatus: 'finalized', costOre: 100000, grossOre: 10000, knownNetOre: 9600, appliedOre: 9600, ownerFundedOre: 90400, carryForwardOre: 0 }] } });
  await page.unroute('**/api/energy/summary?**');
  await page.route('**/api/energy/summary?**', (route) => { asked.push(new URL(route.request().url()).searchParams.get('month')); return route.fulfill({ json: summary() }); });
  await page.goto('/energy');
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Next month' })).toBeDisabled();
  await page.getByRole('button', { name: 'Previous month' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => new Set(asked).size).toBe(2);
  const [current, previous] = [...new Set(asked)];
  expect(previous < current).toBe(true);
  await expect(page).toHaveURL(new RegExp(`/energy\\?month=${previous}$`));
  // The other parts of the page keep the month; the list of months leads to one.
  await page.getByRole('link', { name: 'Months' }).click();
  await expect(page.getByRole('cell', { name: '904,00 kr.' })).toBeVisible();
  await page.getByRole('link', { name: 'September 2026' }).click();
  await expect(page.getByRole('heading', { name: 'Lab cost in September 2026' })).toBeVisible();
  await expect.poll(() => asked).toContain('2026-09');
});

test('nothing scrolls sideways on a phone', async ({ page }) => {
  const at = (hour) => `2026-10-08T${String(hour).padStart(2, '0')}:00:00Z`;
  await mockEnergy(page, { months: { months: [{ month: '2026-09', open: false, kwh: 400, costStatus: 'finalized', costOre: 100000, grossOre: 10000, knownNetOre: 9600, appliedOre: 9600, ownerFundedOre: 90400, carryForwardOre: 0 }] },
    history: { ...emptyHistory, points: [0, 1, 2, 3].map((hour) => ({ at: at(hour), watts: 200 + hour, measuredHosts: 1 })), energy: { binSeconds: 3600, points: [0, 1, 2, 3].map((hour) => ({ at: at(hour), kwh: 0.2, coveredSeconds: 3600, expectedSeconds: 3600 })) } } });
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ['', '/cost', '/months', '/servers']) {
    await page.goto(`/energy${path}`);
    await expect(page.getByRole('heading', { name: 'Energy and budget' })).toBeVisible();
    await expect(page.getByText('Loading energy data…')).toHaveCount(0);
    if (!path) await expect(page.getByRole('img', { name: /Server power over the last 24 hours/ })).toBeVisible();
    // The shell clips the document, so the scrolling <main> is checked too.
    expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.querySelector('main').scrollWidth) - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});

test('administrator panel shows setup links and health; sharing needs identity confirmation', async ({ page }) => {
  const overview = { householdShare: 'off',
    hardware: { status: 'configured', active: 2, decommissioned: 1, collecting: 2, degraded: 0, stale: 1, controlEnabled: 1, automationEnabled: 1, pausedOrHeld: 0 },
    meter: { status: 'enabled', scope: 'household', lastSuccessAt: '2026-10-08T10:00:00Z', earliestIntervalStart: '2026-01-01T00:00:00Z', latestIntervalEnd: '2026-10-07T00:00:00Z', gapCount: 2, skippedRangeCount: 0, chargesAvailable: true },
    bills: { due: 1, partiallyPaid: 0, paid: 4 },
    paypal: { health: { status: 'ok', lastSuccessAt: '2026-10-08T11:00:00Z', unresolvedTransactions: 1, reviewEvents: 0, pendingInboxEvents: 0, uncertainCaptures: 0, failingSubscriptions: 0, cancellationsAwaitingConfirmation: 0 },
      contributions: { grossOre: 10000, feeDebitsOre: -400, refundDebitsOre: 0, knownNetOre: 9600 }, subscriptions: { ACTIVE: 2 } } };
  const puts = [];
  let reauthenticated = false;
  await mockEnergy(page, { user: admin, overview });
  await page.route('**/api/auth/reauthenticate', (route) => { reauthenticated = true; return route.fulfill({ json: { ok: true } }); });
  await page.route('**/api/energy/admin/household-share', (route) => {
    puts.push(route.request().postDataJSON());
    return reauthenticated ? route.fulfill({ json: { householdShare: 'paid' } })
      : route.fulfill({ status: 403, json: { error: 'Please confirm', code: 'REAUTHENTICATION_REQUIRED' } });
  });
  await page.goto('/energy');
  await page.getByRole('link', { name: 'Administration' }).click();
  for (const [name, href] of [['Hosts', '/admin/hosts'], ['Energy data', '/admin/energy-data'], ['Payments', '/admin/paypal/paypal']]) await expect(page.getByRole('main').getByRole('link', { name })).toHaveAttribute('href', href);
  await expect(page.getByText('Payments without a known fee').locator('..')).toContainText('1');
  await expect(page.getByText('Bills due').locator('..')).toContainText('1');
  await expect(page.getByText('Look at this')).toHaveCount(3);
  await expect(page.getByLabel('Not shared')).toBeChecked();
  await page.getByLabel('What the household has paid each month').click();
  await expect(page.getByRole('dialog', { name: 'Confirm your identity' })).toBeVisible();
  await page.getByLabel('Current password').fill('fixture-password');
  await page.getByRole('button', { name: 'Confirm & continue' }).click();
  await expect.poll(() => puts.length).toBe(2);
  expect(puts).toEqual([{ mode: 'paid' }, { mode: 'paid' }]);
  await expect(page.getByText('Members now see the household total.')).toBeVisible();
});
