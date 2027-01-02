import { test, expect } from '@playwright/test';

// Creating a VM, against a mocked API.
const image = (id, name) => ({ id, name, node: 'pve1', nodeRef: '1~pve1', storage: 'local', size: 620 * 2 ** 20 });
const quota = { usage: { cores: 16, memoryGb: 40, diskGb: 232 }, limits: { maxCores: 24, maxMemoryGb: 64, maxStorageGb: null }, lease: { defaultDays: 0 } };
const key = { id: 1, name: 'laptop', public_key: 'ssh-ed25519 AAAA' };
const step = (label, status) => ({ key: label, label, status });

async function open(page, { me = {}, answers = {}, job = () => ({}) } = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname.replace('/api', '');
    if (request.method() === 'POST') { sent.push([at, request.postDataJSON()]); return route.fulfill({ json: { id: 5, node: 'pve1', nodeRef: '1~pve1', vmid: 112 } }); }
    if (at in answers) return route.fulfill({ json: answers[at] });
    if (at === '/auth/me') return route.fulfill({ json: { id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, canProvision: true, permissions: {}, ...me } });
    if (at === '/provision/images') return route.fulfill({ json: [image(1, 'Debian 13'), image(2, 'Ubuntu 24.04')] });
    if (at === '/provision/quota') return route.fulfill({ json: quota });
    if (at === '/vms/my-vlans') return route.fulfill({ json: [{ id: 4, name: 'shop', tag: 1002 }] });
    if (at === '/ssh/keys') return route.fulfill({ json: [key] });
    if (at === '/preferences/console') return route.fulfill({ json: {} });
    if (at === '/provision/status/5') return route.fulfill({ json: { id: 5, vmid: 112, node: 'pve1', ...job() } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/provision');
  return sent;
}
const limits = (page) => page.getByRole('group', { name: 'Your limits with this VM' });
const create = (page) => page.getByRole('button', { name: 'Create VM' });

test('a VM is two choices away, and its cost is counted while it is typed', async ({ page }) => {
  const sent = await open(page, { job: () => ({ status: 'ready', steps: [step('Starting VM', 'done')] }) });
  await expect(limits(page)).toContainText('16 of 24 cores');
  await expect(limits(page)).not.toContainText('Storage'); // has no limit
  await expect(create(page)).toBeDisabled();
  await expect(page.getByText('Choose an image first.')).toBeVisible();
  await page.getByRole('radio', { name: /Debian 13/ }).check();
  await expect(limits(page)).toContainText('18 of 24 cores');
  await page.getByLabel('CPU cores').fill('9');
  await expect(page.getByText('This goes over your limit.')).toBeVisible();
  await page.getByLabel('CPU cores').fill('4');
  await expect(page.getByText('This goes over your limit.')).toHaveCount(0);

  await page.getByLabel('Name', { exact: true }).fill('My Web');
  await expect(page.getByText('It becomes my-web.')).toBeVisible();
  // Another image keeps what was typed. The only network is filled in, and the key too.
  await page.getByRole('radio', { name: /Ubuntu/ }).check();
  await expect(page.getByLabel('Network', { exact: true })).toHaveValue('1002');
  await create(page).click();
  await expect(page.getByRole('link', { name: 'Open VM' })).toHaveAttribute('href', '/vm/1~pve1/112');
  expect(sent).toEqual([['/provision/from-image', {
    imageId: 2, name: 'My Web', cores: 4, memoryGb: 2, diskGb: 20, bridge: 'vmbr0', description: '', vlanTag: '1002', start: true,
    ciUser: 'ubuntu', sshKeyIds: [1], ipMode: 'dhcp',
  }]]);
  await page.getByRole('button', { name: 'Create another VM' }).click();
  await expect(create(page)).toBeDisabled();
});

test('a failure says why, and nothing has to be typed again', async ({ page }) => {
  await open(page, { job: () => ({ status: 'error', status_detail: 'The storage is full', steps: [step('Creating VM', 'error'), step('Starting VM', 'pending')] }) });
  await page.getByRole('radio', { name: /Debian 13/ }).check();
  await page.getByLabel('Name', { exact: true }).fill('web-02');
  await create(page).click();
  await expect(page.getByRole('alert')).toContainText('The storage is full');
  await expect(page.getByRole('list', { name: 'Steps' })).toContainText('Starting VMNot started');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('web-02');
  await expect(create(page)).toBeEnabled();
});

test('without a network there is one thing to do: ask for it', async ({ page }) => {
  await open(page, { answers: { '/vms/my-vlans': [] } });
  await page.getByRole('button', { name: 'Ask for a network' }).click();
  await expect(page.getByRole('dialog', { name: 'Ask for access' }).getByLabel('Access to')).toHaveValue('network');
  await expect(create(page)).toHaveCount(0);
});

test('from scratch starts on a host that is not in maintenance', async ({ page }) => {
  const sent = await open(page, { me: { isAdmin: true }, answers: {
    '/provision/nodes': [{ node: 'pve1', nodeRef: '1~pve1' }, { node: 'pve2', nodeRef: '1~pve2' }],
    '/portal/status': { maintenance: [{ nodeRef: '1~pve1', node: 'pve1', untilLabel: '18:00' }] },
    '/provision/nodes/1~pve2/storages': [{ storage: 'local', type: 'dir', content: 'iso' }, { storage: 'tank', type: 'zfs', content: 'images' }],
    '/provision/nodes/1~pve2/networks': [{ iface: 'vmbr1' }],
    '/provision/nodes/1~pve2/isos/local': [{ volid: 'local:iso/debian-13.iso' }],
  } });
  await page.getByRole('button', { name: 'From scratch' }).click();
  await expect(page.getByLabel('Host')).toHaveValue('1~pve2');
  await expect(page.getByLabel('Storage for the disk')).toHaveValue('tank');
  await page.getByLabel('Installer (ISO)').selectOption('debian-13.iso');
  await page.getByLabel('Name', { exact: true }).fill('db-02');
  await create(page).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual(['/provision/create', {
    node: '1~pve2', name: 'db-02', cores: 2, storage: 'tank', iso: 'local:iso/debian-13.iso', bridge: 'vmbr1', ostype: 'l26', bios: 'seabios', scsihw: 'virtio-scsi-single',
    description: '', memoryGb: 2, diskSize: '20G',
  }]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the cost and the button stay in view', async ({ page }) => {
    await open(page);
    await page.getByRole('radio', { name: /Debian 13/ }).tap();
    await expect(create(page)).toBeInViewport();
    await expect(limits(page)).toBeInViewport();
    expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);
    // What is missing is scrolled to, and not under the bar.
    await create(page).tap();
    const name = page.getByLabel('Name', { exact: true });
    await expect(name).toBeFocused();
    const bar = await limits(page).boundingBox();
    const field = await name.boundingBox();
    expect(field.y + field.height).toBeLessThan(bar.y);
  });
});
