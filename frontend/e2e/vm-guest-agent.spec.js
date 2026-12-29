import { test, expect } from '@playwright/test';

const GB = 1024 ** 3;
const settings = { enabled: true, freezeFs: true, fstrim: false, type: 'virtio' };
const running = {
  state: 'running', canConfigure: true, restartRequired: false, settings,
  guest: {
    agentVersion: '9.2.0', hostname: 'web-01', users: [], os: { name: 'Ubuntu 26.04 LTS', kernel: '7.0.0-12-generic', arch: 'x86_64' },
    timezone: { zone: 'CET', offsetSeconds: 3600 },
    filesystems: [{ mountpoint: '/', device: 'sda1', type: 'ext4', usedBytes: 8 * GB, totalBytes: 32 * GB }],
    interfaces: [
      { name: 'docker0', mac: '02:42:00:00:00:01', addresses: [{ ip: '172.17.0.1', prefix: 16 }] },
      { name: 'eth0', mac: 'bc:24:11:00:00:01', addresses: [{ ip: '10.0.0.5', prefix: 24 }] },
    ],
  },
};

async function openVm(page, { agent, type = 'qemu' }) {
  const seen = { gets: 0, puts: [], actions: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, username: 'operator', isAdmin: false, twoFactorEnabled: true, permissions: {} } });
    if (path.endsWith('/status')) return route.fulfill({ json: { node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', status: 'running', type } });
    if (path.endsWith('/guest-agent')) {
      if (request.method() === 'PUT') {
        seen.puts.push(request.postDataJSON());
        return route.fulfill({ json: { ok: true, settings: seen.puts.at(-1), restartRequired: true } });
      }
      seen.gets += 1;
      return route.fulfill({ json: agent(seen) });
    }
    if (path.endsWith('/action')) { seen.actions.push(request.postDataJSON().action); return route.fulfill({ json: { ok: true } }); }
    if (path.endsWith('/config') || path.includes('/ssh/config/')) return route.fulfill({ json: {} });
    if (path.endsWith('/ip-management')) return route.fulfill({ json: { interfaces: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/vm/2~pve/101');
  return seen;
}

test('what the agent reports is shown on the VM page', async ({ page }) => {
  await openVm(page, { agent: () => running });
  const section = page.locator('#vm-guest');
  for (const text of ['Ubuntu 26.04 LTS', '7.0.0-12-generic x86_64', 'CET (UTC+1)', 'Nobody', '8.00 GB of 32.00 GB (25%)', '10.0.0.5/24']) await expect(section.getByText(text)).toBeVisible();
  await expect(section.getByText('172.17.0.1/16')).toHaveCount(0);
  await section.getByRole('button', { name: 'Show 1 container and VPN interface' }).click();
  await expect(section.getByText('172.17.0.1/16')).toBeVisible();
  // Address discovery found nothing here, so the header falls back to the agent's.
  await expect(page.getByRole('button', { name: 'Copy IP address 10.0.0.5' })).toBeVisible();
});

test('the agent is switched on from the Manage menu, then the VM rebooted', async ({ page }) => {
  const seen = await openVm(page, {
    agent: ({ puts }) => (puts.length
      ? { state: 'restart_required', canConfigure: true, restartRequired: true, settings: puts.at(-1) }
      : { state: 'disabled', canConfigure: true, restartRequired: false, settings: { ...settings, enabled: false } }),
  });
  await expect(page.locator('#vm-guest').getByText('Off', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Manage', exact: true }).click();
  await page.getByRole('menuitem', { name: /Guest agent/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Guest agent' });
  await expect(dialog.getByLabel('Use the QEMU guest agent')).toBeChecked();
  await expect(dialog.getByText(/must also be installed inside the guest/)).toBeVisible();
  await dialog.getByLabel('Trim after a disk move or migration').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText(/takes effect after a reboot from the portal/)).toBeVisible();
  expect(seen.puts).toEqual([{ ...settings, fstrim: true }]);

  await dialog.getByRole('button', { name: 'Reboot now' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => seen.actions).toEqual(['reboot']);
  await expect(page.locator('#vm-guest').getByText('Restart needed')).toBeVisible();
});

test('a silent agent explains the risk and how to install it', async ({ page }) => {
  await openVm(page, { agent: () => ({ state: 'not_responding', canConfigure: true, restartRequired: false, settings }) });
  const section = page.locator('#vm-guest');
  await expect(section.getByText(/Shutdown and Reboot can time out/)).toBeVisible();
  await section.getByRole('button', { name: 'Fedora / RHEL' }).click();
  await expect(section.getByText(/dnf install -y qemu-guest-agent/)).toBeVisible();
});

test('viewers cannot configure, and containers have no agent section', async ({ page }) => {
  await openVm(page, { agent: () => ({ ...running, canConfigure: false }) });
  await expect(page.locator('#vm-guest').getByText('Ubuntu 26.04 LTS')).toBeVisible();
  await expect(page.locator('#vm-guest').getByRole('button', { name: 'Settings' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Manage', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'VLAN' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Guest agent/ })).toHaveCount(0);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const seen = await openVm(page, { agent: () => running, type: 'lxc' });
  await expect(page.getByRole('button', { name: 'Manage', exact: true })).toBeVisible();
  await expect(page.locator('#vm-guest')).toHaveCount(0);
  expect(seen.gets).toBe(0);
});

test('an unreadable status can be retried', async ({ page }) => {
  let broken = true;
  await openVm(page, { agent: () => running });
  await page.route('**/guest-agent', (route) => (broken ? route.fulfill({ status: 502, json: { error: 'Proxmox is unreachable' } }) : route.fulfill({ json: running })));
  await page.reload();
  const section = page.locator('#vm-guest');
  await expect(section.getByRole('alert')).toContainText('Proxmox is unreachable');
  broken = false;
  await section.getByRole('button', { name: 'Refresh' }).click();
  await expect(section.getByText('Ubuntu 26.04 LTS')).toBeVisible();
  await expect(section.getByRole('alert')).toHaveCount(0);
});

test('the Manage menu stays on screen at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await openVm(page, { agent: () => running });
  await page.getByRole('button', { name: 'Manage', exact: true }).click();
  const box = await page.getByRole('menu').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(375);
});

test('the Manage menu works by keyboard and explains a missing permission', async ({ page }) => {
  await openVm(page, { agent: () => running });
  const manage = page.getByRole('button', { name: 'Manage', exact: true });
  await manage.focus();
  await page.keyboard.press('ArrowDown');
  const hardware = page.getByRole('menuitem', { name: /Hardware/ });
  await expect(hardware).toBeFocused();
  await expect(hardware).toHaveAttribute('aria-disabled', 'true');
  await expect(hardware).toContainText('Ask an admin');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'VLAN' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(manage).toBeFocused();
});
