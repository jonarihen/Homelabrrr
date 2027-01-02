import { test, expect } from '@playwright/test';

// Support page with a mocked API only: no PayPal or backend is contacted.
const member = { id: 7, username: 'friend', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {} };
const status = { environment: 'live', configured: true, checkoutEnabled: true, monthlyAvailable: true, monthlyAmountOre: null, monthlyOptions: [2500, 7500] };
const history = { items: [], postings: [], subscriptions: [], manualReports: [] };

async function mockSupport(page, overrides = {}) {
  const posts = [];
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: member }));
  await page.route('**/api/payments/status', (route) => route.fulfill({ json: { ...status, ...overrides.status } }));
  await page.route('**/api/payments/mine', (route) => route.fulfill({ json: { ...history, ...overrides.history } }));
  await page.route('**/api/payments/**', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const path = new URL(route.request().url()).pathname;
    posts.push({ path, body: route.request().postDataJSON() });
    const reply = overrides.posts?.[path];
    return reply ? route.fulfill(reply) : route.fulfill({ status: 404, json: { error: 'UNEXPECTED' } });
  });
  return posts;
}

test('anonymous access redirects before any private payment request', async ({ page }) => {
  let privateRequests = 0;
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: { error: 'Unauthorized' } }));
  await page.route('**/api/payments/**', (route) => { privateRequests += 1; return route.fulfill({ status: 401, json: { error: 'Unauthorized' } }); });
  await page.goto('/support');
  await expect(page).toHaveURL(/\/login$/);
  expect(privateRequests).toBe(0);
});

test('a PayPal return redirect alone never shows success; only a verified capture does', async ({ page }) => {
  const posts = await mockSupport(page, { posts: {
    '/api/payments/one-off/intent-1/capture': { json: { status: 'pending_verification' } },
  } });
  await page.addInitScript(() => sessionStorage.setItem('paypalPendingIntent', 'intent-1'));
  await page.goto('/support?paypal=one-off');
  await expect(page.getByRole('status').filter({ hasText: 'not verified yet' })).toBeVisible();
  await expect(page.getByText(/is verified\. Thank you/)).toHaveCount(0);
  expect(posts.map((item) => item.path)).toEqual(['/api/payments/one-off/intent-1/capture']);
});

test('monthly checkout sends only the chosen offered amount, never a plan ID', async ({ page }) => {
  const posts = await mockSupport(page, { posts: {
    '/api/payments/monthly': { status: 400, json: { error: 'STOP_BEFORE_REDIRECT' } },
  } });
  await page.goto('/support');
  await expect(page.getByText('entirely voluntary')).toBeVisible();
  await page.getByRole('radio', { name: /75,00/ }).click();
  await page.getByRole('button', { name: 'Start at PayPal' }).click();
  // A code of the server is put into words.
  await expect(page.getByRole('alert')).toContainText('PayPal could not be opened (stop before redirect).');
  expect(posts).toEqual([{ path: '/api/payments/monthly', body: { environment: 'live', amount: '75.00' } }]);
});

test('a one-off amount can be typed the Danish way, and a wrong one says so before anything is sent', async ({ page }) => {
  const posts = await mockSupport(page, { posts: { '/api/payments/one-off': { status: 400, json: { error: 'AMOUNT_OUT_OF_RANGE' } } } });
  await page.goto('/support');
  const amount = page.getByLabel('Amount in kroner', { exact: true });
  await amount.fill('abc');
  await expect(page.getByRole('alert')).toContainText('Write it like 50 or 50,50.');
  await expect(page.getByRole('button', { name: 'Continue to PayPal' })).toBeDisabled();
  await amount.fill('1000,5');
  await page.getByRole('button', { name: 'Continue to PayPal' }).click();
  await expect(page.getByRole('alert')).toContainText('The amount is too small or too large.');
  expect(posts).toEqual([{ path: '/api/payments/one-off', body: { amount: '1000.50', environment: 'live' } }]);
});

test('a bank-transfer report is shown as awaiting confirmation, not as a contribution', async ({ page }) => {
  await mockSupport(page, { history: { manualReports: [{ id: 1, amountOre: 25000, reference: 'BANK-REF-1', receivedAt: '2026-10-08T00:00:00Z', status: 'reported' }] } });
  await page.goto('/support');
  await expect(page.getByRole('row', { name: /BANK-REF-1/ })).toContainText('Waits for the owner');
  await expect(page.getByText('No payments counted yet')).toBeVisible();
});

test('the Ko-fi link is shown only when Ko-fi is enabled', async ({ page }) => {
  const kofiLink = page.getByRole('link', { name: /Ko-fi page/ });
  const unavailable = page.getByText('There is no way to contribute right now.');

  // An older status answer without the Ko-fi block: PayPal only, as before.
  await mockSupport(page);
  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'One-off contribution' })).toBeVisible();
  await expect(kofiLink).toHaveCount(0);
  await expect(unavailable).toHaveCount(0);

  // Ko-fi disabled and PayPal not set up: bank transfer (always on in an older
  // answer) is still offered, so the page is not "unavailable".
  await mockSupport(page, { status: { configured: false, checkoutEnabled: false, monthlyAvailable: false, monthlyOptions: [], kofi: { enabled: false, pageUrl: null } } });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Bank transfer', exact: true })).toBeVisible();
  await expect(unavailable).toHaveCount(0);
  await expect(kofiLink).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'One-off contribution' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Ko-fi', exact: true })).toHaveCount(0);

  // Ko-fi disabled but an email saved earlier: it stays listed and removable; nothing new can be added.
  await mockSupport(page, { status: { configured: false, checkoutEnabled: false, monthlyAvailable: false, monthlyOptions: [], kofi: { enabled: false, pageUrl: null } },
    history: { kofiEmails: [{ id: 5, emailHint: 'a•••@example.dk', addedAt: '2026-11-03T10:00:00Z', removable: true, verified: false }] } });
  await page.reload();
  const saved = page.locator('section', { has: page.getByRole('heading', { name: 'Ko-fi', exact: true }) });
  await expect(saved.getByText('a•••@example.dk')).toBeVisible();
  await expect(saved.getByText('The owner confirms it with your first payment from it.')).toBeVisible();
  await expect(saved.getByRole('button', { name: 'Remove' })).toBeVisible();
  await expect(saved.getByLabel('Email you use on Ko-fi')).toHaveCount(0);
  await expect(kofiLink).toHaveCount(0);

  // Ko-fi enabled: an external link, the matching rules, and the member's own Ko-fi payments.
  await mockSupport(page, {
    status: { configured: false, checkoutEnabled: false, monthlyAvailable: false, monthlyOptions: [], kofi: { enabled: true, pageUrl: 'https://ko-fi.com/aarislab' } },
    history: { kofiReceipts: [
      { kind: 'donation', amountOre: 5000, receivedAt: '2026-11-03T10:00:00Z', status: 'awaiting_fee' },
      { kind: 'subscription', amountOre: 3725, receivedAt: '2026-10-03T10:00:00Z', status: 'counted' },
    ] },
  });
  await page.reload();
  await expect(kofiLink).toBeVisible();
  await expect(kofiLink).toHaveAttribute('href', 'https://ko-fi.com/aarislab');
  await expect(kofiLink).toHaveAttribute('target', '_blank');
  await expect(kofiLink).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(unavailable).toHaveCount(0);
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Ko-fi', exact: true }) });
  for (const copy of [/same email address on Ko-fi every time/, /owner matches your first payment by hand/, /once the owner knows the actual fee/,
    /Another currency counts with the kroner that really arrived/, /Do not also report it as a bank transfer/]) await expect(card.getByText(copy)).toBeVisible();
  await expect(page.getByText(/entirely voluntary/)).toBeVisible();
  await expect(page.getByRole('row', { name: /Ko-fi donation/ })).toContainText('50,00');
  await expect(page.getByRole('row', { name: /Ko-fi donation/ })).toContainText('Waits until the owner knows the fee');
  await expect(page.getByRole('row', { name: /Ko-fi subscription/ })).toContainText('37,25');
  await expect(page.getByRole('row', { name: /Ko-fi subscription/ })).toContainText('Counted');
  // A Ko-fi payment awaiting its fee is not yet a verified contribution.
  await expect(page.getByText('No payments counted yet')).toBeVisible();
});

test('PayPal that is configured but not switched on shows no PayPal cards', async ({ page }) => {
  await mockSupport(page, { status: { configured: true, checkoutEnabled: false, monthlyAvailable: false, bankTransfer: { enabled: true }, showSupport: true } });
  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'Bank transfer', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'One-off contribution' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Monthly contribution', exact: true })).toHaveCount(0);
  await expect(page.getByText('There is no way to contribute right now.')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Support the Lab' })).toBeVisible();
});

test('bank transfer disabled hides the report form but keeps earlier reports', async ({ page }) => {
  const form = page.getByRole('button', { name: 'Report transfer' });
  await mockSupport(page, { status: { bankTransfer: { enabled: false }, showSupport: true } });
  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'One-off contribution' })).toBeVisible();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Bank transfer', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Reported and Ko-fi payments' })).toHaveCount(0);

  await mockSupport(page, { status: { bankTransfer: { enabled: false }, showSupport: true },
    history: { manualReports: [{ id: 1, amountOre: 25000, reference: 'BANK-REF-1', receivedAt: '2026-10-08T00:00:00Z', status: 'reported' }] } });
  await page.reload();
  await expect(page.getByRole('row', { name: /BANK-REF-1/ })).toContainText('Waits for the owner');
  await expect(form).toHaveCount(0);
  await expect(page.getByLabel('Bank reference')).toHaveCount(0);
});

test('a report refused because bank transfer was switched off gets a readable message', async ({ page }) => {
  await mockSupport(page, { posts: { '/api/payments/manual-reports': { status: 403, json: { error: 'BANK_TRANSFER_DISABLED' } } } });
  await page.goto('/support');
  await page.getByLabel('Transferred amount in kroner').fill('250,00');
  await page.getByLabel('Bank reference').fill('BANK-REF-2');
  await page.getByLabel('Date sent').fill('2026-10-08');
  await page.getByRole('button', { name: 'Report transfer' }).click();
  await expect(page.getByRole('alert')).toContainText('Bank transfer reports are switched off right now');
  await expect(page.getByRole('alert')).not.toContainText('BANK_TRANSFER_DISABLED');
});

test('with every method disabled the page says so, offers nothing, and the sidebar entry is gone', async ({ page }) => {
  const allOff = { configured: true, checkoutEnabled: false, monthlyAvailable: false, monthlyOptions: [], kofi: { enabled: false, pageUrl: null }, bankTransfer: { enabled: false }, showSupport: false };
  await mockSupport(page, { status: allOff });
  await page.goto('/support');
  await expect(page).toHaveURL(/\/support$/);
  await expect(page.getByText('There is no way to contribute right now.')).toBeVisible();
  for (const name of ['One-off contribution', 'Monthly contribution', 'Ko-fi', 'Bank transfer', 'Reported and Ko-fi payments']) await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Report transfer' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Your monthly contribution' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your counted payments' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Support the Lab' })).toHaveCount(0);

  // A member with a subscription left to manage keeps the entry and can still cancel.
  await mockSupport(page, { status: { ...allOff, showSupport: true },
    history: { subscriptions: [{ id: 'sub-1', amountOre: 2500, status: 'ACTIVE', environment: 'live', nextBillingAt: '2026-12-01T00:00:00Z' }] } });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Support the Lab' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel subscription' }).click();
  await expect(page.getByRole('dialog', { name: 'Cancel your monthly contribution?' })).toContainText('PayPal may still take a payment of 25,00 kr. that is already due.');
  await page.getByRole('button', { name: 'Keep it' }).click();
  await expect(page.getByRole('button', { name: 'Cancel subscription' })).toBeEnabled();
});

test('the page does not scroll sideways on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await mockSupport(page, { status: { kofi: { enabled: true, pageUrl: 'https://ko-fi.com/aarislab' } }, history: {
    subscriptions: [{ id: 'sub-1', amountOre: 2500, status: 'ACTIVE', environment: 'live', nextBillingAt: '2026-12-01T00:00:00Z' }],
    postings: [{ postingKind: 'gross', effectiveAt: '2026-10-08T00:00:00Z', amountOre: 5000, environment: 'live' }] } });
  await page.goto('/support');
  await expect(page.getByRole('row', { name: /Contribution/ })).toBeVisible();
  expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.querySelector('main').scrollWidth) <= window.innerWidth)).toBe(true);
});
