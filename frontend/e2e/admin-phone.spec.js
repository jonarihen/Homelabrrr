import { test, expect } from '@playwright/test';

// Admin pages at phone width with a mocked API only: no backend is contacted.
test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });

const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const GB = 1024 ** 3;

async function open(page, path, mocks) {
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    return route.fulfill({ json: mocks[url] ?? [] });
  });
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
  await page.goto(path);
}
// Not only on the screen but uncovered: what a finger at its middle would hit.
const reachable = (locator, { scroll = true } = {}) => locator.evaluate((el, scrollFirst) => {
  if (scrollFirst) el.scrollIntoView({ block: 'center', inline: 'nearest' });
  const box = el.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return box.left >= 0 && box.right <= window.innerWidth && (el === hit || el.contains(hit));
}, scroll);

test('a node can be drained, and its figures do not cover each other', async ({ page }) => {
  await open(page, '/admin/hosts', {
    '/admin/pve-hosts': [{ id: 1, name: 'rack-a', host: 'pve-with-a-long-name.example.com', port: 8006, token_id: 'portal@pve!web', verify_tls: true }],
    '/admin/pve-hosts/1/status': {
      online: true, version: '9.0', vmCount: 3, runningVms: 2,
      nodes: [
        { node: 'pve1', nodeRef: '1~pve1', status: 'online', cpu: 0.18, mem: 41 * GB, maxmem: 64 * GB, uptime: 3549600 },
        { node: 'pve2', nodeRef: '1~pve2', status: 'online', cpu: 0.04, mem: 12 * GB, maxmem: 64 * GB, uptime: 259200, maintenance: { id: 3, reason: 'Replacing a fan', untilLabel: '18:00' } },
      ],
    },
  });
  for (const name of ['Maintenance on pve1', 'End maintenance on pve2', 'Edit host rack-a', 'Delete host rack-a']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible({ timeout: 15_000 });
    expect(await reachable(button), name).toBe(true);
  }
  const uptime = await page.getByText('up 41d 2h').boundingBox();
  const cpu = await page.getByText('CPU', { exact: true }).first().boundingBox();
  expect(cpu.y).toBeGreaterThanOrEqual(uptime.y + uptime.height);
  await page.getByRole('button', { name: 'Maintenance on pve1' }).click();
  await expect(page.getByRole('dialog')).toContainText('pve1');
});

const vm = { vmid: 104, name: 'web-01', node: 'pve1', nodeRef: '1~pve1', hostId: 1, type: 'qemu', status: 'running', assignment: { id: 9, user_id: 5, username: 'maja' } };
const tables = [
  { path: '/admin/users', name: 'maja', button: 'Delete', mocks: { '/admin/users': [{ id: 5, username: 'maja', is_admin: false, role_name: 'Network helper', vm_count: 2, twoFactorEnabled: true, created_at: '2026-01-01T00:00:00Z' }], '/admin/roles': { roles: [], permissionKeys: [] }, '/admin/user-usage': { 5: { cores: 4, memoryGb: 8, diskGb: 96, vmCount: 2 } } } },
  { path: '/admin/assignments', name: 'web-01', button: 'Unassign', mocks: { '/admin/vms': [vm], '/admin/tag-sync/status': {} } },
  { path: '/admin/vlans', name: 'media-players', button: 'Delete', mocks: { '/admin/vlans': [{ id: 3, tag: 30, name: 'media-players', mode: 'standard', subnet: { network: '192.0.2.0/24' }, firewallSync: [{ firewallId: 1, firewallName: 'edge-fw', subnet: '192.0.2.0/24' }] }], '/admin/firewalls': [{ id: 1, name: 'edge-fw' }] } },
  { path: '/admin/roles', name: 'Network helper', button: 'Delete', mocks: { '/admin/roles': { roles: [{ id: 2, name: 'Network helper', description: 'Looks after VLANs', builtIn: false, permissions: ['can_manage_vlans'], userCount: 1 }], permissionKeys: [] } } },
  { path: '/admin/leases', name: 'web-01', button: 'Exempt', mocks: { '/admin/leases': { settings: { defaultDays: 90, graceDays: 7 }, leases: [{ vmid: 104, name: 'web-01', owner: 'maja', node: 'pve1', nodeRef: '1~pve1', renewalCount: 2, exempt: false, expiresAt: '2027-03-01T00:00:00Z', state: 'active' }] } } },
  { path: '/admin/port-forwarding', name: 'maja-web-01-http', button: 'Delete', mocks: { '/admin/firewalls': [{ id: 1, name: 'edge-fw', external_ip: '203.0.113.10' }], '/admin/firewalls/1/vips': [{ name: 'maja-web-01-http', protocol: 'tcp', extport: 8080, mappedip: '192.0.2.10', mappedport: 80, managed: true }], '/admin/firewalls/1/vm-targets': { targets: [] } } },
  { path: '/admin/templates', name: 'debian-13-genericcloud', button: 'Remove', mocks: { '/cloud-images': [{ id: 4, name: 'debian-13-genericcloud', node: '1~pve1', storage: 'local', size: GB, status: 'ready', deployTargets: [] }] } },
];
for (const { path, name, button, mocks } of tables) {
  test(`${path} keeps the name next to the buttons at the far end`, async ({ page }) => {
    await open(page, path, mocks);
    const row = page.getByRole('row', { name: new RegExp(name) });
    await expect(row).toBeVisible({ timeout: 15_000 });
    const action = row.getByRole('button', { name: button, exact: true });
    await action.evaluate((el) => { el.closest('.overflow-x-auto').scrollLeft = 9999; });
    expect(await reachable(action)).toBe(true);
    const first = row.getByRole('cell').first();
    await expect(first).toContainText(name);
    expect(await reachable(first, { scroll: false })).toBe(true); // without scrolling back to it
  });
}

test('the type and name of a workflow step can be read and changed', async ({ page }) => {
  const workflow = { id: 7, trigger: 'vlan_provision', name: 'VLAN provisioning', enabled: 1, is_default: 1, settings: {} };
  await open(page, '/admin/workflows', {
    '/admin/firewalls': [{ id: 1, name: 'edge-fw' }],
    '/workflows/catalog': { actions: [{ action: 'create_vlan', label: 'Create VLAN interface', params: [] }], triggers: [{ trigger: 'vlan_provision', label: 'VLAN provision' }], variables: {} },
    '/workflows': [workflow],
    '/workflows/7': { ...workflow, steps: [1, 2].map((n) => ({ step_key: `vlan_interface_${n}`, action: 'create_vlan', params: {}, enabled: 1 })) },
  });
  await page.getByRole('button', { name: 'Edit step 1, Create VLAN interface' }).click({ timeout: 15_000 });
  for (const label of ['Step action', 'Step key']) {
    const field = page.getByLabel(label).first();
    await expect(field).toBeVisible({ timeout: 15_000 });
    expect((await field.boundingBox()).width, label).toBeGreaterThan(250);
  }
  const down = page.getByRole('button', { name: 'Move down' }).first();
  expect(await reachable(down)).toBe(true);
  expect(await reachable(page.getByRole('button', { name: 'Remove step' }).first())).toBe(true);
  await down.click();
  // It moves as it is, open, and the keyboard with it.
  await expect(page.getByRole('button', { name: 'Close step 2, Create VLAN interface' })).toBeVisible();
  await expect(page.getByLabel('Step key')).toHaveValue('vlan_interface_1');
  await expect(page.getByRole('button', { name: 'Move up' }).nth(1)).toBeFocused();
});
