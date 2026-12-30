import { test, expect } from '@playwright/test';

const identity = 'e'.repeat(64);
const entry = (id, name) => ({
  id, identity, selected: name ? 1 : 0, tabs: [{ kind: 'shell' }, ...(name ? [{ kind: 'tmux', name }] : [])],
});
const vm = (id, name, status = 'running') => ({ id, name, vmid: 100 + id, hostName: 'Lab cluster', nodeRef: id + '~pve' + id, status });
const hosts = [vm(1, 'api-01'), vm(2, 'db-01'), vm(3, 'web-01'), vm(4, 'build-runner', 'stopped'), { ...vm(5, 'media-01'), id: null }];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const saved = (page) => expect(page.getByText('✓ Autosaved')).toBeVisible();

async function setup(page, options = {}) {
  const seen = { saves: [], connects: [], sockets: [], messages: [], projects: [] };
  if (options.servers) {
    seen.projects.push({ id: 8, name: 'Storefront', revision: 1, layout: { servers: options.servers, active: 1 } });
  }
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (data) => route.fulfill({ json: data });
    if (path === '/api/auth/me') return json({ id: 7, username: 'operator', isAdmin: !!options.admin, permissions: {}, twoFactorEnabled: true });
    if (path === '/api/ssh/workspaces/servers') return json(options.directory ?? hosts);
    if (path === '/api/ssh/workspaces') {
      if (req.method() === 'GET') return json(seen.projects);
      const project = { ...req.postDataJSON(), id: 8 + seen.projects.length, revision: 1 };
      seen.projects.push(project);
      return json(project);
    }
    if (path.startsWith('/api/ssh/workspaces/')) {
      const body = req.postDataJSON();
      const p = seen.projects.find((item) => item.id === Number(path.split('/').pop()));
      if (!p || p.revision !== body.revision || options.conflict) return route.fulfill({ status: 409, json: { error: 'Changed elsewhere' } });
      if (req.method() === 'DELETE') {
        seen.projects = seen.projects.filter((item) => item.id !== p.id);
        return route.fulfill({ status: 204 });
      }
      seen.saves.push(body);
      if (options.delay) await new Promise((resolve) => setTimeout(resolve, options.delay));
      p.revision += 1;
      p.layout = body.layout;
      if (body.savePreset) p.preset = body.layout;
      return json(p);
    }
    if (path === '/api/preferences/console') return json({ workspaceTmux: !!options.autoTmux });
    if (path === '/api/ssh/keys') return json([{ id: 5, name: 'Laptop', encrypted: !!options.locked }]);
    if (path.startsWith('/api/ssh/config/')) return json({ host: '192.0.2.' + path.split('/').pop(), port: 22, username: 'ops', hostFingerprint: 'SHA256:demo', complete: true, keyId: 5 });
    if (path === '/api/ssh/connect') {
      seen.connects.push(req.postDataJSON());
      return json({ token: 'token-' + seen.connects.length, identity: options.identity || identity });
    }
    return json([]);
  });
  await page.routeWebSocket('**/api/ssh', (socket) => {
    const send = (msg) => socket.send(JSON.stringify(msg));
    const sessions = (options.sessions || ['logs', 'deploy']).map((name, i) => ({ id: '$' + (i + 7), name, windows: 1, activeAt: Date.now(), command: 'bash' }));
    seen.sockets.push({ socket, send });
    socket.onMessage((raw) => {
      const msg = JSON.parse(raw);
      seen.messages.push(msg);
      if (msg.type === 'tmux') {
        const created = msg.action === 'create' ? '$20' : undefined;
        if (created) sessions.push({ id: created, name: msg.name });
        send({ type: 'tmux', id: msg.id, installed: true, sessions, created });
      }
      if (msg.type === 'close') send({ type: 'closed', ch: msg.ch });
      if (msg.type === 'open') send({ type: 'opened', ch: msg.ch });
    });
    send({ type: 'status', status: 'connected' });
    send({ type: 'opened', ch: 'main' });
  });
  await page.goto(options.servers ? '/ssh/8' : '/ssh');
  return seen;
}

test('build a workspace, keep servers open, autosave, reload and start again from the preset', async ({ page }) => {
  const seen = await setup(page, { delay: 75 });
  await page.getByLabel('Search servers').fill('db-');
  await expect(button(page, 'Open api-01')).toHaveCount(0);
  await page.getByRole('button', { name: /New workspace/ }).click();
  await page.getByLabel('Workspace name').fill('Storefront');
  await button(page, 'Create workspace').click();
  await button(page, 'Open api-01').click();
  await page.getByRole('button', { name: /^tmux/ }).click();
  await page.getByRole('button', { name: /^deploy/ }).click();
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'My servers').click();
  await button(page, 'Open db-01').click();
  await expect(tab(page, 'Shell')).toBeVisible();
  await expect(tab(page, 'deploy')).toHaveCount(0);
  await button(page, 'New shell on this connection').click();
  await button(page, 'api-01, Connected').click();
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'Shell 2')).toHaveCount(0);
  expect(seen.connects.map((r) => r.workspaceServer)).toEqual([1, 2]);
  await button(page, 'Save preset').click();
  await expect(button(page, 'Update preset')).toBeVisible();
  await button(page, 'My servers').click();
  await button(page, 'Open web-01').click();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  await expect.poll(() => seen.projects[0].layout.servers[2]?.identity).toBe(identity);
  await saved(page);
  await page.reload();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  expect(seen.connects).toHaveLength(4);
  await button(page, 'Close workspace').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close workspace' }).click();
  await button(page, 'From preset').click();
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => seen.messages.filter((m) => m.type === 'open' && m.session === '$8').length).toBe(2);
  expect(seen.projects[0].layout.servers.map((s) => s.id)).toEqual([1, 2]);
  await button(page, 'Connect all').click();
  await button(page, 'db-01, Connected').click();
  await expect(tab(page, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  expect(JSON.stringify(seen.saves)).not.toMatch(/passphrase|token-|192\.0\.2|\$8/);
});

test('a saved admin workspace cannot reconnect a server removed from My servers', async ({ page }) => {
  const options = { admin: true, servers: [entry(1), entry(2)], directory: [hosts[0]] };
  const seen = await setup(page, options);
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await expect(button(page, 'Connect all')).toHaveCount(0);
  await button(page, 'My servers').click();
  options.directory = [];
  await button(page, 'Refresh').click();
  await expect(page.getByText('No assigned servers to show.')).toBeVisible();
  await button(page, 'Unavailable #1, Unavailable').click();
  await expect(page.getByText(/Server unavailable/)).toBeVisible();
  await expect(page.getByText(/api-01|192\.0\.2\./)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/Server unavailable/)).toBeVisible();
  expect(seen.connects).toHaveLength(1);
});

test('missing sessions stay in place until the user chooses to create them', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'expired'), entry(4), entry(22)] });
  await expect(page.getByText(/was not found on this server/)).toBeVisible();
  expect(seen.messages.some((m) => m.action === 'create' || m.type === 'open')).toBe(false);
  await button(page, 'Create new session').click();
  await expect.poll(() => seen.messages.find((m) => m.type === 'open')?.session).toBe('$20');
  await button(page, 'build-runner, Stopped').click();
  await expect(page.getByText('This server is stopped.')).toBeVisible();
  await button(page, 'Unavailable #22, Unavailable').click();
  await expect(page.getByText(/Server unavailable/)).toBeVisible();
  expect(seen.connects).toHaveLength(1);
});

test('a different account or host key never silently receives a saved tmux session', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'logs')], identity: 'a'.repeat(64) });
  await expect(page.getByText(/host key or account changed/)).toBeVisible();
  await expect(tab(page, 'logs')).toHaveCount(0);
  expect(seen.messages.some((m) => m.type === 'open')).toBe(false);
});

test('a new workspace server can start in tmux, and conflicts are visible', async ({ page }) => {
  const seen = await setup(page, { autoTmux: true, conflict: true });
  await button(page, 'Open api-01').click();
  await expect(tab(page, 'workspace-8')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Changed elsewhere')).toBeVisible();
  expect(seen.messages.filter((m) => m.action === 'create')).toHaveLength(1);
});

test('a passphrase is requested on demand and never saved, also at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  const seen = await setup(page, { servers: [entry(1, 'logs')], locked: true });
  await page.getByLabel('Key passphrase').fill('only-for-this-login');
  await button(page, 'Connect').click();
  await expect(tab(page, 'logs')).toHaveAttribute('aria-selected', 'true');
  await tab(page, 'Shell').click();
  await expect.poll(() => seen.saves.at(-1)?.layout.servers[0].selected).toBe(0);
  expect(JSON.stringify(seen.saves)).not.toContain('only-for-this-login');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('reconnect uses current session IDs, and closing a server does not kill its tmux sessions', async ({ page }) => {
  const options = { servers: [entry(1, 'logs')], sessions: ['logs'] };
  const seen = await setup(page, options);
  const attached = () => seen.messages.filter((m) => m.type === 'open').map((m) => m.session);
  await expect.poll(attached).toEqual(['$7']);
  options.sessions = ['unrelated', 'logs'];
  seen.sockets[0].socket.close();
  await button(page, 'Reconnect').click();
  await expect.poll(attached).toEqual(['$7', '$8']);
  await page.getByRole('button', { name: /Close server/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close server' }).click();
  await expect.poll(() => seen.projects[0].layout.servers).toEqual([]);
  expect(seen.messages.some((m) => m.action === 'kill')).toBe(false);
  await saved(page);
  await button(page, 'Close workspace').click();
  await button(page, 'Delete').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Storefront')).toHaveCount(0);
  expect(seen.projects).toHaveLength(0);
});
