import { test, expect } from '@playwright/test';

const made = (id, extra) => ({ id, threshold: null, minutes: null, mountpoint: '', byMail: true, byDiscord: false, firing: false, percent: null, note: '', ...extra });

async function openAlarms(page, { alarms = [], canEdit = true, mail = 'ready', discord = {} } = {}) {
  const seen = { alarms, sent: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    if (path === '/api/auth/me') return json({ id: 7, username: 'operator', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', status: 'running', type: 'qemu' });
    if (path.endsWith('/config')) return json({});
    if (path.endsWith('/guest-agent')) return json({ state: 'running', settings: {}, guest: { filesystems: [{ mountpoint: '/', usedBytes: 1, totalBytes: 2 }, { mountpoint: '/srv', usedBytes: 1, totalBytes: 2 }], interfaces: [], users: [], os: {} } });
    if (path.includes('/alarms')) {
      if (method === 'GET') return json({ alarms: seen.alarms, canEdit, channels: { mail, discord: { names: ['#lab'], optedOut: false, ...discord } } });
      const id = Number(path.split('/alarms/')[1]?.split('/')[0]);
      seen.sent.push([method, path.split('/101')[1], method === 'DELETE' || path.endsWith('/test') ? null : request.postDataJSON()]);
      if (method === 'DELETE') seen.alarms = seen.alarms.filter((alarm) => alarm.id !== id);
      else if (!path.endsWith('/test')) {
        const next = made(id || seen.alarms.length + 1, request.postDataJSON());
        seen.alarms = id ? seen.alarms.map((alarm) => (alarm.id === id ? next : alarm)) : [...seen.alarms, next];
      }
      return json({ ok: true });
    }
    return json([]);
  });
  await page.goto('/vm/2~pve/101/alarms');
  return seen;
}

test('a disk alarm is set with an own limit, tested, changed and removed', async ({ page }) => {
  const seen = await openAlarms(page);
  await page.getByRole('button', { name: 'New alarm' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Mail')).toBeChecked();
  await expect(dialog.getByLabel('Discord')).not.toBeChecked();
  await dialog.getByLabel(/^Disk/).selectOption('/srv');
  await dialog.getByLabel('Above (percent)').fill('70');
  await dialog.getByRole('button', { name: 'Save alarm' }).click();
  await expect(page.getByText('Disk /srv above 70%')).toBeVisible();
  expect(seen.sent[0]).toEqual(['POST', '/alarms', { kind: 'disk', threshold: 70, minutes: 10, mountpoint: '/srv', byMail: true, byDiscord: false }]);

  await page.getByRole('button', { name: 'Send a test: Disk /srv above 70%' }).click();
  await expect(page.getByText('Test sent by mail.')).toBeVisible();
  await page.getByRole('button', { name: 'Change: Disk /srv above 70%' }).click();
  await dialog.getByLabel('Tell me when').selectOption({ label: 'Processor is busy' });
  await expect(dialog.getByLabel('Above (percent)')).toHaveValue('90');
  await dialog.getByLabel('For (minutes)').fill('5');
  await dialog.getByRole('button', { name: 'Save alarm' }).click();
  await expect(page.getByText('Processor above 90% for 5 minutes')).toBeVisible();
  await page.getByRole('button', { name: /^Remove/ }).click();
  await expect(page.getByText(/No alarms yet/)).toBeVisible();
  expect(seen.sent.map(([method, path]) => `${method} ${path}`)).toEqual(['POST /alarms', 'POST /alarms/1/test', 'PUT /alarms/1', 'DELETE /alarms/1']);
});

test('choosing Discord warns that others can read it', async ({ page }) => {
  await openAlarms(page);
  await page.getByRole('button', { name: 'New alarm' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Goes to #lab, a shared channel.')).toBeVisible();
  await expect(dialog.getByRole('note')).toHaveCount(0);
  await dialog.getByLabel('Discord').check();
  await expect(dialog.getByRole('note')).toContainText('Everyone with access to that Discord server can read these alarms, including the name of your VM');
  // Power alarms need no numbers.
  await dialog.getByLabel('Tell me when').selectOption({ label: 'VM was rebooted' });
  await expect(dialog.getByLabel('Above (percent)')).toHaveCount(0);
  await dialog.getByLabel('Mail').uncheck();
  await dialog.getByLabel('Discord').uncheck();
  await dialog.getByRole('button', { name: 'Save alarm' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose mail, Discord or both.');
});

test('a channel that does not work cannot be chosen, and existing alarms say so', async ({ page }) => {
  await openAlarms(page, { mail: 'no_address', alarms: [made(1, { kind: 'stopped' })] });
  await expect(page.getByRole('note')).toContainText(/Some alarms cannot reach you.*You have not added a mail address yet\./);
  await page.getByRole('button', { name: 'New alarm' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Mail')).toBeDisabled();
  await expect(dialog.getByLabel('Discord')).toBeEnabled();
  await dialog.getByRole('link', { name: 'Open notification settings' }).click();
  await expect(page).toHaveURL(/\/account\/notifications$/);
});

test('without mail and Discord the page says so before the form, and how to get one', async ({ page }) => {
  await openAlarms(page, { mail: 'no_server', discord: { names: [] } });
  await expect(page.getByRole('note')).toContainText('no Discord channel takes VM alarms. Ask an administrator for one of the two.');
  await expect(page.getByRole('button', { name: 'New alarm' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Open notification settings' })).toHaveCount(0);

  await page.goto('about:blank');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const seen = await openAlarms(page, { mail: 'no_address', discord: { names: [] }, alarms: [made(1, { kind: 'stopped' })] });
  await expect(page.getByRole('note')).toHaveCount(1);
  await expect(page.getByRole('note')).toContainText('You have not added a mail address yet.');
  // An alarm from before keeps its channel, even after a change of mind.
  await page.getByRole('button', { name: 'Change: VM was stopped' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Mail').uncheck();
  await dialog.getByLabel('Mail').check();
  await expect(dialog.getByLabel('Discord')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Save alarm' }).click();
  await expect(dialog).toHaveCount(0);
  expect(seen.sent[0][2].byMail).toBe(true);
  await page.getByRole('link', { name: 'Open notification settings' }).click();
  await expect(page).toHaveURL(/\/account\/notifications$/);
});

test('an alarm that goes off or cannot see its disk stands out, and viewers cannot set any', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await openAlarms(page, { alarms: [made(1, { kind: 'disk', threshold: 80, percent: 91.2, firing: true }), made(2, { kind: 'disk', threshold: 80, mountpoint: '/old', note: 'missing' })] });
  await expect(page.getByText('Going off')).toHaveCount(1);
  await expect(page.getByText('Now at 91%.')).toBeVisible();
  await expect(page.getByText('Not watched', { exact: true })).toBeVisible();
  await expect(page.getByText(/does not report this disk/)).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(375);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await openAlarms(page, { canEdit: false });
  await expect(page.getByText('Only the owner of a VM can set alarms on it.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New alarm' })).toHaveCount(0);
});
