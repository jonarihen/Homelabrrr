import { test, expect } from '@playwright/test';

const base = '/vm/2~pve/101';
const scope = {
  firewallId: 1, firewallName: 'edge', interfaceName: 'vlan10', subnet: '10.0.0.0/24', gateway: '10.0.0.1', rangeStart: '10.0.0.20', rangeEnd: '10.0.0.99',
  reservation: null, currentLease: { ip: '10.0.0.21', hostname: 'web-01' }, effectiveIp: '10.0.0.21',
};
const card = (name, extra) => ({ name, model: 'virtio', bridge: 'vmbr0', mac: `BC:24:11:00:00:0${name.at(-1)}`, ...extra });

const forwards = { addresses: ['10.0.0.21'], complete: true, publicIps: [], portForwards: [{ name: 'web', protocol: 'tcp', externalIp: '203.0.113.10', externalPort: 8443, targetIp: '10.0.0.21', targetPort: 443 }], websites: [{ id: 1, domain: 'app.example.com', status: 'live', targetIp: '10.0.0.21', targetPort: 80 }] };

async function openVm(page, path = '', { status = 'running', permissions = {}, vm = {}, exposure = forwards } = {}) {
  const seen = { actions: [], reservations: [], vlans: [], tickets: 0, status };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname;
    const json = (value) => route.fulfill({ json: value });
    if (at === '/api/auth/me') return json({ id: 7, username: 'operator', isAdmin: false, twoFactorEnabled: true, permissions });
    if (at.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', type: 'qemu', status: seen.status, cpu: 0.12, maxcpu: 4, mem: 2 ** 30, maxmem: 4 * 2 ** 30, uptime: 3600, ...vm });
    if (at.endsWith('/action')) {
      const { action } = request.postDataJSON();
      seen.actions.push(action);
      seen.status = action === 'start' || action === 'reboot' ? 'running' : 'stopped';
      return json({ ok: true });
    }
    if (at.endsWith('/config') && at.includes('/vms/')) return json({ boot: 'order=scsi0', scsi0: 'local-lvm:vm-101-disk-0,size=32G', ide2: 'none,media=cdrom', net0: 'virtio=BC:24:11:00:00:00,bridge=vmbr0,tag=10', net1: 'virtio=BC:24:11:00:00:01,bridge=vmbr0,tag=20' });
    if (at.includes('/ssh/config/')) return json({ host: '10.0.0.21', port: 22, username: 'ubuntu', hostFingerprint: 'SHA256:known' });
    if (at.endsWith('/ip-management')) return json({ interfaces: [card('net0', { vlanTag: 10, vlan: { name: 'servers' }, status: 'managed', dhcpScopes: [scope] }), card('net1', { vlanTag: 20, status: 'unsynced', message: 'This VLAN is not synced to a firewall.' })] });
    if (at.endsWith('/reservation')) { seen.reservations.push(request.postDataJSON()); return json({ ok: true, sshConfigHost: '10.0.0.30' }); }
    if (at.endsWith('/exposure')) return json(exposure);
    if (at.endsWith('/my-vlans')) return json([{ id: 1, tag: 10, name: 'servers' }, { id: 2, tag: 20, name: 'lab' }]);
    if (at.endsWith('/vlan')) { seen.vlans.push(request.postDataJSON()); return json({ ok: true }); }
    if (at.endsWith('/vnc-ticket')) { seen.tickets += 1; return route.fulfill({ status: 503, json: { error: 'Test console offline' } }); }
    if (at.endsWith('/schedule')) return json({ schedule: null });
    return json([]);
  });
  await page.goto(base + path);
  return seen;
}
const tabs = (page) => page.getByRole('navigation', { name: 'VM sections' });
const tab = (page, name) => tabs(page).getByRole('link', { name, exact: true });

test('every tab has its own address, and Back returns to the one before', async ({ page }) => {
  await openVm(page);
  await expect(tab(page, 'Overview')).toHaveAttribute('aria-current', 'page');
  await tab(page, 'Networking').click();
  await expect(page).toHaveURL(new RegExp(`${base}/networking$`));
  await expect(page.getByRole('heading', { name: 'Interfaces' })).toBeVisible();
  await tab(page, 'Power').click();
  await expect(page.getByRole('heading', { name: 'Automatic' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Interfaces' })).toBeVisible();
  await page.reload();
  await expect(tab(page, 'Networking')).toHaveAttribute('aria-current', 'page');
});

test('links to a section of the old page, and unknown tabs, still lead somewhere', async ({ page }) => {
  await openVm(page, '#vm-snapshots');
  await expect(page).toHaveURL(new RegExp(`${base}/backups$`));
  await expect(page.getByRole('heading', { name: 'Snapshots' })).toBeVisible();
  await page.goto(`${base}/nonsense`);
  await expect(page).toHaveURL(new RegExp(`${base}$`));
  await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
});

test('the networking tab shows each card and reserves an address', async ({ page }) => {
  const seen = await openVm(page, '/networking');
  await expect(page.getByText('servers, tag 10')).toBeVisible();
  await expect(page.getByText('This VLAN is not synced to a firewall.')).toBeVisible();
  await expect(page.getByText('203.0.113.10:8443/tcp → 10.0.0.21:443')).toBeVisible();
  await expect(page.getByRole('link', { name: 'app.example.com' })).toHaveAttribute('href', 'https://app.example.com');
  // Without the permission there is no way to the firewall page.
  await expect(page.getByRole('link', { name: 'New port forward' })).toHaveCount(0);

  await page.getByLabel('Reserved address').fill('10.0.0.30');
  await page.getByRole('button', { name: 'Reserve address' }).click();
  await expect(page.getByLabel('Address', { exact: true })).toHaveValue('10.0.0.30');
  expect(seen.reservations).toEqual([{ firewallId: 1, ip: '10.0.0.30', description: '' }]);
});

test('the page only says that nothing leads to the VM when the portal can tell', async ({ page }) => {
  const nothing = { addresses: ['10.0.0.21'], portForwards: [], websites: [], publicIps: [], complete: true };
  const reachable = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Reachable from outside' }) });
  for (const [exposure, text] of [
    [nothing, 'Nothing in the portal leads to this VM from outside.'],
    [{ ...nothing, complete: false }, /Nothing that you can see.*ask an administrator/],
    [{ ...nothing, addresses: [], complete: false }, /does not know the address of this VM yet/],
    [{ ...forwards, complete: false }, /There may be more that you cannot see/],
  ]) {
    await page.goto('about:blank');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await openVm(page, '/networking', { exposure });
    await expect(reachable.getByText(text)).toBeVisible();
    await expect(reachable.getByText('Nothing in the portal')).toHaveCount(exposure === nothing ? 1 : 0);
  }
});

test('the VLAN is changed on the card it was asked for', async ({ page }) => {
  const seen = await openVm(page, '/networking');
  await page.getByRole('button', { name: 'Change network' }).nth(1).click();
  await expect(page.getByRole('radio', { name: /lab/ })).toBeChecked();
  await page.getByRole('radio', { name: /servers/ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect.poll(() => seen.vlans).toEqual([{ netInterface: 'net1', vlanTag: 10 }]);
});

test('the console opens only when looked at, and stays open behind other tabs', async ({ page }) => {
  const seen = await openVm(page);
  await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
  expect(seen.tickets).toBe(0);
  await tab(page, 'Console').click();
  await expect(page.getByText('Test console offline')).toBeVisible();
  const asked = seen.tickets;
  await tab(page, 'Power').click();
  await expect(page.getByText('Test console offline')).toBeHidden();
  await tab(page, 'Console').click();
  await expect(page.getByText('Test console offline')).toBeVisible();
  expect(seen.tickets).toBe(asked);
});

test('SSH and VNC open directly in their own browser tab from any tab of the page', async ({ page, context }) => {
  await context.route('**/api/**', (route) => route.fulfill({ json: {} }));
  await openVm(page, '/power');
  for (const kind of ['SSH', 'VNC']) {
    const popup = context.waitForEvent('page');
    await page.getByRole('link', { name: `Open ${kind} in a new tab` }).click();
    const opened = await popup;
    await expect(opened).toHaveURL(new RegExp(`/${kind.toLowerCase()}/2~pve/101\\?name=web-01$`));
    await opened.close();
  }
  await expect(page).toHaveURL(new RegExp(`${base}/power$`));
});

test('the console has an address for SSH and for VNC, and keeps the choice', async ({ page }) => {
  await openVm(page, '/console/ssh');
  const kind = (name) => page.getByRole('group', { name: 'Kind of console' }).getByRole('button', { name });
  await expect(kind('SSH')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page, 'Console')).toHaveAttribute('aria-current', 'page');
  await kind('VNC').click();
  await expect(page).toHaveURL(new RegExp(`${base}/console/vnc$`));
  await kind('SSH').click();
  await expect(page).toHaveURL(new RegExp(`${base}/console/ssh$`));
  await page.reload();
  await expect(kind('SSH')).toHaveAttribute('aria-pressed', 'true');
  // Also after a look at another tab.
  await tab(page, 'Power').click();
  await tab(page, 'Console').click();
  await expect(kind('SSH')).toHaveAttribute('aria-pressed', 'true');
});

test('a stopped VM offers a start instead of a console or graphs', async ({ page }) => {
  const seen = await openVm(page, '/console', { status: 'stopped' });
  await expect(page.getByText(/nothing to connect to/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'VNC', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Start VM' }).click();
  await expect.poll(() => seen.actions).toEqual(['start']);
  await expect(page.getByText('Test console offline')).toBeVisible();
});

test('the Power menu works by keyboard, and stays on screen on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const seen = await openVm(page);
  const power = page.getByRole('button', { name: 'Power', exact: true });
  await power.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Reboot' })).toBeFocused();
  const box = await page.getByRole('menu').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await page.keyboard.press('Escape');
  await expect(power).toBeFocused();
  expect(seen.actions).toEqual([]);

  for (const path of ['', '/console', '/networking', '/backups', '/power', '/settings']) {
    await page.goto(base + path);
    await expect(tabs(page).locator('[aria-current=page]')).toBeInViewport();
    expect(await page.evaluate(() => document.querySelector('main').scrollWidth), path).toBeLessThanOrEqual(375);
  }
});

test('settings say what is missing, and hide what the user may not do', async ({ page }) => {
  await openVm(page, '/settings', { vm: { canDelete: false } });
  await expect(page.getByRole('button', { name: 'Change hardware' })).toHaveCount(0);
  await expect(page.getByText(/needs a permission that your account does not have/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask for it' })).toBeVisible();
  await expect(page.getByText('This VM is not assigned to you')).toBeVisible();
  await expect(page.getByText('4 vCPU, 4.00 GB')).toBeVisible();
  await expect(page.getByText('ide2')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete VM' })).toHaveCount(0);
});

test('the owner grows a disk without the hardware right, and is told what it does not do', async ({ page }) => {
  await openVm(page, '/settings', { vm: { canDelete: true, canGrowDisk: true } });
  const sizes = [];
  await page.route('**/api/provision/quota', (route) => route.fulfill({ json: { usage: { cores: 4, memoryGb: 4, diskGb: 32 }, limits: { maxCores: null, maxMemoryGb: null, maxStorageGb: 100 } } }));
  await page.route('**/resize-disk', (route) => {
    sizes.push(route.request().postDataJSON());
    return sizes.length === 1 ? route.fulfill({ status: 403, json: { error: 'Storage quota exceeded: 32/100 GB allocated, request needs 168 GB more' } }) : route.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Grow disk scsi0' }).click();
  const dialog = page.getByRole('dialog', { name: 'Grow disk scsi0 of web-01' });
  await expect(dialog.getByText('It has 32 GB now. Your storage quota has 68 GB left.')).toBeVisible();
  await expect(dialog.getByText(/cannot be undone/)).toBeVisible();
  await expect(dialog.getByText(/not the file system on it/)).toBeVisible();
  await dialog.getByLabel('New size in GB').fill('200');
  await dialog.getByRole('button', { name: 'Grow disk' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Storage quota exceeded');
  // Smaller is not possible at all.
  await dialog.getByLabel('New size in GB').fill('16');
  await dialog.getByRole('button', { name: 'Grow disk' }).click();
  expect(sizes).toHaveLength(1);
  await dialog.getByLabel('New size in GB').fill('64');
  await dialog.getByRole('button', { name: 'Grow disk' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('scsi0 of web-01 now has 64 GB.')).toBeVisible();
  expect(sizes.at(-1)).toEqual({ disk: 'scsi0', size: '64G' });
});
