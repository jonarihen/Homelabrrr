import { test, expect } from '@playwright/test';

// What a member reads before anything is theirs, against a mocked API.
const member = { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {} };
const image = { id: 1, name: 'Debian 13', default_user: 'debian', size_bytes: 400_000_000, status: 'ready' };

async function setup(page, { user = {}, vms = [], answers = {} } = {}) {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    if (path in answers) return route.fulfill({ json: answers[path] });
    if (path === '/auth/me') return route.fulfill({ json: { ...member, ...user } });
    if (path === '/vms') return route.fulfill({ json: vms });
    if (path === '/portal/status') return route.fulfill({ json: { overall: 'operational', hostsTotal: 1, hostsOnline: 1, maintenance: [], usage: null } });
    return route.fulfill({ json: [] });
  });
}

for (const right of ['canProvision', 'canCreateVms']) {
  test(`a member with ${right} is led to the first VM`, async ({ page }) => {
    await setup(page, { user: { [right]: true } });
    await page.goto('/welcome');
    await expect(page.getByText('You can create one yourself.')).toBeVisible();
    await expect(page.getByText(/administrator/)).toHaveCount(0);
    await page.goto('/dashboard');
    await expect(page.getByRole('main').getByRole('link', { name: 'New VM' })).toHaveCount(0); // one way at a time
    await page.getByRole('link', { name: 'Create your first VM' }).click();
    await expect(page).toHaveURL(/\/provision$/);
  });
}

test('a member without rights learns whom to ask and what to do meanwhile', async ({ page }) => {
  await setup(page);
  for (const path of ['/welcome', '/dashboard']) {
    await page.goto(path);
    await expect(page.getByText('An administrator can assign you a VM, or let you create your own.')).toBeVisible();
    await expect(page.getByText(/create one yourself|Create your first VM|New VM/)).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('link', { name: 'add the SSH key' })).toHaveAttribute('href', '/ssh-keys');
  }
});

test('the form names the lease, and a portal without one says nothing', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-02T12:00:00Z'));
  const quota = { usage: {}, limits: {}, lease: { defaultDays: 30, graceDays: 7 } };
  await setup(page, { user: { canProvision: true }, answers: { '/provision/quota': quota, '/provision/images': [image], '/vms/my-vlans': [{ id: 4, name: 'shop', tag: 1002 }] } });
  await page.goto('/provision');
  await page.getByText('Debian 13').click();
  const note = page.getByText('Lease: 30 days, until 1 Feb 2027');
  await expect(note).toBeVisible();
  await expect(page.getByText(/is shut down, not deleted.*Another 7 days later, an administrator may remove it/)).toBeVisible();

  quota.lease.defaultDays = 0;
  await page.reload();
  await page.getByText('Debian 13').click();
  await expect(page.getByRole('button', { name: 'Create VM' })).toBeVisible();
  await expect(page.getByText(/^Lease:/)).toHaveCount(0);
});

test('a maintenance notice names the VMs of the reader on that node', async ({ page }) => {
  const vm = (vmid, name, nodeRef) => ({ vmid, name, node: nodeRef.split('~')[1], nodeRef, status: 'running', assignmentId: vmid });
  const vms = [vm(101, 'web-01', '1~pve1'), vm(102, 'db-01', '1~pve2'), vm(103, 'cache-01', '1~pve1'), vm(104, 'other', '2~pve1')];
  await setup(page, { vms, answers: {
    '/portal/status': { overall: 'operational', hostsTotal: 1, hostsOnline: 1, usage: null, maintenance: [{ id: 1, node: 'pve1', nodeRef: '1~pve1', hostId: 1, reason: 'New memory', untilLabel: '18:00', noticeId: 5 }] },
    '/portal/notices': [
      { id: 5, title: 'Node maintenance — pve1', body: 'pve1 is undergoing maintenance.', bodyHtml: '', level: 'maintenance', active: true, source: 'node_maintenance', created_at: '2027-01-02T08:00:00Z' },
      { id: 6, title: 'New images', body: 'Debian 13 is here.', bodyHtml: '', level: 'info', active: true, created_at: '2027-01-01T08:00:00Z' },
    ],
  } });
  await page.goto('/welcome');
  await expect(page.getByText('Your VMs web-01 and cache-01 are on this node.')).toBeVisible();
  await expect(page.getByText(/on this node/)).toHaveCount(1);
  await page.getByRole('link', { name: 'cache-01', exact: true }).click();
  await expect(page).toHaveURL(/\/vm\/1~pve1\/103$/);
});

test('a VM that has just started is not told that its agent is missing', async ({ page }) => {
  const settings = { enabled: true, freezeFs: true, fstrim: false, type: 'virtio' };
  await setup(page, { answers: {
    '/vms/1~pve1/101/status': { node: 'pve1', nodeRef: '1~pve1', vmid: 101, name: 'web-01', status: 'running', type: 'qemu', uptime: 90 },
    '/vms/1~pve1/101/guest-agent': { state: 'starting', canConfigure: true, restartRequired: false, settings },
  } });
  await page.goto('/vm/1~pve1/101');
  const section = page.locator('#vm-guest');
  await expect(section.getByText('Starting', { exact: true })).toBeVisible();
  await expect(section.getByText(/started a few minutes ago/)).toBeVisible();
  await expect(section.getByText(/Install it inside the guest|can time out/)).toHaveCount(0);
});
