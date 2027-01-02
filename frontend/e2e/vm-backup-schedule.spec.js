import { test, expect } from '@playwright/test';

const plan = { time: '03:00', days: 127, timezone: 'Europe/Copenhagen', storage: 'nas', keep: 7, nextRunAt: '2030-01-03T02:00:00Z', stopped: '', lastRunAt: '2030-01-02T02:00:00Z', lastResult: 'ok', lastError: '' };

async function openBackups(page, { schedule = null, canEdit = true, storages = ['nas', 'pbs'], refuse = '', on = true } = {}) {
  const seen = { schedule, sent: [], refuse, tasks: [], archives: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    if (path === '/api/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', status: 'running', type: 'qemu' });
    if (path.endsWith('/config')) return json({});
    if (path.endsWith('/backup-storages')) return json(storages.map((storage) => ({ storage, type: 'nfs' })));
    if (path.endsWith('/backup-schedule')) {
      if (method === 'GET') return json({ schedule: seen.schedule, enabled: on, canEdit });
      seen.sent.push([method, method === 'PUT' ? request.postDataJSON() : null]);
      if (method === 'PUT' && seen.refuse) return json({ error: seen.refuse }, 400);
      seen.schedule = method === 'DELETE' ? null : { ...plan, ...request.postDataJSON(), lastRunAt: null };
      return json({ ok: true });
    }
    if (path.endsWith('/attention')) return json({ checkedAt: Date.now(), problems: [], portalBackups: on, backupReminder: true, canChange: canEdit });
    if (path.endsWith('/backup-tasks')) return json(seen.tasks);
    if (path.endsWith('/backups')) return json(seen.archives);
    return json([]);
  });
  await page.goto('/vm/2~pve/101/backups');
  return seen;
}

test('automatic backups are set up, changed and removed', async ({ page }) => {
  const seen = await openBackups(page, { refuse: 'This storage cannot be used for backups of this VM' });
  await page.getByRole('button', { name: 'Set up' }).click();
  const dialog = page.getByRole('dialog', { name: 'Automatic backups' });
  await expect(dialog.getByLabel('Time', { exact: true })).toHaveValue('03:00');
  await expect(dialog.getByLabel(/^Backups to keep/)).toHaveValue('7');
  await dialog.getByLabel('Time zone').fill('Europe/Copenhagen');
  await dialog.getByRole('button', { name: 'Weekdays' }).click();
  await dialog.getByLabel('Storage').selectOption('pbs');
  await dialog.getByLabel(/^Backups to keep/).fill('3');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('This storage cannot be used for backups of this VM');
  seen.refuse = '';
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Weekdays at 03:00, keeps 3')).toBeVisible();
  await expect(page.getByText(/^Next: .* to pbs$/)).toBeVisible();
  expect(seen.sent[1]).toEqual(['PUT', { time: '03:00', days: 62, timezone: 'Europe/Copenhagen', keep: 3, storage: 'pbs' }]);

  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(dialog.getByLabel('Storage')).toHaveValue('pbs');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Remove the backup schedule' }).click();
  await page.getByRole('dialog', { name: 'Remove the schedule' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('button', { name: 'Set up' })).toBeVisible();
  expect(seen.sent.at(-1)).toEqual(['DELETE', null]);
});

test('the tab says how the last backup went, and why a schedule stopped', async ({ page }) => {
  const seen = await openBackups(page, { schedule: { ...plan, lastResult: 'failed', lastError: 'Storage "nas" is not available on this node.' } });
  await expect(page.getByText('Every day at 03:00, keeps 7')).toBeVisible();
  await expect(page.getByText(/^Last: .* failed\. Storage "nas" is not available on this node\.$/)).toBeVisible();
  seen.schedule = { ...plan, nextRunAt: null, stopped: 'access' };
  await page.reload();
  await expect(page.getByText(/^Stopped\. The person who set this up can no longer use this VM\./)).toBeVisible();
  await expect(page.getByText(/^Last: .* worked$/)).toBeVisible();
});

test('a backup that starts by itself shows up in the open list, and the ones it replaced go', async ({ page }) => {
  await page.clock.install({ time: new Date('2030-01-03T01:59:00Z') });
  const archive = (day) => ({ volid: `nas:backup/vzdump-qemu-101-2030_01_0${day}.vma.zst`, storage: 'nas', size: 2 ** 30, ctime: 1893549600 + day * 86400, format: 'vma.zst' });
  const seen = await openBackups(page, { schedule: { ...plan, keep: 1 } });
  seen.archives = [archive(2)];
  await page.reload();
  // Shown by date, with the name of the file as a title.
  const from = (day) => page.getByTitle(new RegExp(`vzdump-qemu-101-2030_01_0${day}`));
  await expect(from(2)).toHaveCount(1);

  seen.tasks = [{ id: 9, status: 'running', storage: 'nas', startedAt: '2030-01-03T02:00:00Z' }];
  seen.archives = [archive(3), archive(2)];
  await page.clock.runFor(16_000);
  await expect(from(2)).toHaveCount(1);
  await expect(from(3)).toHaveCount(1);

  seen.tasks = [{ ...seen.tasks[0], status: 'ok' }];
  await page.clock.runFor(6000);
  seen.archives = [archive(3)]; // deleted a moment after the new one was there
  await page.clock.runFor(32_000);
  await expect(from(2)).toHaveCount(0);
  await expect(from(3)).toHaveCount(1);
});

test('where Proxmox looks after the backups, the tab offers no schedule, but says so to who has one', async ({ page }) => {
  await openBackups(page, { on: false });
  await expect(page.getByRole('heading', { name: 'Backups', exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByText(/Automatic backups|Remind me of missing backups/)).toHaveCount(0);

  await page.unrouteAll();
  const seen = await openBackups(page, { on: false, schedule: plan });
  await expect(page.getByText('Switched off: an administrator has turned automatic backups off for the whole portal.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove the backup schedule' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Switched off:')).toHaveCount(0);
  expect(seen.schedule).toBe(null);
});

test('without a storage there is nothing to set up, and viewers only look', async ({ page }) => {
  await openBackups(page, { storages: [] });
  await expect(page.getByText('There is no backup storage you can use. Ask an administrator for one.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up' })).toBeDisabled();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await openBackups(page, { schedule: plan, canEdit: false });
  await expect(page.getByText('Every day at 03:00, keeps 7')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change', exact: true })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Remind me of missing backups' })).toBeDisabled();
});
