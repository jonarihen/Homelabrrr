import { test, expect } from '@playwright/test';

// The SSH button of a VM: into the workspace, where the console can be minimized.
const guest = (id, name) => ({ id, name, vmid: 100 + id, hostName: 'Lab cluster', node: `pve${id}`, nodeRef: `1~pve${id}`, status: 'running', type: 'qemu', uptime: 900, assigned: true });
const web = guest(1, 'web-01');
const db = guest(2, 'db-01');
const project = (id, name, servers) => ({ id, name, revision: 1, layout: { active: servers[0], servers: servers.map((server) => ({ id: server, identity: null, selected: 0, tabs: [{ kind: 'shell' }] })) } });

async function setup(page, { directory = [web, db], projects = [], locked = false, unknown = [], vms = [web, db] } = {}) {
  const seen = { projects, connects: [], opened: 0, closed: 0, sftp: 0, unknown: new Set(unknown), saved: [] };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace('/api', '');
    const json = (data, status = 200) => route.fulfill({ status, json: data });
    if (path === '/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path === '/ssh/workspaces/servers') return json(directory.map((vm) => ({ ...vm, id: seen.unknown.has(vm.id) ? null : vm.id })));
    if (path === '/ssh/workspaces') {
      if (method === 'GET') return json(seen.projects);
      const made = { ...request.postDataJSON(), id: 8 + seen.projects.length, revision: 1 };
      seen.projects = [made, ...seen.projects];
      return json(made, 201);
    }
    if (path.startsWith('/ssh/workspaces/')) {
      const saved = seen.projects.find((item) => item.id === Number(path.split('/').pop()));
      Object.assign(saved, { layout: request.postDataJSON().layout, revision: saved.revision + 1 });
      return json(saved);
    }
    if (path === '/preferences/console') return json({});
    if (path === '/ssh/keys') return json([{ id: 5, name: 'laptop', encrypted: locked }]);
    if (path.startsWith('/ssh/config/')) {
      const id = Number(path.match(/pve(\d)/)[1]);
      if (path.endsWith('/scan-fingerprint')) return json({ hostFingerprint: 'SHA256:demo' });
      if (method === 'PUT') { seen.saved.push(request.postDataJSON()); seen.unknown.delete(id); return json({ ok: true }); }
      return json(seen.unknown.has(id) ? null : { host: '192.0.2.10', port: 22, username: 'ops', hostFingerprint: 'SHA256:demo', complete: true, keyId: 5 });
    }
    if (path === '/ssh/connect') { seen.connects.push(request.postDataJSON()); return json({ token: `token-${seen.connects.length}`, identity: 'e'.repeat(64) }); }
    if (path === '/sftp/connect') { seen.sftp += 1; return json({ token: 'files' }); }
    if (path === '/sftp/ls') return json({ entries: [], path: '/' });
    const status = vms.find((vm) => path === `/vms/${vm.nodeRef}/${vm.vmid}/status`);
    if (status) return json(status);
    return json([]);
  });
  await page.routeWebSocket('**/api/ssh', (socket) => {
    seen.opened += 1;
    socket.onClose(() => { seen.closed += 1; });
    socket.onMessage((raw) => { const msg = JSON.parse(raw); if (msg.type === 'tmux') socket.send(JSON.stringify({ type: 'tmux', id: msg.id, installed: false, sessions: [] })); });
    socket.send(JSON.stringify({ type: 'status', status: 'connected' }));
    socket.send(JSON.stringify({ type: 'opened', ch: 'main' }));
  });
  return seen;
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const vmPage = (vm) => `/vm/${vm.nodeRef}/${vm.vmid}`;

test('the SSH button opens a workspace that stays connected, and the next VM joins it', async ({ page }) => {
  const seen = await setup(page);
  await page.route('**/api/vms', (route) => route.fulfill({ json: [web, db] }));
  await page.goto(vmPage(web));
  await button(page, 'SSH').click();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  await expect(page).toHaveURL(/\/ssh\/8$/);
  expect(seen.projects).toHaveLength(1);

  // Back to the page it was opened from, and from there to another VM.
  await button(page, 'Minimize workspace').click();
  await expect(page).toHaveURL(new RegExp(`${vmPage(web)}$`));
  await page.getByRole('link', { name: 'My VMs' }).click();
  await page.getByRole('link', { name: 'db-01' }).click();
  await button(page, 'SSH').click();
  await expect(button(page, 'db-01, Connected')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  expect(seen.projects).toHaveLength(1);
  expect(seen.projects[0].layout.servers.map((server) => server.id)).toEqual([1, 2]);
  expect([seen.opened, seen.closed]).toEqual([2, 0]);
  await button(page, 'Minimize workspace').click();
  await expect(page).toHaveURL(new RegExp(`${vmPage(db)}$`));

  // The same VM again is the same console.
  await button(page, 'SSH').click();
  await expect(button(page, 'db-01, Connected')).toBeVisible();
  expect(seen.opened).toBe(2);
});

test('Files opens in the same workspace, also for a server that is connected there', async ({ page }) => {
  const seen = await setup(page);
  await page.goto(vmPage(web));
  await button(page, 'Files').click();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  await expect(button(page, 'Files')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Files').click();
  await button(page, 'Minimize workspace').click();
  await expect(page.getByRole('navigation', { name: 'VM sections' })).toBeVisible();
  await button(page, 'Files').click();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  await expect(button(page, 'Files')).toHaveAttribute('aria-pressed', 'true');
  expect([seen.opened, seen.sftp]).toEqual([1, 1]);
});

test('without a minimized workspace the last one takes the server, and a reload does not ask again', async ({ page }) => {
  const seen = await setup(page, { projects: [project(9, 'Storefront', [2]), project(3, 'Old', [1])] });
  await page.goto(vmPage(web));
  await button(page, 'SSH').click();
  await expect(page).toHaveURL(/\/ssh\/9$/);
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  // The other server of that workspace is not connected by the way.
  await expect(button(page, 'db-01, On demand')).toBeVisible();
  await page.getByRole('button', { name: /Close server/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close server' }).click();
  await expect.poll(() => seen.projects[0].layout.servers.map((server) => server.id)).toEqual([2]);
  await page.reload();
  await expect(button(page, 'db-01, On demand')).toBeVisible();
  await expect(button(page, 'web-01, Connected')).toHaveCount(0);
});

test('the first visit asks for the sign-in once, also with a passphrase', async ({ page }) => {
  const seen = await setup(page, { unknown: [1], locked: true });
  await page.goto(vmPage(web));
  await button(page, 'SSH').click();
  await page.getByLabel('Address').fill('192.0.2.10');
  await page.getByLabel('Key passphrase').fill('correct horse');
  await button(page, 'Connect').click();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  expect(seen.saved).toHaveLength(1);
  expect(seen.connects).toEqual([{ node: '1~pve1', vmid: 101, keyId: 5, passphrase: 'correct horse', workspaceServer: 1 }]);
  expect(JSON.stringify(seen.projects)).not.toContain('correct horse');
});

test('signing in to a new server leaves the minimized workspace connected behind it', async ({ page }) => {
  const seen = await setup(page, { unknown: [2] });
  await page.route('**/api/vms', (route) => route.fulfill({ json: [web, db] }));
  await page.goto(vmPage(web));
  await button(page, 'SSH').click();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  await button(page, 'Minimize workspace').click();
  await page.getByRole('link', { name: 'My VMs' }).click();
  await page.getByRole('link', { name: 'db-01' }).click();
  await button(page, 'SSH').click();
  const address = page.getByLabel('Address');
  await expect(address).toBeVisible();
  // Thinking better of it changes nothing.
  await button(page, 'Back').click();
  await expect(page).toHaveURL(new RegExp(`${vmPage(db)}$`));
  await button(page, 'SSH').click();
  await address.fill('192.0.2.11');
  await button(page, 'Connect').click();
  await expect(button(page, 'db-01, Connected')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  expect([seen.opened, seen.closed, seen.projects.length]).toEqual([2, 0, 1]);
});

test('a VM that is no longer assigned opens the plain console', async ({ page }) => {
  const seen = await setup(page, { directory: [db] });
  await page.goto(vmPage(web));
  await button(page, 'SSH').click();
  await expect(page).toHaveURL(/\/ssh\/1~pve1\/101$/);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  expect(seen.connects[0].workspaceServer).toBeUndefined();
  expect(seen.projects).toHaveLength(0);
});

test('a VM of somebody else keeps its window', async ({ page }) => {
  const seen = await setup(page, { vms: [{ ...web, assigned: false }] });
  await page.goto(vmPage(web));
  await button(page, 'SSH').click();
  await expect(page.getByRole('group', { name: /Move SSH — web-01/ })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${vmPage(web)}$`));
  expect(seen.projects).toHaveLength(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
  test('Back goes to the VM and keeps the console', async ({ page }) => {
    const seen = await setup(page);
    await page.goto(vmPage(web));
    await button(page, 'SSH').tap();
    await expect(button(page, 'Servers, web-01')).toBeVisible();
    await expect.poll(() => seen.opened).toBe(1);
    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(new RegExp(`${vmPage(web)}$`));
    await page.getByRole('button', { name: /Restore workspace Quick access/ }).tap();
    await expect(button(page, 'Servers, web-01')).toBeVisible();
    expect([seen.opened, seen.closed]).toEqual([1, 0]);
  });
});
