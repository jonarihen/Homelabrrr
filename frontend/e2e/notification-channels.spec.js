import { test, expect } from '@playwright/test';

// The Discord channels on /admin/notifications with a mocked API only. Mail is in mail.spec.js.
const events = [{ key: 'backup.failed', label: 'Backup failed', category: 'backup' }, { key: 'node.unreachable', label: 'Node unreachable', category: 'health' }, { key: 'request.created', label: 'New request from a member', category: 'request' }];
const channel = { id: 4, name: '#lab', urlHint: 'discord.com/…/abcd', enabled: true, eventTypes: ['backup.failed'] };

async function open(page, channels) {
  const calls = [];
  await page.route('**/api/**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { id: 1, username: 'root', isAdmin: true, twoFactorEnabled: true, permissions: {} } }));
  await page.route('**/api/notifications/mail', (route) => route.fulfill({ json: { enabled: false, host: '', port: 587, security: 'starttls', username: '', hasPassword: false, fromAddress: '', fromName: '', outbox: { queued: 0, failed: 0 } } }));
  await page.route('**/api/notifications/event-types', (route) => route.fulfill({ json: events }));
  await page.route(/\/api\/notifications\/webhooks/, (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: channels });
    calls.push([request.method(), request.url().split('/notifications')[1], request.postDataJSON()]);
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/admin/notifications');
  return calls;
}

test('a channel is added with every event, and changed without sending its address again', async ({ page }) => {
  const calls = await open(page, [channel]);
  await expect(page.getByText('Backup failed')).toBeVisible();
  await page.getByRole('button', { name: 'Add a channel' }).click();
  let dialog = page.getByRole('dialog', { name: 'Add a Discord channel' });
  await dialog.getByLabel('Name').fill('#alerts');
  await dialog.getByLabel('Webhook address').fill('https://discord.com/api/webhooks/1/x');
  await dialog.getByRole('group', { name: 'Requests' }).getByRole('checkbox').uncheck();
  await dialog.getByRole('button', { name: 'Add channel' }).click();
  await expect(page.getByText('#alerts saved.')).toBeVisible();

  await page.getByRole('button', { name: 'Change', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Change #lab' });
  await dialog.getByLabel('Post to this channel').uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls).toEqual([
    ['POST', '/webhooks', { name: '#alerts', url: 'https://discord.com/api/webhooks/1/x', enabled: true, eventTypes: ['backup.failed', 'node.unreachable'] }],
    ['PUT', '/webhooks/4', { name: '#lab', enabled: false, eventTypes: ['backup.failed'] }],
  ]);
});

test('a test is sent, a channel is deleted after a question, and all of it fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const calls = await open(page, [channel, { ...channel, id: 5, name: '#quiet', enabled: false, eventTypes: [] }]);
  await expect(page.getByText('No events are chosen, so nothing is posted.')).toBeVisible();
  await page.getByRole('button', { name: 'Send a test' }).first().click();
  await expect(page.getByText('Posted a test to #lab.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await page.getByRole('dialog', { name: 'Delete #lab?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Deleted #lab.')).toBeVisible();
  expect(calls.map(([method, path]) => `${method} ${path}`)).toEqual(['POST /webhooks/4/test', 'DELETE /webhooks/4']);
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
});
