import { test, expect } from '@playwright/test';

const target = (over) => ({
  node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', status: 'running', type: 'qemu', ip: '192.0.2.21', ipSource: 'dhcp_reservation',
  vlanTag: 10, vlanName: 'servers', dstInterface: 'lab-root1', vlanInterface: 'vlan10', eligible: true, overridable: false, blocked: null, ...over,
});
const db = target({ vmid: 102, name: 'db-01', ip: '192.0.2.22' });

// `targets` by firewall.
async function openPage(page, path, targets, permissions = { canManagePortForwards: true }) {
  const seen = { created: [], ports: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const fw = url.pathname.match(/\/admin\/firewalls\/(\d)\//)?.[1];
    const json = (value) => route.fulfill({ json: value });
    if (url.pathname === '/api/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions });
    if (url.pathname === '/api/admin/firewalls') return json(Object.keys(targets).map((id) => ({ id: Number(id), name: `edge-${id}`, external_ip: `203.0.113.${id}` })));
    if (url.pathname.endsWith('/vm-targets')) return json({ targets: targets[fw] });
    if (url.pathname.endsWith('/free-port')) {
      const port = Number(url.searchParams.get('port'));
      seen.ports.push(`${url.searchParams.get('protocol')}/${port}`);
      return json({ port: port === 22 ? 2222 : port });
    }
    if (url.pathname.endsWith('/vips') && request.method() === 'POST') { seen.created.push({ fw, ...request.postDataJSON() }); return json({ ok: true }); }
    return json([]);
  });
  await page.goto(path);
  return seen;
}

test('coming from a VM, it is chosen on the firewall that can publish it, with a free outside port', async ({ page }) => {
  const notHere = target({ eligible: false, blocked: { code: 'vlan_not_synced', short: 'network not on this firewall', message: 'The network servers is not on this firewall yet.', action: 'Ask.', href: null } });
  const seen = await openPage(page, `/admin/port-forwarding?vm=${encodeURIComponent('2~pve/101')}`, { 1: [notHere, db], 2: [target(), db] });
  const form = page.getByRole('dialog', { name: 'New port forward' });
  await expect(form.getByLabel('VM', { exact: true })).toHaveValue('2~pve/101');
  await expect(page.getByLabel('Firewall', { exact: true })).toHaveValue('2');
  const outside = form.getByLabel('Port from outside');
  await expect(outside).toHaveValue('2222');
  await expect(form.getByText('from DHCP reservation')).toBeVisible();
  await expect(form).toContainText('203.0.113.2:2222 will lead to port 22 of web-01');

  // Another service, another suggestion; but never over what somebody typed.
  await form.getByLabel('Service').selectOption('HTTPS');
  await expect(outside).toHaveValue('443');
  await outside.fill('9443');
  await form.getByLabel('Service').selectOption('HTTP');
  await expect.poll(() => seen.ports).toEqual(['tcp/22', 'tcp/443']);
  await expect(outside).toHaveValue('9443');
  await form.getByRole('button', { name: 'Create port forward' }).click();
  await expect.poll(() => seen.created).toHaveLength(1);
  expect(seen.created[0]).toMatchObject({ fw: '2', node: '2~pve', vmid: 101, extPort: 9443, mappedPort: 80, name: 'web-01 - HTTP' });
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/port-forwarding$/); // asked for once: the next one starts empty
});

test('a port that is taken, and one of a kind of its own', async ({ page }) => {
  const seen = await openPage(page, '/admin/port-forwarding', { 1: [target(), db] });
  await page.route('**/api/admin/firewalls/1/vips', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [{ name: 'other', protocol: 'tcp', extport: 2222, mappedip: '192.0.2.9', mappedport: 22, managed: false }] }) : route.fallback()));
  await page.reload();
  await expect(page.getByRole('row', { name: /other/ })).toContainText('made on the firewall');
  await expect(page.getByRole('row', { name: /other/ }).getByRole('button')).toHaveCount(0);
  await page.getByRole('button', { name: 'New port forward' }).click();
  const form = page.getByRole('dialog', { name: 'New port forward' });
  await form.getByLabel('VM', { exact: true }).selectOption('2~pve/102');
  await form.getByLabel('Port from outside').fill('2222');
  await expect(form.getByRole('alert')).toHaveText('“other” uses this port already.');
  await form.getByRole('button', { name: 'Create port forward' }).click();
  await expect(form).toContainText('Still missing: a port that is free.');
  await form.getByLabel('Service').selectOption('Custom');
  await form.getByLabel('Protocol').selectOption('udp');
  await form.getByLabel('Port in the VM').fill('19132');
  await expect(form.getByLabel('Name')).toHaveValue('db-01 - Custom 19132/udp');
  await form.getByLabel('Port from outside').fill('19132');
  await form.getByRole('button', { name: 'Create port forward' }).click();
  await expect.poll(() => seen.created).toMatchObject([{ vmid: 102, protocol: 'udp', extPort: 19132, mappedPort: 19132 }]);
});

test('a VM that cannot be published says why, and leads to where that is solved', async ({ page }) => {
  const blocked = { code: 'no_ip', short: 'no IP recorded', message: 'The portal does not know a confirmed address for this VM yet.', action: "Reserve an address for it on the VM's Networking tab.", href: '/vm/2~pve/101/networking' };
  await openPage(page, `/admin/port-forwarding?vm=${encodeURIComponent('2~pve/101')}`, { 1: [target({ ip: '', eligible: false, blocked }), db] });
  await expect(page.getByRole('alert')).toContainText(/web-01 cannot get a port forward yet.*The portal does not know a confirmed address/);
  await expect(page.getByRole('link', { name: blocked.action })).toHaveAttribute('href', '/vm/2~pve/101/networking');
});
