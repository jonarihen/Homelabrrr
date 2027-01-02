import { test, expect } from '@playwright/test';

test('admins can inspect each format and revise a draft before publishing, then edit without republishing', async ({ page }) => {
  const calls = [];
  const notices = [];
  const title = '**New** <controls>';
  const body = '### ⚡ Power management\n\nOpen the **Power** tab.';
  const bodyHtml = '<h3>⚡ Power management</h3><p>Open the <strong>Power</strong> tab.</p>';
  const text = '⚡ Power management\n\nOpen the Power tab.';
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(4);
    const json = value => route.fulfill({ json: value });
    if (path === '/auth/me') return json({ id: 1, username: 'operator', isAdmin: true, permissions: {}, twoFactorEnabled: true });
    if (path === '/admin/readiness') return json({ checks: [], summary: { ok: 1, total: 1 } });
    if (path === '/portal/status') return json({ overall: 'operational' });
    if (request.method() === 'GET') return json(path === '/portal/notices' ? notices : []);
    const draft = request.postDataJSON();
    calls.push([request.method(), path, draft]);
    if (path === '/portal/notices/preview') {
      return json({ ...draft, bodyHtml, mail: { subject: `[Homelabrrr] ${draft.title}`, html: bodyHtml, text } });
    }
    notices[0] = { ...draft, id: 7, active: true, bodyHtml };
    return json(notices[0]);
  });

  await page.goto('/welcome');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('New notice').click();
  await page.getByLabel('Title').fill('First draft');
  await page.getByLabel(/^Details/).fill(body);
  await expect(button('Publish')).toHaveCount(0);
  await button('Preview').click();
  await expect(page.getByRole('heading', { name: '⚡ Power management' })).toBeVisible();
  await expect(page.locator('.notice-body strong')).toHaveText('Power');
  await button('HTML email').click();
  await expect(page.frameLocator('iframe[title="HTML email preview"]').locator('strong')).toHaveText('Power');
  await button('Plain text').click();
  await expect(page.locator('pre')).toHaveText(text);
  await button('Back to edit').click();
  await expect(page.getByLabel(/^Details/)).toHaveValue(body);
  await page.getByLabel('Title').fill(title);
  await button('Preview').click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await button('HTML email').click();
  await expect(page.getByText(`[Homelabrrr] ${title}`, { exact: false })).toBeVisible();
  expect(calls.map(call => call[1])).toEqual(['/portal/notices/preview', '/portal/notices/preview']);
  await button('Publish').click();
  await button('Edit').click();
  expect(calls.at(-1)).toEqual(['POST', '/portal/notices', { title, body, level: 'info' }]);
  await expect(page.getByLabel(/^Details/)).toHaveValue(body);
  await page.getByLabel('Title').fill('Updated');
  await button('Preview').click();
  await expect(button('Save')).toBeVisible();
  await expect(button('Publish')).toHaveCount(0);
  await button('Save').click();
  // The preview already says "Updated". Wait for the saved notice's controls.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button('Edit')).toBeVisible();
  await expect(page.getByText('Updated', { exact: true })).toBeVisible();
  expect(calls.at(-1)).toEqual(['PUT', '/portal/notices/7', { title: 'Updated', body, level: 'info' }]);
});
