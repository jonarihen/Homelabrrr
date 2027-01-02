import { test, expect } from '@playwright/test';

// Support payments for the owner (PayPal, bank transfers, budget) with a mocked API only.
const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const live = { environment: 'live', configured: true, enabled: false, clientId: 'client-live', merchantId: 'MERCHANT1', webhookId: 'WEBHOOK1', monthlyPlanId: null, monthlyAmountOre: null, secretStored: true, configVersion: 4 };
const health = { status: 'partial', errorCode: 'TRANSACTIONS_INCOMPLETE', failedItems: 1, consecutiveFailures: 1, unresolvedTransactions: 0, uncertainCaptures: 0, reviewEvents: 1, pendingInboxEvents: 0, failingSubscriptions: 0, cancellationsAwaitingConfirmation: 0, lastRunAt: '2026-10-08T12:00:00Z', lastSuccessAt: null, eventCursorAt: null };
const transfer = { id: 7, amountOre: 25000, status: 'reported', reference: 'AARIS-1', userId: 9, receivedAt: '2026-10-08T00:00:00Z', memberNote: 'For autumn' };

async function mock(page, { configs = [live], refuse = {} } = {}) {
  const posts = [];
  await page.route('**/api/**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    const path = new URL(route.request().url()).pathname.replace('/api/payments/admin', '');
    posts.push({ path, body: route.request().postDataJSON() });
    return refuse[path] ? route.fulfill({ status: 409, json: { error: refuse[path] } }) : route.fulfill({ json: {} });
  });
  const get = (path, body) => page.route(`**/api/${path}`, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback()));
  await get('auth/me', admin);
  await get('admin/users', [{ id: 9, username: 'birgit' }]);
  await get('payments/status', { bankTransfer: { enabled: true }, showSupport: true });
  await get('payments/admin/config', configs);
  await get('payments/admin/summary', { grossOre: 10000, feeDebitsOre: -400, feeCreditsOre: 0, refundDebitsOre: 0, knownNetOre: 9600, unresolvedTransactions: 0, reviewEvents: 1 });
  await get('payments/admin/kofi/config', { configured: false, enabled: false, counts: {} });
  await get('payments/admin/health?**', health);
  await get('payments/admin/review?**', { items: [{ id: 'ev:1', eventType: 'PAYMENT.SALE.COMPLETED', errorCode: 'UNLINKED_SALE', receivedAt: '2026-10-08T12:00:00Z', attemptCount: 3 }], nextOffset: null });
  await get('payments/admin/subscriptions?**', { items: [{ id: 'I-1', userId: 9, amountOre: 5000, status: 'ACTIVE', nextBillingAt: '2026-11-08T12:00:00Z' }], nextOffset: null });
  await get('payments/admin/manual?**', { items: [transfer] });
  await get('payments/admin/config/history?**', { items: [] });
  await get('payments/admin/monthly-plans?**', { items: [] });
  await get('payments/admin/allocation?**', { allocation: { revision: 2, status: 'known', cost_ore: 61810, received_net_ore: 9600, applied_ore: 9600, owner_remainder_ore: 52210, owner_adjustment_ore: 0, closing_balance_ore: -52210 } });
  return posts;
}

test('the overview says what is offered, and turning on real payments asks first', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/paypal');
  await expect(page.getByText('Members are offered: bank transfers.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bank transfers 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on Ko-fi' })).toBeDisabled();
  await page.getByRole('button', { name: 'Turn on PayPal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Turn on PayPal?' });
  await expect(dialog).toContainText('real money');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(posts).toEqual([]);
  await page.getByRole('button', { name: 'Turn on PayPal' }).click();
  await dialog.getByRole('button', { name: 'Turn on PayPal' }).click();
  await expect.poll(() => posts).toEqual([{ path: '/enabled', body: { environment: 'live', enabled: true, confirmLive: true, expectedVersion: 4 } }]);
});

test('changing the account keeps what is stored, and never shows the secret', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/paypal/paypal');
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'PayPal live account' });
  await expect(dialog).toContainText('Saving turns PayPal off for members');
  await expect(dialog.getByLabel('Client secret')).toHaveValue('');
  await dialog.getByLabel('Monthly plan ID').fill('P-PLAN-123');
  await dialog.getByLabel('Monthly amount in kroner').fill('50');
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await expect(page.getByText('Account saved.')).toBeVisible();
  expect(posts).toEqual([{ path: '/config', body: { environment: 'live', clientId: 'client-live', clientSecret: '', merchantId: 'MERCHANT1', webhookId: 'WEBHOOK1', monthlyPlanId: 'P-PLAN-123', monthlyAmount: '50.00', expectedVersion: 4 } }]);
});

test('without a live account the page starts there, and the test account is one press away', async ({ page }) => {
  await mock(page, { configs: [{ ...live, environment: 'sandbox' }] });
  await page.goto('/admin/paypal/paypal');
  await expect(page.getByRole('button', { name: 'Test', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/Members never see it/)).toBeVisible();
  await page.getByRole('button', { name: 'Live', exact: true }).click();
  await expect(page.getByText(/Real money/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare now' })).toBeDisabled();
});

test('an event is dismissed with a reason in a dialog', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/paypal/paypal');
  const row = page.getByRole('row', { name: /PAYMENT\.SALE\.COMPLETED/ });
  await expect(row).toContainText('It belongs to nothing that was started in the portal.');
  await row.getByRole('button', { name: 'Dismiss' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dismiss the event' });
  await expect(dialog.getByRole('button', { name: 'Dismiss event' })).toBeDisabled();
  await dialog.getByLabel('Why is it no income of the lab?').fill('A private sale');
  await dialog.getByRole('button', { name: 'Dismiss event' }).click();
  await expect(page.getByText('Event dismissed.')).toBeVisible();
  expect(posts).toEqual([{ path: '/review/ev%3A1/dismiss', body: { environment: 'live', note: 'A private sale' } }]);
});

test('cancelling a subscription names the member and what may still come', async ({ page }) => {
  const posts = await mock(page);
  await page.goto('/admin/paypal/paypal');
  await page.getByRole('button', { name: 'Cancel at PayPal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel the subscription of birgit?' });
  await expect(dialog).toContainText('may still come in');
  await dialog.getByRole('button', { name: 'Cancel subscription' }).click();
  await expect.poll(() => posts).toEqual([{ path: '/subscriptions/I-1/cancel', body: { environment: 'live' } }]);
});

test('a transfer is confirmed with where it was found; one that looks like a PayPal payment needs a second look', async ({ page }) => {
  const posts = await mock(page, { refuse: { '/manual/7/confirm': 'SIMILAR_PROVIDER_PAYMENT' } });
  await page.goto('/admin/paypal/transfers');
  const row = page.getByRole('row', { name: /AARIS-1/ });
  await expect(row).toContainText('birgit');
  await expect(row).toContainText('Waits for you');
  await row.getByRole('button', { name: 'Confirm' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm the transfer' });
  await expect(dialog).toContainText('250,00');
  await dialog.getByLabel('Where you found it').fill('Statement, line 4');
  await dialog.getByRole('button', { name: 'Confirm transfer' }).click();
  await expect(dialog.getByRole('alert')).toContainText('tick the box and confirm again');
  await dialog.getByLabel(/not the same money as an imported PayPal payment/).check();
  await dialog.getByRole('button', { name: 'Confirm transfer' }).click();
  await expect.poll(() => posts).toEqual([
    { path: '/manual/7/confirm', body: { evidence: 'Statement, line 4', acknowledgeSimilar: false } },
    { path: '/manual/7/confirm', body: { evidence: 'Statement, line 4', acknowledgeSimilar: true } },
  ]);
});

test('no part of the page scrolls sideways on a phone', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ['', '/budget', '/paypal', '/transfers', '/ko-fi']) {
    await page.goto(`/admin/paypal${path}`);
    await expect(page.getByRole('heading', { name: 'Support payments', level: 1 })).toBeVisible();
    await expect(page.getByRole('main').getByText(/^Loading/)).toHaveCount(0);
    expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.querySelector('main').scrollWidth) - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});
