import { test, expect } from '@playwright/test';

// On a phone the name of a row is out of sight by the time its delete button
// is not, so every question has to say what goes. Mocked API only.
test.use({ viewport: { width: 390, height: 780 } });

const admin = { id: 1, username: 'owner', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };
const user = { id: 5, username: 'maja', is_admin: false, role_id: null, role_name: null, vm_count: 2, created_at: '2026-01-01T00:00:00Z' };
const vm = { vmid: 104, name: 'web-01', node: 'pve1', nodeRef: '1~pve1', hostId: 1, type: 'qemu', status: 'running', assignment: { id: 9, user_id: 5, username: 'maja' } };

const cases = [
  {
    path: '/admin/users', mocks: { '/admin/users': [user], '/admin/roles': { roles: [], permissionKeys: [] }, '/admin/user-usage': {} },
    button: (page) => page.getByRole('row', { name: /maja/ }).getByRole('button', { name: 'Delete' }),
    title: 'Delete maja?', request: '/admin/users/5',
  },
  {
    path: '/admin/assignments', mocks: { '/admin/vms': [vm], '/admin/tag-sync/status': {} },
    button: (page) => page.getByRole('button', { name: 'Unassign' }),
    title: 'Take web-01 away from maja?', text: 'VM 104 on pve1', request: '/admin/assignments/9',
  },
  {
    path: '/admin/firewalls', mocks: { '/admin/firewalls': [{ id: 3, name: 'edge-fw', host: '192.0.2.1', port: 443 }], '/admin/firewalls/3/status': { online: true } },
    button: (page) => page.getByRole('button', { name: 'Delete firewall edge-fw' }),
    title: 'Delete edge-fw?', request: '/admin/firewalls/3',
  },
  {
    path: '/admin/hosts', mocks: { '/admin/pve-hosts': [{ id: 1, name: 'rack-a', host: 'pve.example.com', port: 8006, verify_tls: true }], '/admin/pve-hosts/1/status': { online: true, nodes: [] }, '/admin/pve-hosts/1/dependencies': { total: 0, dependencies: [] } },
    button: (page) => page.getByRole('button', { name: 'Delete host rack-a' }),
    title: 'Delete rack-a?', request: '/admin/pve-hosts/1',
  },
  {
    path: '/admin/websites', mocks: { '/websites/servers': [{ id: 2, name: 'caddy-01', apiUrl: 'https://caddy.example.com' }], '/websites/servers/2/status': { online: true } },
    button: (page) => page.getByRole('button', { name: 'Delete caddy-01' }),
    title: 'Delete caddy-01?', request: '/websites/servers/2',
  },
  {
    path: '/admin/websites', mocks: { '/websites/admin/sites': [{ id: 7, domain: 'wiki.example.com', status: 'live', upstreams: [], steps: [] }] },
    button: (page) => page.getByRole('row', { name: /wiki\.example\.com/ }).getByRole('button', { name: 'Delete' }),
    title: 'Delete wiki.example.com?', request: '/websites/admin/sites/7',
  },
  {
    path: '/admin/vlans', mocks: {
      '/admin/vlans': [{ id: 4, name: 'lab', tag: 1020, mode: 'managed', userCount: 0, firewallSync: [{ firewallId: 3, firewallName: 'edge-fw', interfaceName: 'vlan1020' }] }],
      '/admin/firewalls': [{ id: 3, name: 'edge-fw', vlan_range_start: 1001, vlan_range_end: 1999 }],
    },
    open: (page) => page.getByRole('row', { name: /lab/ }).getByRole('button', { name: /^Sync/ }).click({ timeout: 15_000 }),
    button: (page) => page.getByRole('dialog', { name: /Firewall Sync/ }).getByRole('button', { name: 'Remove' }),
    title: 'Remove lab from edge-fw?', text: 'VLAN 1020', request: '/admin/vlans/4/sync/3',
  },
  {
    path: '/account', mocks: { '/auth/passkeys': [{ id: 'k1', name: 'Phone', createdAt: '2026-05-04T00:00:00Z' }], '/auth/recovery-codes': { remaining: 3 } },
    button: (page) => page.getByRole('listitem').filter({ hasText: 'Phone' }).getByRole('button', { name: 'Remove' }),
    title: 'Remove the passkey Phone?', request: '/auth/passkeys/k1',
  },
];

for (const { path, mocks, open, button, title, text, request } of cases) {
  test(`${title} (${path})`, async ({ page }) => {
    const deleted = [];
    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url()).pathname.replace(/^\/api/, '');
      if (route.request().method() === 'DELETE') deleted.push(url);
      return route.fulfill({ json: mocks[url] ?? [] });
    });
    await page.route('**/api/auth/me', (route) => route.fulfill({ json: admin }));
    await page.goto(path);
    if (open) await open(page);
    await button(page).click({ timeout: 15_000 });
    const question = page.getByRole('dialog', { name: title });
    await expect(question).toBeVisible();
    if (text) await expect(question).toContainText(text);
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    expect(deleted).toEqual([]);

    await button(page).click();
    await question.getByRole('button', { name: /^(Delete|Unassign|Remove)/ }).click();
    await expect.poll(() => deleted).toEqual([request]);
  });
}
