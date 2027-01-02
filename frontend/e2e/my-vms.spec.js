import { test, expect } from '@playwright/test';

// The list of VMs against a mocked API: one VM, a few, and many.
const vm = (vmid, name, extra = {}) => ({ vmid, name, node: 'pve', nodeRef: '1~pve', type: 'qemu', status: 'running', cpu: 0.1, maxcpu: 2, mem: 2 ** 30, maxmem: 2 ** 32, detectedIp: `192.0.2.${vmid - 90}`, mine: true, ...extra });
const many = [
  ...Array.from({ length: 18 }, (_, i) => vm(101 + i, `web-${i + 1}`, { cpu: i / 100 })),
  vm(130, 'db-01', { status: 'stopped' }), vm(131, 'dns-01', { type: 'lxc', problems: [{ kind: 'disk', urgent: true, percent: 97 }] }),
];

async function open(page, vms, answer = () => ({ status: 200, json: { ok: true } })) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api', '');
    if (request.method() === 'POST') { sent.push([path, request.postDataJSON()]); return route.fulfill(answer(path)); }
    if (path === '/auth/me') return route.fulfill({ json: { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, canProvision: true, permissions: {} } });
    return route.fulfill({ json: path === '/vms' ? vms : [] });
  });
  await page.goto('/dashboard');
  return sent;
}
const firstNames = async (page, n) => (await page.getByRole('table').getByRole('link').allTextContents()).slice(0, n);

test('many VMs are a list that can be sorted and filtered', async ({ page }) => {
  await open(page, many);
  const table = page.getByRole('table', { name: 'VMs' });
  await expect(table.getByRole('row')).toHaveCount(21);
  await expect(table.getByRole('row', { name: /dns-01/ })).toContainText('Disk 97% full');
  expect(await firstNames(page, 4)).toEqual(['db-01', 'dns-01', 'web-1', 'web-2']);
  await page.getByRole('button', { name: 'CPU' }).click();
  await page.getByRole('button', { name: 'CPU' }).click();
  expect(await firstNames(page, 2)).toEqual(['web-18', 'web-17']);
  await page.getByRole('button', { name: 'Not running' }).click();
  expect(await firstNames(page, 9)).toEqual(['db-01']);
  await page.getByRole('searchbox', { name: 'Search VMs' }).fill('nothing like this');
  await page.getByRole('button', { name: 'Show all VMs' }).click();
  await expect(table.getByRole('row')).toHaveCount(21);
});

test('several VMs are shut down together, and the one that refuses is named', async ({ page }) => {
  const sent = await open(page, many, (path) => (path.includes('/102/') ? { status: 409, json: { error: 'The VM is locked' } } : { status: 200, json: { ok: true } }));
  for (const name of ['web-1', 'web-2', 'web-3']) await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  const bar = page.getByRole('group', { name: 'Selected VMs' });
  await expect(bar).toContainText('3 selected');
  await expect(bar).toBeInViewport();
  // A filter leaves out what it hides.
  await page.getByRole('searchbox', { name: 'Search VMs' }).fill('web-3');
  await expect(bar).toContainText('1 selected');
  await page.getByRole('searchbox', { name: 'Search VMs' }).fill('');

  await bar.getByRole('button', { name: 'Shut down' }).click();
  const question = page.getByRole('dialog', { name: 'Shut down 3 VMs' });
  await expect(question).toContainText('web-1, web-2 and web-3');
  expect(sent).toEqual([]);
  await question.getByRole('button', { name: 'Shut down' }).click();
  await expect(page.getByRole('alert')).toContainText('1 of 3 did not work');
  await expect(page.getByRole('alert')).toContainText('web-2: The VM is locked');
  await expect(page.getByText('Shutting down 2 VMs.')).toBeVisible();
  await expect(bar).toHaveCount(0);
  expect(sent.map(([path, body]) => [path, body.action])).toEqual([101, 102, 103].map((id) => [`/vms/1~pve/${id}/action`, 'shutdown']));
});

test('a single VM has its doors under it, and can be started without a question', async ({ page }) => {
  const sent = await open(page, [vm(130, 'db-01', { status: 'stopped' })]);
  await expect(page.getByRole('link', { name: 'Open console' })).toHaveAttribute('href', '/vm/1~pve/130/console');
  await page.getByRole('checkbox', { name: 'Select db-01' }).check();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText('Starting db-01.')).toBeVisible();
  expect(sent).toEqual([['/vms/1~pve/130/action', { action: 'start' }]]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the whole card leads to the VM, and nothing is wider than the screen', async ({ page }) => {
    await open(page, many.slice(0, 2));
    await page.getByRole('article').first().click({ position: { x: 200, y: 90 } });
    await expect(page).toHaveURL(/\/vm\/1~pve\/101$/);
    await open(page, many);
    await expect(page.getByRole('table')).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole('checkbox', { name: 'Select db-01' }).tap();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeInViewport();
  });
});
