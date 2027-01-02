import { test, expect } from '@playwright/test';

const DAY = 86_400_000;
const about = (vmid, name) => ({ nodeRef: '2~pve', vmid, name });
const items = () => [
  { ...about(101, 'db-01'), kind: 'disk', urgent: true, percent: 97, where: '/var' },
  { ...about(102, 'web-01'), kind: 'lease', urgent: false, ended: false, at: Date.now() + 2.5 * DAY },
  ...[103, 104, 105, 106].map((vmid) => ({ ...about(vmid, `app-${vmid}`), kind: 'backup', urgent: false, at: null })),
];

async function open(page, url, { attention = [], vms = [], problems = [], reminder = true, lease = null } = {}) {
  const seen = { attention, problems, reminder, lease, sent: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (value) => route.fulfill({ json: value });
    if (request.method() !== 'GET') {
      seen.sent.push([request.method(), path, request.postDataJSON()]);
      if (path.endsWith('/backup-reminder')) {
        seen.reminder = request.postDataJSON().enabled;
        const vmid = Number(path.split('/')[4]);
        seen.attention = seen.attention.filter((item) => item.vmid !== vmid || item.kind !== 'backup');
      }
      if (path.endsWith('/lease/renew')) { seen.problems = []; seen.lease = { ...seen.lease, status: 'active', daysRemaining: 30, expiresAt: new Date(Date.now() + 30 * DAY).toISOString() }; }
      return json({ ok: true });
    }
    if (path === '/api/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path === '/api/portal/status') return json({ overall: 'operational', hostsTotal: 1, hostsOnline: 1, maintenance: [] });
    if (path === '/api/vms') return json(vms);
    if (path === '/api/vms/attention') return json({ checkedAt: Date.now() - 6 * 60_000, items: seen.attention });
    if (path.endsWith('/attention')) return json({ checkedAt: Date.now(), problems: seen.problems, backupReminder: seen.reminder, canChange: true });
    if (path.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 102, name: 'web-01', status: 'running', type: 'qemu', lease: seen.lease });
    if (path.endsWith('/config')) return json({});
    return json([]);
  });
  await page.goto(url);
  return seen;
}

test('the overview lists what needs attention, the rest behind a button, each with the way to solve it', async ({ page }) => {
  const seen = await open(page, '/welcome', { attention: items() });
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Needs attention' }) });
  await expect(section.getByText('Checked 6 minutes ago.')).toBeVisible();
  await expect(section.getByText('db-01: Disk /var is 97% full')).toBeVisible();
  await expect(section.getByText('web-01: The lease ends in 3 days')).toBeVisible();
  await expect(section.getByText('app-106')).toHaveCount(0);
  await section.getByRole('button', { name: 'Show all 6' }).click();
  await expect(section.getByText('app-106: There is no backup yet')).toBeVisible();

  await section.getByRole('button', { name: 'No backup needed: app-103' }).click();
  await expect(page.getByText('No more reminders about backups of app-103.')).toBeVisible();
  await expect(section.getByText('app-103')).toHaveCount(0);
  expect(seen.sent).toEqual([['PUT', '/api/vms/2~pve/103/backup-reminder', { enabled: false }]]);

  await section.getByRole('link', { name: 'Open settings: db-01' }).click();
  await expect(page).toHaveURL(/\/vm\/2~pve\/101\/settings$/);
});

test('with nothing wrong the overview says nothing', async ({ page }) => {
  await open(page, '/welcome');
  await expect(page.getByText('The lab is up')).toBeVisible();
  await expect(page.getByText('Needs attention')).toHaveCount(0);
});

test('a card in My VMs has the problem on it in words', async ({ page }) => {
  await open(page, '/dashboard', { vms: [
    { ...about(101, 'db-01'), node: 'pve', status: 'running', problems: [{ kind: 'disk', urgent: true, percent: 97, where: '/' }, { kind: 'backup', urgent: false, at: null }] },
    { ...about(102, 'web-01'), node: 'pve', status: 'running' },
  ] });
  await expect(page.getByText('Disk 97% full')).toBeVisible();
  await expect(page.getByText('No backup')).toHaveCount(1);
});

test('the page of a VM starts with its problems, and a renewed lease is gone from them', async ({ page }) => {
  await open(page, '/vm/2~pve/102', {
    problems: [{ kind: 'lease', urgent: true, ended: false, at: Date.now() + 5.5 * 3_600_000 }, { kind: 'backup', urgent: false, at: Date.now() - 20 * DAY }, { kind: 'stopped', urgent: true, after: 'reboot', at: Date.now() }],
    lease: { hasLease: true, status: 'expiring', daysRemaining: 1, expiresAt: new Date(Date.now() + 5.5 * 3_600_000).toISOString() },
  });
  const section = page.getByRole('region', { name: 'Needs attention' });
  await expect(section.getByText('The lease ends in 5 hours')).toBeVisible();
  await expect(section.getByText('The last backup is 20 days old')).toBeVisible();
  await expect(section.getByText('did not start')).toHaveCount(0); // it runs
  await expect(section.getByRole('link', { name: 'Open backups' })).toHaveAttribute('href', '/vm/2~pve/102/backups');
  await section.getByRole('button', { name: 'Renew lease' }).click();
  await expect(section).toHaveCount(0);
});

test('a full disk is gone from them as soon as the guest says that there is room', async ({ page }) => {
  const seen = await open(page, '/vm/2~pve/102', { problems: [{ kind: 'disk', urgent: false, percent: 94, where: '/mnt/media' }] });
  let used = 94;
  await page.route('**/api/vms/2~pve/102/guest-agent', (route) => {
    if (used < 90) seen.problems = []; // as the server does with what it has just read
    return route.fulfill({ json: { state: 'running', canConfigure: true, settings: { enabled: true }, restartRequired: false, guest: { users: [], interfaces: [], filesystems: [{ mountpoint: '/mnt/media', usedBytes: used, totalBytes: 100 }] } } });
  });
  await page.reload();
  const section = page.getByRole('region', { name: 'Needs attention' });
  await expect(section.getByText('Disk /mnt/media is 94% full')).toBeVisible();
  used = 70;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText(/\(70%\)/)).toBeVisible();
  await expect(section).toHaveCount(0);
});

test('the reminder about backups can be switched on again', async ({ page }) => {
  const seen = await open(page, '/vm/2~pve/102/backups', { reminder: false });
  const toggle = page.getByRole('switch', { name: 'Remind me of missing backups' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(seen.sent).toEqual([['PUT', '/api/vms/2~pve/102/backup-reminder', { enabled: true }]]);
});
