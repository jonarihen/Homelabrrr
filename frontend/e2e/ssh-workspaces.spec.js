import { test, expect } from '@playwright/test';

const identity = 'e'.repeat(64);
const entry = (id, name) => ({
  id, identity, selected: name ? 1 : 0, tabs: [{ kind: 'shell' }, ...(name ? [{ kind: 'tmux', name }] : [])],
});
const vm = (id, name, status = 'running') => ({ id, name, vmid: 100 + id, hostName: 'Lab cluster', nodeRef: id + '~pve' + id, status });
const hosts = [vm(1, 'api-01'), vm(2, 'db-01'), vm(3, 'web-01'), vm(4, 'build-runner', 'stopped'), { ...vm(5, 'media-01'), id: null }];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const saved = (page) => expect(page.getByRole('status').getByText('Saved', { exact: true })).toBeVisible();

async function setup(page, options = {}) {
  const seen = { saves: [], connects: [], sockets: [], closed: 0, messages: [], projects: [] };
  if (options.servers) {
    seen.projects.push({ id: 8, name: 'Storefront', revision: 1, layout: { servers: options.servers, active: 1 } });
  }
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (data) => route.fulfill({ json: data });
    if (path === '/api/auth/me') return json({ id: 7, username: 'operator', isAdmin: !!options.admin, permissions: {}, twoFactorEnabled: true });
    if (path === '/api/admin/readiness') return json({ checks: [], summary: { ok: 0, warn: 0, missing: 0, total: 0 } });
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
    if (path === '/api/sftp/connect') {
      seen.files = req.postDataJSON();
      return json({ token: 'files' });
    }
    if (path === '/api/sftp/ls') return json({ entries: [], path: '/' });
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
    socket.onClose(() => { seen.closed += 1; });
    socket.onMessage((raw) => {
      const msg = JSON.parse(raw);
      seen.messages.push(msg);
      if (msg.type === 'tmux') {
        if (options.exitDuringRestore && msg.action === 'list') send({ type: 'closed', ch: 'main' });
        const created = msg.action === 'create' ? '$20' : undefined;
        if (created) sessions.push({ id: created, name: msg.name });
        send({ type: 'tmux', id: msg.id, installed: true, sessions, created, panes: msg.action === 'layout' ? options.panes : undefined });
      }
      if (msg.type === 'close') send({ type: 'closed', ch: msg.ch });
      if (msg.type === 'open') send({ type: 'opened', ch: msg.ch });
    });
    if (options.failConnection) return send({ type: 'error', error: 'Connection failed' });
    send({ type: 'status', status: 'connected' });
    send({ type: 'opened', ch: 'main' });
  });
  await page.goto(options.servers ? '/ssh/8' : '/ssh');
  return seen;
}

test('build a workspace, keep servers open, autosave, reload and start again from the preset', async ({ page }) => {
  const seen = await setup(page, { delay: 75 });
  await page.getByLabel('Search my VMs').fill('db-');
  await expect(button(page, 'Open api-01')).toHaveCount(0);
  await page.getByRole('button', { name: /New workspace/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Storefront');
  await button(page, 'Create workspace').click();
  await button(page, 'Open api-01').click();
  await page.getByRole('button', { name: /^tmux/ }).click();
  await page.getByRole('button', { name: /^deploy/ }).click();
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'My VMs').click();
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
  await button(page, 'My VMs').click();
  await button(page, 'Open web-01').click();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  await expect.poll(() => seen.projects[0].layout.servers[2]?.identity).toBe(identity);
  await saved(page);
  await page.reload();
  await expect(button(page, 'web-01, Connected')).toBeVisible();
  expect(seen.connects).toHaveLength(4);
  await button(page, 'Close workspace').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close workspace' }).click();
  await button(page, 'From preset: Storefront').click();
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
  await button(page, 'My VMs').click();
  options.directory = [];
  await button(page, 'Refresh').click();
  await expect(page.getByText('You have no VMs yet')).toBeVisible();
  await button(page, 'Unavailable #1, Unavailable').click();
  await expect(page.getByText(/This VM is not available/)).toBeVisible();
  await expect(page.getByText(/api-01|192\.0\.2\./)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/This VM is not available/)).toBeVisible();
  expect(seen.connects).toHaveLength(1);
});

test('missing sessions stay in place until the user chooses to create them', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'expired'), entry(4), entry(22)] });
  await expect(page.getByText(/was not found on this VM/)).toBeVisible();
  expect(seen.messages.some((m) => m.action === 'create' || m.type === 'open')).toBe(false);
  await button(page, 'Create new session').click();
  await expect.poll(() => seen.messages.find((m) => m.type === 'open')?.session).toBe('$20');
  await button(page, 'build-runner, Off').click();
  await expect(page.getByText('build-runner is off.')).toBeVisible();
  await button(page, 'Unavailable #22, Unavailable').click();
  await expect(page.getByText(/This VM is not available/)).toBeVisible();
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

test('a server added in another browser tab joins, and the shells here go on', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1)] });
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await saved(page);
  const [project] = seen.projects;
  project.layout = { active: 2, servers: [...project.layout.servers, entry(2)] };
  project.revision += 1;
  await button(page, 'New shell on this connection').click();
  await expect(button(page, 'db-01, Not connected')).toBeVisible();
  await saved(page);
  await expect(tab(page, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  expect(project.layout.servers.map((server) => [server.id, server.tabs.length])).toEqual([[1, 2], [2, 1]]);
  expect(project.layout.active).toBe(1);
  expect([seen.sockets.length, seen.closed]).toEqual([1, 0]);
});

test('Back to the list of workspaces asks before it closes the shells', async ({ page }) => {
  const seen = await setup(page);
  await button(page, 'Open api-01').click();
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await saved(page);
  await page.evaluate(() => window.history.back());
  const question = page.getByRole('dialog', { name: 'Close workspace?' });
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  expect(seen.closed).toBe(0);
  await page.evaluate(() => window.history.back());
  await question.getByRole('button', { name: 'Close workspace' }).click();
  await expect(page.getByRole('heading', { name: 'SSH Workspaces' })).toBeVisible();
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
  await button(page, 'Close api-01').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close console' }).click();
  await expect.poll(() => seen.projects[0].layout.servers).toEqual([]);
  expect(seen.messages.some((m) => m.action === 'kill')).toBe(false);
  await saved(page);
  await button(page, 'Close workspace').click();
  await button(page, 'Delete Storefront').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Storefront')).toHaveCount(0);
  expect(seen.projects).toHaveLength(0);
});

test('split view keeps both connections, persists the focused pane and shows just that pane on a phone', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'deploy'), entry(2, 'logs'), entry(3)] });
  const api = page.getByRole('region', { name: 'api-01' });
  const db = page.getByRole('region', { name: 'db-01' });
  await expect(tab(api, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'Split view').click();
  await page.getByRole('option', { name: /db-01/ }).click();
  await expect(tab(db, 'logs')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(api, 'deploy')).toBeVisible();
  expect(seen.connects).toHaveLength(2);
  await expect(db.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /deploy/ }).click();
  await expect(api.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  await expect(button(page, 'api-01, Connected')).toHaveAttribute('aria-pressed', 'true');
  await tab(api, 'Shell').click();
  await expect.poll(() => seen.projects[0].layout.active).toBe(1);
  await expect.poll(() => seen.projects[0].layout.split).toEqual([1, 2]);
  await expect(api.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  await button(page, 'Save preset').click();
  await expect.poll(() => seen.projects[0].preset?.split).toEqual([1, 2]);
  await button(page, 'web-01, Not connected').click();
  await expect.poll(() => seen.projects[0].layout.split).toEqual([3, 2]);
  await expect(tab(db, 'logs')).toBeVisible();
  await button(page, 'api-01, Connected').click();
  await expect.poll(() => seen.projects[0].layout.split).toEqual([1, 2]);
  expect(seen.connects).toHaveLength(3);
  await saved(page);
  await page.reload();
  await expect(tab(api, 'Shell')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(db, 'logs')).toHaveAttribute('aria-selected', 'true');
  await page.setViewportSize({ width: 375, height: 760 });
  await expect(db).toBeHidden();
  await expect(tab(api, 'Shell')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1320, height: 800 });
  await expect(tab(db, 'logs')).toBeVisible();
  await button(page, 'Single view').click();
  await expect(db).toBeHidden();
  await expect.poll(() => seen.projects[0].layout.split).toBeUndefined();
  expect(seen.connects).toHaveLength(5);
  await saved(page);
  await button(page, 'Close workspace').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close workspace' }).click();
  await page.setViewportSize({ width: 375, height: 760 });
  await button(page, 'From preset: Storefront').click();
  await expect(tab(api, 'Shell')).toBeVisible();
  await button(page, 'VMs, api-01').click();
  await expect(button(page, 'db-01, Not connected')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Close api-01' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close console' }).click();
  await expect.poll(() => seen.projects[0].layout.active).toBeNull();
  await expect(page.getByRole('heading', { name: 'My VMs' })).toBeVisible();
  expect(seen.connects).toHaveLength(6);
});

test('the divider of a split is dragged, moved by keys and reset, and the sides trade places', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1), entry(2)] });
  const api = page.getByRole('region', { name: 'api-01' });
  const db = page.getByRole('region', { name: 'db-01' });
  const divider = page.getByRole('separator', { name: /Divider/ });
  const width = async (pane) => (await pane.boundingBox()).width;
  const share = async () => { const [left, right] = [await width(api), await width(db)]; return Math.round((left / (left + right)) * 100); };
  const savedRatio = () => seen.projects[0].layout.ratio;
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await expect(divider).toHaveCount(0);
  await button(page, 'Split view').click();
  await page.getByRole('option', { name: /db-01/ }).click();
  await expect(db.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  expect(await share()).toBe(50);

  const box = await divider.boundingBox();
  const main = await page.locator('main').boundingBox();
  await page.mouse.move(box.x, 400);
  await page.mouse.down();
  await page.mouse.move(main.x + main.width * 0.3, 420, { steps: 6 });
  expect(await share()).toBe(30);
  expect(savedRatio()).toBeUndefined(); // on the way, nothing is saved
  await page.mouse.up();
  await expect.poll(savedRatio).toBe(30);
  await expect(db.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  // The terminal tells its server about the new size.
  await expect.poll(() => seen.messages.filter((msg) => msg.type === 'resize').length).toBeGreaterThan(2);

  await divider.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(savedRatio).toBe(32);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '20');
  await page.keyboard.press('End');
  await expect.poll(savedRatio).toBe(80);

  // Each server takes its width along.
  await button(page, 'Swap sides').click();
  await expect.poll(() => seen.projects[0].layout.split).toEqual([2, 1]);
  expect(savedRatio()).toBe(20);
  expect((await db.boundingBox()).x).toBeLessThan((await api.boundingBox()).x);
  await saved(page);
  await page.reload();
  await expect(divider).toHaveAttribute('aria-valuenow', '20');
  await divider.dblclick();
  await expect.poll(savedRatio).toBeUndefined();
  expect(await share()).toBe(50);
});

test('splitting, shells, Files and copying need no mouse, and the shell hears none of it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const seen = await setup(page, { servers: [entry(1), entry(2)] });
  const typing = page.locator('.xterm-helper-textarea:focus');
  const api = page.getByRole('region', { name: 'api-01' });
  await expect(typing).toHaveCount(1);
  await page.keyboard.press('Alt+Shift+N');
  await expect(tab(page, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await expect(tab(page, 'Shell')).toHaveAttribute('aria-selected', 'true');

  seen.sockets[0].send({ type: 'data', ch: 'main', data: Buffer.from('ops@api-01:~$ uptime\r\nup 3 days\r\nops@api-01:~$ ').toString('base64') });
  await expect(page.locator('.xterm-rows').first()).toContainText('up 3 days');
  await page.keyboard.press('Alt+Shift+C');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('up 3 days');

  await page.keyboard.press('Alt+Shift+F');
  await expect(button(page, 'Files')).toHaveAttribute('aria-pressed', 'true');
  await expect(typing).toHaveCount(0);
  await page.keyboard.press('Alt+Shift+F');
  await expect(typing).toHaveCount(1);

  await page.keyboard.press('Alt+Shift+S');
  await page.getByRole('combobox').press('Enter');
  await expect.poll(() => seen.projects[0].layout.split).toEqual([1, 2]);
  await page.keyboard.press('Alt+Shift+X');
  await expect.poll(() => seen.projects[0].layout.split).toEqual([2, 1]);
  await page.keyboard.press('Alt+Shift+S');
  await expect(api).toBeHidden();
  await expect.poll(() => seen.projects[0].layout.split).toBeUndefined();
  expect(seen.messages.filter((msg) => msg.type === 'data')).toEqual([]);

  await button(page, 'Workspace shortcuts').click();
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  for (const keys of ['Alt + Shift + N', 'Alt + Shift + S', 'Ctrl + Shift + F', 'Ctrl + K']) await expect(list.getByText(keys, { exact: true })).toBeVisible();
});

test('server and tab dragging stays in its own group and preserves the login shell', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'deploy'), entry(2, 'logs')] });
  const api = page.getByRole('region', { name: 'api-01' });
  const db = page.getByRole('region', { name: 'db-01' });
  const order = () => seen.projects[0].layout.servers.map((s) => s.id);
  const apiTabs = () => seen.projects[0].layout.servers.find((s) => s.id === 1).tabs;
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await button(page, 'api-01, Connected').dragTo(button(page, 'db-01, Not connected'));
  await expect.poll(order).toEqual([2, 1]);
  await button(page, 'api-01, Connected').press('Alt+Shift+ArrowUp');
  await expect.poll(order).toEqual([1, 2]);
  await button(page, 'Split view').click();
  await page.getByRole('option', { name: /db-01/ }).click();
  await expect(tab(db, 'logs')).toHaveAttribute('aria-selected', 'true');
  await tab(api, 'deploy').dragTo(tab(db, 'Shell'));
  await expect(tab(db, 'deploy')).toHaveCount(0);
  await expect(tab(api, 'logs')).toHaveCount(0);
  await button(api, 'New shell on this connection').click();
  await tab(api, 'Shell 2').dragTo(tab(api, 'Shell'));
  await expect.poll(() => apiTabs()[0]?.number).toBe(2);
  await tab(api, 'deploy').press('Alt+Shift+ArrowLeft');
  await expect.poll(() => apiTabs()[1]?.name).toBe('deploy');
  await saved(page);
  await page.reload();
  await expect(api.getByRole('tab')).toHaveText(['Shell 2', 'deploy', 'Shell']);
  await expect(tab(api, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  await expect(db.getByRole('tab')).toHaveText(['Shell', 'logs']);
});

test('quick switch finds labels and tabs and shortcuts never reach the shell', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'deploy'), entry(2, 'logs'), entry(99, 'hidden')] });
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'Label and colour of api-01').click();
  await page.getByLabel('Label', { exact: true }).fill('Production');
  await button(page, 'Red').click();
  await button(page, 'Save').click();
  await button(page, 'New shell on this connection').click();
  await expect.poll(() => seen.projects[0].layout.servers[0].tabs.length).toBe(3);
  expect(seen.projects[0].layout.servers[0]).toMatchObject({ label: 'Production', color: '#f87171' });
  await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Find a VM or terminal' });
  await expect(search).toBeFocused();
  await expect(page.getByRole('option', { name: /hidden|Unavailable/ })).toHaveCount(0);
  await search.fill('logs');
  await search.press('Enter');
  await expect(tab(page, 'logs')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await expect(tab(page, 'Shell')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+ArrowUp');
  await expect(tab(page, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+k');
  await search.fill('Production');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(tab(page, 'Shell')).toHaveAttribute('aria-selected', 'true');
  expect(seen.messages.filter((msg) => msg.type === 'data')).toEqual([]);
  await saved(page);
  await page.reload();
  await expect(page.getByText('Production', { exact: true })).toBeVisible();
});

test('background output marks the specific tab and server without saving activity', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'deploy'), entry(2)] });
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'db-01, Not connected').click();
  await expect(button(page, 'db-01, Connected')).toBeVisible();
  await saved(page);
  const count = seen.saves.length;
  for (let i = 0; i < 10; i++) seen.sockets[0].send({ type: 'data', ch: 'main', data: 'aGVsbG8=' });
  const api = button(page, 'api-01, Connected');
  await expect(api).toHaveAccessibleDescription('New output');
  expect(seen.saves).toHaveLength(count);
  await api.click();
  await expect(tab(page, 'Shell')).toHaveAccessibleDescription('New output');
  await tab(page, 'Shell').click();
  await expect(api).not.toHaveAttribute('aria-description');
  await expect(tab(page, 'Shell')).not.toHaveAttribute('aria-description');
});

test('the clock in tmux is no new output, a line above it is', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'deploy')] });
  await expect.poll(() => seen.messages.find((m) => m.type === 'open')).toBeTruthy();
  const { ch } = seen.messages.find((m) => m.type === 'open');
  const print = (text) => seen.sockets[0].send({ type: 'data', ch, data: Buffer.from(text).toString('base64') });
  const clock = (time) => print(`\x1b7\x1b[999;1H\x1b[30;42m[deploy] 0:bash*   "web" ${time}\x1b[0m\x1b8`);
  const deploy = tab(page, 'deploy');
  await expect(deploy).toHaveAttribute('aria-selected', 'true');
  print('\x1b[?1049h\x1b[H\x1b[2J\r\nops@web-01:~$ ');
  clock('10:00');
  await expect(page.locator('.xterm-rows:visible')).toContainText('10:00');
  await tab(page, 'Shell').click();
  await page.waitForTimeout(1600); // what comes right after attaching does not count
  clock('10:01');
  clock('10:02');
  await page.waitForTimeout(300);
  await expect(deploy).not.toHaveAttribute('aria-description');
  print('\r\nbuild finished\r\n');
  await expect(deploy).toHaveAccessibleDescription('New output');
});

test('with the tmux status line on top, only the line there is no output', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'deploy')], panes: [{ left: 0, top: 1, right: 79, bottom: 999 }] });
  await expect.poll(() => seen.messages.find((m) => m.type === 'open')).toBeTruthy();
  const { ch } = seen.messages.find((m) => m.type === 'open');
  const print = (text) => seen.sockets[0].send({ type: 'data', ch, data: Buffer.from(text).toString('base64') });
  const deploy = tab(page, 'deploy');
  await expect(deploy).toHaveAttribute('aria-selected', 'true');
  print('\x1b[?1049h\x1b[H\x1b[2Jweb 10:00');
  await expect(page.locator('.xterm-rows:visible')).toContainText('10:00');
  await expect.poll(() => seen.messages.some((m) => m.action === 'layout')).toBe(true);
  await tab(page, 'Shell').click();
  await page.waitForTimeout(1600); // what comes right after attaching does not count
  print('\x1b[Hweb 10:01');
  print('\x1b[Hweb 10:02');
  await page.waitForTimeout(300);
  await expect(deploy).not.toHaveAttribute('aria-description');
  print('\x1b[999;1H40%');
  await expect(deploy).toHaveAccessibleDescription('New output');
});

test('after a reload, a shell that was open before says that it is a new one', async ({ page }) => {
  const seen = await setup(page, { servers: [{ id: 1, selected: 0, tabs: [{ kind: 'shell' }] }] });
  const rows = page.locator('.xterm-rows:visible');
  const note = 'new shell, the one from before has ended';
  const prompt = (i) => seen.sockets[i].send({ type: 'data', ch: 'main', data: Buffer.from('ops@api-01:~$ ').toString('base64') });
  await expect(tab(page, 'Shell')).toBeVisible();
  prompt(0);
  await expect(rows).toContainText('ops@api-01');
  await expect(rows).not.toContainText(note);
  await expect.poll(() => seen.projects[0].layout.servers[0].identity).toBe(identity);
  await saved(page);
  await page.reload();
  await expect.poll(() => seen.sockets.length).toBe(2);
  prompt(1);
  await expect(rows).toContainText('ops@api-01');
  await expect(rows.locator('> div').first()).toContainText(note);
  // One opened now takes nobody's place.
  await button(page, 'New shell on this connection').click();
  await expect(tab(page, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  await expect(rows).not.toContainText(note);
});

test('closing a tab from Files or after disconnection updates the saved layout', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'logs')] });
  await expect(tab(page, 'logs')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'New shell on this connection').click();
  await tab(page, 'logs').click();
  await button(page, 'Files').click();
  await expect(button(page, 'Files')).toHaveAttribute('aria-pressed', 'true');
  expect(seen.files.workspaceServer).toBe(1);
  await button(page, 'Close Shell 2').click();
  await expect.poll(() => seen.projects[0].layout.servers[0].tabs.length).toBe(2);
  expect(seen.projects[0].layout.servers[0].selected).toBe(1);
  await button(page, 'Files').click();
  seen.sockets[0].socket.close();
  await expect(button(page, 'Reconnect')).toBeVisible();
  await button(page, 'Detach from logs').click();
  await expect.poll(() => seen.projects[0].layout.servers[0].tabs).toEqual([{ kind: 'shell' }]);
  await saved(page);
  await page.reload();
  await expect(tab(page, 'Shell')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'logs')).toHaveCount(0);
});

test('keyboard focus cannot stay on the old shell while another pane has a missing session', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1), entry(2, 'missing')] });
  const api = page.getByRole('region', { name: 'api-01' });
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await button(page, 'Split view').click();
  await page.getByRole('option', { name: /db-01/ }).click();
  await expect(page.getByText(/was not found on this VM/)).toBeVisible();
  await button(page, 'api-01, Connected').click();
  await expect(api.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  await page.keyboard.press('Control+Shift+ArrowDown');
  await expect(button(page, 'db-01, Connected')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.type('sentinel');
  expect(seen.messages.filter((msg) => msg.type === 'data')).toEqual([]);

  await button(api, 'Search the output (Ctrl+Shift+F)').click();
  const search = api.getByRole('textbox', { name: 'Search the output' });
  await expect(search).toBeFocused();
  await button(page, 'db-01, Connected').click();
  await search.click();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(search).toBeFocused();
});

test('quick switch and keyboard navigation select the right session after the login shell exits', async ({ page }) => {
  const server = entry(1, 'deploy');
  server.tabs.push({ kind: 'tmux', name: 'logs' });
  const seen = await setup(page, { servers: [server], exitDuringRestore: true });
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => seen.projects[0].layout.servers[0].tabs.length).toBe(2);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option', { name: /Shell/ })).toHaveCount(0);
  await page.getByRole('option', { name: /logs/ }).click();
  await expect(tab(page, 'logs')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+ArrowRight');
  await expect(tab(page, 'deploy')).toHaveAttribute('aria-selected', 'true');
});

test('a failed reconnect allows edits to the last verified layout', async ({ page }) => {
  const options = { servers: [entry(1, 'logs')] };
  const seen = await setup(page, options);
  await expect(tab(page, 'logs')).toHaveAttribute('aria-selected', 'true');
  options.failConnection = true;
  seen.sockets[0].socket.close();
  await button(page, 'Reconnect').click();
  await expect(page.getByText('Connection failed', { exact: true })).toBeVisible();
  await button(page, 'Detach from logs').click();
  await expect.poll(() => seen.projects[0].layout.servers[0].tabs).toEqual([{ kind: 'shell' }]);
});

test('a failed connection with a different login keeps the original saved tmux tabs', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1, 'logs')], identity: 'a'.repeat(64), failConnection: true });
  await expect(button(page, 'Reconnect')).toBeVisible();
  await saved(page);
  expect(seen.saves).toHaveLength(0);
  expect(seen.projects[0].layout.servers).toEqual([entry(1, 'logs')]);
});

test('minimizing keeps both panes live while browsing home and a VM without capturing shortcuts', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1), entry(2, 'logs')] });
  const guest = { ...hosts[2], node: 'pve3', type: 'qemu', cpu: 0.1, maxcpu: 2, mem: 2 ** 30, maxmem: 2 ** 32, uptime: 1800 };
  await page.route('**/api/vms', (route) => route.fulfill({ json: [guest] }));
  await page.route('**/api/vms/3~pve3/103/status', (route) => route.fulfill({ json: guest }));
  const api = page.getByRole('region', { name: 'api-01' });
  const db = page.getByRole('region', { name: 'db-01' });
  const restore = page.getByRole('button', { name: /Restore workspace Storefront/i });
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await button(page, 'Split view').click();
  await page.getByRole('option', { name: /db-01/ }).click();
  await expect(tab(db, 'logs')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => seen.projects[0].layout.split).toEqual([1, 2]);
  await saved(page);
  // The terminal keeps processing output, but only visible shells may write to the clipboard via OSC 52.
  await page.evaluate(() => {
    window.copied = [];
    navigator.clipboard.writeText = async (value) => window.copied.push(value);
  });
  const print = (text) => {
    const output = '\x1b]52;c;' + Buffer.from(text).toString('base64') + '\x07' + text + '\r\n';
    seen.sockets[0].send({ type: 'data', ch: 'main', data: Buffer.from(output).toString('base64') });
  };
  print('before minimize');
  await expect(api.locator('.xterm-rows')).toContainText('before minimize');

  await button(page, 'Minimize workspace').click();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(restore).toBeVisible();
  await expect(api).toBeHidden();
  await page.keyboard.press('Control+Shift+ArrowUp');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('sentinel');
  await expect(page.getByRole('combobox', { name: 'Find a VM or terminal', includeHidden: true })).toHaveCount(0);
  // Outside the workspace the shortcut searches the portal, which can bring the workspace back.
  await expect(page.getByRole('combobox', { name: 'Search the portal' })).toHaveValue('sentinel');
  await page.getByRole('combobox', { name: 'Search the portal' }).fill('restore');
  await expect(page.getByRole('option', { name: /Restore workspace Storefront/ })).toBeVisible();
  await page.keyboard.press('Escape');
  print('while minimized');
  await expect(restore).toHaveAccessibleDescription('New output');
  await page.getByRole('link', { name: /^web-01/ }).click();
  await expect(page).toHaveURL(/\/vm\/3~pve3\/103$/);
  await expect(page.getByRole('navigation', { name: 'VM sections' })).toBeVisible();
  await expect(restore).toHaveAccessibleDescription('New output');
  await restore.click();
  await expect(page).toHaveURL(/\/ssh\/8$/);
  await expect(api.locator('.xterm-rows')).toContainText('before minimize');
  await expect(api.locator('.xterm-rows')).toContainText('while minimized');
  expect(await page.evaluate(() => window.copied)).toEqual(['before minimize']);
  await expect(tab(db, 'logs')).toHaveAttribute('aria-selected', 'true');
  await expect(db.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  await expect(button(page, 'db-01, Connected')).toHaveAttribute('aria-pressed', 'true');
  expect(seen.messages.filter((msg) => msg.type === 'data')).toEqual([]);
  expect(seen.closed).toBe(0);
  expect(seen.connects).toHaveLength(2);
  expect(seen.sockets).toHaveLength(2);

  await button(page, 'Minimize workspace').click();
  await expect(page).toHaveURL(/\/vm\/3~pve3\/103$/);
  await expect(restore).not.toHaveAttribute('aria-description');
  await restore.click();
  await button(page, 'Close workspace').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close workspace' }).click();
  await expect(page).toHaveURL(/\/ssh$/);
  await expect.poll(() => seen.closed).toBe(2);
  await expect(restore).toHaveCount(0);
});

test('the portal is searched from quick switch, and the workspace stays connected', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1)] });
  await page.route('**/api/search', (route) => route.fulfill({ json: { vms: [{ node: '2~pve2', vmid: 102, name: 'db-01', type: 'qemu', status: 'running', addresses: [], mine: true, canOperate: true }], websites: [] } }));
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Find a VM or terminal' }).fill('db-01');
  await button(page, 'Search the portal instead').click();
  const search = page.getByRole('combobox', { name: 'Search the portal' });
  await expect(search).toHaveValue('db-01');
  // Nothing here opens a second console or the list that would close this workspace.
  await expect(page.getByRole('option')).toHaveText([/^db-01/]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(1);

  await page.keyboard.press('Control+k');
  await button(page, 'Search the portal instead').click();
  await search.fill('db-01');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/vm\/2~pve2\/102$/);
  await expect(button(page, 'Restore workspace Storefront')).toBeVisible();
  expect(seen.closed).toBe(0);
  expect(seen.messages.filter((msg) => msg.type === 'data')).toEqual([]);
});

test('restoring an admin workspace drops a VM unassigned while minimized', async ({ page }) => {
  const options = { admin: true, servers: [entry(1)], directory: [hosts[0]] };
  const seen = await setup(page, options);
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await button(page, 'Minimize workspace').click();
  await expect(page).toHaveURL(/\/welcome$/);
  options.directory = [];
  await page.route('**/api/ssh/workspaces/servers', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.getByRole('button', { name: /Restore workspace Storefront/i }).click();
  await expect(page.getByText('Could not check which VMs you may use.')).toBeVisible();
  await expect(button(page, 'api-01, Connected')).toBeHidden();
  await expect(page.locator('.xterm:visible')).toHaveCount(0);
  await button(page, 'Try again').click();
  await expect(page.getByText(/This VM is not available/)).toBeVisible();
  await expect.poll(() => seen.closed).toBe(1);
  expect(seen.connects).toHaveLength(1);
});

test('Back to a former minimize destination keeps the changes in a reopened workspace', async ({ page }) => {
  const options = { servers: [entry(1)] };
  const seen = await setup(page, options);
  await button(page, 'Minimize workspace').click();
  await button(page, 'Restore workspace Storefront').click();
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await button(page, 'Close workspace').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close workspace' }).click();
  await expect(page.getByRole('heading', { name: 'SSH workspaces' })).toBeVisible();
  await expect.poll(() => seen.closed).toBe(1);
  await page.goBack();
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  expect(seen.connects).toHaveLength(2);
  options.conflict = true;
  await button(page, 'New shell on this connection').click();
  await expect(page.getByText('Changed elsewhere')).toBeVisible();
  await page.evaluate(() => window.history.back());
  await button(page, 'Restore workspace Storefront').click();
  await expect(tab(page, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Changed elsewhere')).toBeVisible();
  expect(seen.closed).toBe(1);
});

test('minimize preserves unsaved layout edits and closing still asks before discarding them', async ({ page }) => {
  const seen = await setup(page, { servers: [entry(1)], conflict: true });
  await expect(button(page, 'api-01, Connected')).toBeVisible();
  await button(page, 'New shell on this connection').click();
  await expect(page.getByText('Changed elsewhere')).toBeVisible();
  await button(page, 'Minimize workspace').click();
  const restore = button(page, 'Restore workspace Storefront');
  await expect(restore).toHaveAccessibleDescription('Layout not saved');
  await restore.click();
  await expect(tab(page, 'Shell 2')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'Close workspace').click();
  await button(page, 'Discard').click();
  await expect.poll(() => seen.closed).toBe(1);
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(restore).toHaveCount(0);
  expect(seen.connects).toHaveLength(1);
});

test('logging out with a minimized workspace disconnects SSH and removes the terminal', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  const seen = await setup(page, { servers: [entry(1)] });
  await expect(page.getByRole('status').filter({ hasText: 'Connected' })).toHaveCount(1);
  await button(page, 'More actions').click();
  await page.getByRole('menuitem', { name: 'Minimize workspace' }).click();
  await expect(page.getByRole('button', { name: /Restore workspace Storefront/i })).toBeInViewport();
  await button(page, 'Open navigation').click();
  await button(page, 'Sign out').click();
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(() => seen.closed).toBe(1);
  await expect(page.locator('.xterm')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Restore workspace/i })).toHaveCount(0);
});
