import { test, expect } from '@playwright/test';

test.use({ timezoneId: 'Europe/Copenhagen' });

async function openPower(page, { canEdit = true, type = 'qemu', refuse = false } = {}) {
  const seen = { autostart: [], planned: [], removed: [], onboot: 0, reboots: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    if (path === '/api/auth/me') return json({ id: 7, username: 'operator', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', status: 'running', type, lease: { hasLease: true, expiresAt: '2027-02-01T00:00:00Z', daysRemaining: 30 } });
    if (path.endsWith('/config')) return json({ onboot: seen.onboot });
    if (path.endsWith('/autostart')) {
      if (refuse) return json({ error: "This VM's lease has expired. Renew it first." }, 409);
      seen.autostart.push(request.postDataJSON());
      seen.onboot = seen.autostart.at(-1).enabled ? 1 : 0;
      return json(seen.autostart.at(-1));
    }
    if (path.endsWith('/reboots')) {
      if (request.method() === 'GET') return json({ reboots: seen.reboots, canEdit });
      const body = request.postDataJSON();
      seen.planned.push(body);
      seen.reboots.push({ id: seen.reboots.length + 1, repeats: !!body.time, nextRunAt: body.at || '2026-12-31T02:00:00Z', lastResult: '', lastError: '', lastRunAt: null, ...body });
      return json({ reboot: seen.reboots.at(-1) }, 201);
    }
    if (path.includes('/reboots/')) { const id = Number(path.split('/').at(-1)); seen.removed.push(id); seen.reboots = seen.reboots.filter((r) => r.id !== id); return json({ ok: true }); }
    if (path.endsWith('/schedule')) return json({ schedule: null });
    return json([]);
  });
  await page.goto('/vm/2~pve/101/power');
  return seen;
}

test('start with the host is switched on and off, and a refusal is explained', async ({ page }) => {
  const seen = await openPower(page);
  const box = page.getByRole('switch', { name: 'Start with the host' });
  await expect(box).not.toBeChecked();
  await expect(page.getByText(/Turned off when the lease expires/)).toBeVisible();
  await box.click();
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  expect(seen.autostart).toEqual([{ enabled: true }, { enabled: false }]);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await openPower(page, { refuse: true });
  await box.click();
  await expect(page.getByRole('alert')).toContainText('lease has expired');
  await expect(box).not.toBeChecked();
});

test('a reboot is planned once or repeating, and removed again', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00Z'));
  const seen = await openPower(page);
  await expect(page.getByText('No reboots planned')).toBeVisible();
  await page.getByRole('button', { name: 'Schedule a reboot' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Date and time (your time)')).toHaveValue('2026-12-31T03:00');
  await dialog.getByRole('button', { name: 'Schedule reboot' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Once, 31 Dec 2026, 03:00')).toBeVisible();

  await page.getByRole('button', { name: 'Schedule a reboot' }).click();
  await dialog.getByRole('button', { name: 'Repeating' }).click();
  await dialog.getByLabel('Time', { exact: true }).fill('04:30');
  await dialog.getByRole('button', { name: 'Weekends' }).click();
  await dialog.getByLabel(/Reset the VM if/).check();
  await dialog.getByRole('button', { name: 'Schedule reboot' }).click();
  await expect(page.getByText('Weekends at 04:30')).toBeVisible();
  expect(seen.planned).toEqual([
    { at: '2026-12-31T02:00:00.000Z', force: false },
    { time: '04:30', days: 65, timezone: 'Europe/Copenhagen', force: true },
  ]);

  await page.getByRole('button', { name: 'Remove: Weekends at 04:30' }).click();
  await expect(page.getByText('Weekends at 04:30')).toHaveCount(0);
  expect(seen.removed).toEqual([2]);
});

test('the result of a reboot shows up while the tab is open', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-30T10:00:00Z') });
  const seen = await openPower(page);
  await expect(page.getByText('No reboots planned')).toBeVisible();
  const row = { id: 1, repeats: false, nextRunAt: null, lastRunAt: '2026-12-30T10:00:00Z', lastResult: 'running', lastError: '', force: false };
  seen.reboots = [row];
  await page.clock.runFor(15100);
  await expect(page.getByText('Rebooting now')).toBeVisible();
  seen.reboots = [{ ...row, lastResult: 'ok' }];
  await page.clock.runFor(15100);
  await expect(page.getByText('Rebooted', { exact: true })).toBeVisible();
});

test('viewers see the plan without buttons, and containers have no reset', async ({ page }) => {
  await openPower(page, { canEdit: false });
  await expect(page.getByText('No reboots planned')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Schedule a reboot' })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await openPower(page, { type: 'lxc' });
  await page.getByRole('button', { name: 'Schedule a reboot' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByLabel(/Reset the VM if/)).toHaveCount(0);
});

test('off hours are edited with the same day and timezone fields', async ({ page }) => {
  await openPower(page);
  let saved;
  await page.route('**/schedule', (route) => { if (route.request().method() === 'PUT') saved = route.request().postDataJSON(); return route.fulfill({ json: { schedule: null } }); });
  await page.getByRole('button', { name: 'Set up' }).click();
  const dialog = page.getByRole('dialog', { name: 'Off hours' });
  await dialog.getByRole('button', { name: 'Weekdays' }).click();
  await dialog.getByRole('button', { name: 'Fri' }).click();
  await expect(dialog.getByText('Mon, Tue, Wed, Thu')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save schedule' }).click();
  await expect.poll(() => saved).toEqual({ enabled: true, stopTime: '23:00', startTime: '08:00', days: 30, timezone: 'Europe/Copenhagen' });
});
