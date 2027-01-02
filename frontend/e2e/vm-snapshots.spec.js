import { test, expect } from '@playwright/test';

const old = { name: 'pre-update', description: 'Before applying updates', snaptime: 1798896000 };
const upid = (type) => `UPID:pve:0001:0002:65920080:${type}:101:portal@pve!t:`;

// Proxmox takes `seconds` for whatever it is asked to do, and then it may fail.
async function openBackups(page, { snapshots = [old], seconds = 30, fails = '', vm = {} } = {}) {
  const seen = { snapshots, broken: false, sent: [], working: null };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname);
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    const now = await page.evaluate(() => Date.now()).catch(() => null);
    if (now === null) return route.abort().catch(() => {}); // the page that asked is being reloaded
    const start = (type, done) => { seen.working = { ends: now + seconds * 1000, type, done }; return json({ ok: true, upid: upid(type) }); };
    if (seen.working && now >= seen.working.ends) { if (!fails) seen.working.done(); seen.working = null; }

    if (path === '/api/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', type: 'qemu', status: 'running', ...vm });
    if (path.endsWith('/config')) return json({});
    if (path.includes('/snapshot-tasks/')) {
      seen.sent.push(path.split('/101/')[1]);
      return json(seen.working ? { status: 'running' } : fails ? { status: 'failed', detail: fails } : { status: 'ok' });
    }
    if (path.endsWith('/snapshots') && request.method() === 'GET') return seen.broken ? json({ error: 'The Proxmox host could not be reached.' }, 500) : json(seen.snapshots);
    if (path.endsWith('/snapshots')) {
      const body = request.postDataJSON();
      seen.sent.push(body);
      return start('qmsnapshot', () => { seen.snapshots = [{ name: body.name, description: body.description, snaptime: 1798900000 }, ...seen.snapshots]; });
    }
    if (path.endsWith('/rollback')) { seen.sent.push('rollback'); return start('qmrollback', () => {}); }
    if (path.includes('/snapshots/')) { seen.sent.push('delete'); return start('qmdelsnapshot', () => { seen.snapshots = []; }); }
    return json([]);
  });
  await page.clock.install({ time: new Date('2027-01-02T12:00:00Z') });
  await page.goto('/vm/2~pve/101/backups');
  return seen;
}
const section = (page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Snapshots', exact: true }) });

test('a snapshot that takes half a minute is shown from the start until it is ready', async ({ page }) => {
  const seen = await openBackups(page);
  await page.getByRole('button', { name: 'New snapshot' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.keyboard.type('before-php');
  await page.getByLabel('Description (optional)').fill('PHP 9');
  await page.keyboard.press('Enter');
  const row = section(page).getByText('before-php', { exact: true });
  await expect(row).toBeVisible();
  await expect(section(page).getByRole('status')).toHaveText('Being made…');
  // One thing at a time per VM.
  await expect(page.getByRole('button', { name: 'Delete pre-update' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'New snapshot' })).toBeDisabled();
  await page.clock.runFor(20000);
  await expect(section(page).getByRole('status')).toHaveText('Being made…');
  await page.clock.runFor(15000);
  await expect(page.getByText('Snapshot “before-php” is ready.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Roll back to before-php' })).toBeEnabled();
  await expect(row).toHaveCount(1);
  expect(seen.sent[0]).toEqual({ name: 'before-php', description: 'PHP 9', vmstate: false });
  expect(seen.sent[1]).toBe(`snapshot-tasks/${upid('qmsnapshot')}`);
});

test('a snapshot that fails on the way says why', async ({ page }) => {
  await openBackups(page, { seconds: 4, fails: 'snapshot feature is not available' });
  await page.getByRole('button', { name: 'New snapshot' }).click();
  await page.getByLabel('Name', { exact: true }).fill('before-php');
  await page.keyboard.press('Enter');
  await expect(section(page).getByRole('status')).toHaveText('Being made…');
  await page.clock.runFor(8000);
  await expect(section(page).getByRole('alert')).toHaveText('Snapshot “before-php” could not be made. Proxmox says: snapshot feature is not available');
  await expect(section(page).getByText('before-php', { exact: true })).toHaveCount(0);
});

test('a name that cannot be used is explained without asking the server', async ({ page }) => {
  const seen = await openBackups(page);
  await page.getByRole('button', { name: 'New snapshot' }).click();
  for (const [name, text] of [['before update', /Use 2 to 40 letters, digits, - and _, starting with a letter/], ['pre-update', /already a snapshot called “pre-update”/]]) {
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.keyboard.press('Enter');
    await expect(section(page).getByRole('alert')).toHaveText(text);
  }
  expect(seen.sent).toEqual([]);
});

test('deleting and rolling back ask first and name what is lost', async ({ page }) => {
  const seen = await openBackups(page, { seconds: 3 });
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Delete pre-update' }).click();
  await expect(dialog).toContainText('Delete “pre-update” from 2 Jan 2027');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Roll back to pre-update' }).click();
  await expect(dialog).toContainText('Take web-01 back to “pre-update” from 2 Jan 2027');
  await expect(dialog).toContainText('Everything that changed on its disks since then is lost');
  // Enter takes the safe choice.
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(seen.sent).toEqual([]);

  await page.getByRole('button', { name: 'Roll back to pre-update' }).click();
  await dialog.getByRole('button', { name: 'Roll back' }).click();
  await expect(section(page).getByRole('status')).toHaveText('Rolling back…');
  await page.clock.runFor(6000);
  await expect(page.getByText('web-01 is back at “pre-update”.')).toBeVisible();

  await page.getByRole('button', { name: 'Delete pre-update' }).click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(section(page).getByRole('status')).toHaveText('Being deleted…');
  await page.clock.runFor(6000);
  await expect(page.getByText('Snapshot “pre-update” is deleted.')).toBeVisible();
  await expect(section(page).getByText('No snapshots yet')).toBeVisible();
  expect(seen.sent.filter((entry) => !entry.startsWith?.('snapshot-tasks'))).toEqual(['rollback', 'delete']);
});

test('a list that cannot be loaded does not read as empty', async ({ page }) => {
  const seen = await openBackups(page);
  await expect(section(page).getByText('pre-update', { exact: true })).toBeVisible();
  seen.broken = true;
  await page.reload();
  await expect(section(page).getByRole('alert')).toContainText(/Could not load the snapshots.*The Proxmox host could not be reached\./);
  await expect(section(page).getByText(/No snapshots/)).toHaveCount(0);
  seen.broken = false;
  await section(page).getByRole('button', { name: 'Try again' }).click();
  await expect(section(page).getByText('pre-update', { exact: true })).toBeVisible();
  await expect(section(page).getByRole('alert')).toHaveCount(0);
});

test('a snapshot that is being made somewhere else shows up as such, also on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const seen = await openBackups(page, { snapshots: [{ name: 'nightly', snapstate: 'prepare', snaptime: 1798896000 }, old] });
  await expect(section(page).getByRole('status')).toHaveText('Being made…');
  await expect(page.getByRole('button', { name: 'Delete nightly' })).toHaveCount(0);
  seen.snapshots = [{ ...seen.snapshots[0], snapstate: undefined }, old];
  await page.clock.runFor(5000);
  await expect(page.getByRole('button', { name: 'Delete nightly' })).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
});
