import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';

// The path field, the editor, and sorting, filtering and selecting in the file
// browser. A small made-up server stands in for the real one.
const sha = (content) => createHash('sha256').update(content).digest('hex');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function makeServer() {
  const files = new Map(Object.entries({
    '/home/maja/notes.txt': 'one\r\ntwo\r\n', '/home/maja/.bashrc': 'alias ll="ls -l"\n', '/home/maja/logo.png': PNG,
    '/home/maja/latin1.txt': Buffer.from([0x62, 0x6c, 0xe5]), '/home/maja/app.bin': Buffer.from([1, 0, 2]), '/home/maja/deploy/release.sh': '#!/bin/sh\n',
    '/etc/hosts': '127.0.0.1 localhost\n', '/etc/hostname': 'web-01\n', '/etc/nginx/nginx.conf': 'user www-data;\n',
    '/etc/nginx/sites-available/default': 'server {\n\tlisten 80;\n}\n', '/etc/nginx/sites-enabled/default': 'server {}\n', '/srv/My photos/a.jpg': 'x',
  }).map(([path, content]) => [path, Buffer.from(content)]));
  const folders = new Set(['/', '/root']);
  const up = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
  for (const path of files.keys()) for (let at = up(path); at !== '/'; at = up(at)) folders.add(at);
  const list = (folder) => [
    ...[...folders].filter((path) => path !== '/' && up(path) === folder).map((path) => ({ name: path.split('/').pop(), type: 'directory', size: 4096, modifyTime: 1000 })),
    ...[...files].filter(([path]) => up(path) === folder).map(([path, content], i) => ({ name: path.split('/').pop(), type: 'file', size: content.length, modifyTime: 1000 * (i + 1) })),
  ];
  return { files, folders, list, up, listed: [], saves: [], deleted: [], delay: 0 };
}

async function openFiles(page, { url = '/ssh/1~pve/101', tmux = false, files = true } = {}) {
  const server = makeServer();
  const json = (route, body, status = 200) => route.fulfill({ status, json: body });
  const fail = (route, code, status, error = 'x') => json(route, { code, error }, status);
  await page.route('**/api/**', (route) => json(route, route.request().url().endsWith('/config') ? {} : []));
  await page.route('**/api/auth/me', (route) => json(route, { id: 11, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} }));
  await page.route('**/api/vms/1~pve/101/status', (route) => json(route, { name: 'web-01', vmid: 101, node: 'pve', nodeRef: '1~pve', status: 'running' }));
  await page.route('**/api/ssh/keys', (route) => json(route, [{ id: 1, name: 'laptop', encrypted: false }]));
  await page.route('**/api/ssh/config/1~pve/101', (route) => json(route, { host: '192.0.2.10', port: 22, username: 'maja', hostFingerprint: 'SHA256:test', keyId: 1, complete: true }));
  await page.route('**/api/ssh/connect', (route) => json(route, { token: 'ssh', identity: 'x' }));
  await page.routeWebSocket('**/api/ssh', (socket) => {
    server.socket = socket;
    const say = (message) => socket.send(JSON.stringify(message));
    say({ type: 'status', status: 'connected', resume: 'r' });
    say({ type: 'opened', ch: 'main' });
    socket.onMessage((raw) => {
      const message = JSON.parse(raw);
      if (message.type === 'open') say({ type: 'opened', ch: message.ch });
      if (message.type !== 'tmux') return;
      if (message.action === 'folder') say({ type: 'tmux', id: message.id, folder: '/etc/nginx' });
      else say({ type: 'tmux', id: message.id, installed: tmux, sessions: tmux ? [{ id: '$1', name: 'work', windows: 1, attached: 0, activeAt: 1, command: 'bash', mouse: true }] : [] });
    });
  });
  let tokens = 0;
  await page.route('**/api/sftp/connect', (route) => json(route, { token: `files-${tokens += 1}` }));
  await page.route('**/api/sftp/ls', async (route) => {
    const { path } = route.request().postDataJSON();
    server.listed.push(path);
    if (server.delay) await new Promise((resolve) => setTimeout(resolve, server.delay));
    const folder = path === '.' ? '/home/maja' : path;
    if (folder === '/root') return fail(route, 'SFTP_PERMISSION_DENIED', 403);
    if (!server.folders.has(folder)) return fail(route, 'SFTP_PATH_NOT_FOUND', 404);
    return json(route, { path: folder, entries: server.list(folder) }).catch(() => {});
  });
  await page.route('**/api/sftp/read', (route) => {
    const { path, max } = route.request().postDataJSON();
    const content = server.files.get(path);
    if (content.length > max) return fail(route, 'SFTP_FILE_TOO_LARGE', 413);
    return route.fulfill({ body: content, headers: { 'content-type': 'application/octet-stream', 'x-file-hash': sha(content) } });
  });
  await page.route('**/api/sftp/save', (route) => {
    const body = route.request().postDataBuffer().toString('latin1');
    const field = (name) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1];
    const content = Buffer.from(body.match(/name="file"; filename="file"\r\n(?:[^\r]+\r\n)*\r\n([\s\S]*)\r\n--/)[1], 'latin1');
    const path = Buffer.from(field('path'), 'latin1').toString();
    const [token, hash, replace] = ['token', 'hash', 'replace'].map(field);
    server.saves.push({ token, path, hash, replace, content: content.toString() });
    if (server.refuse?.(path)) return fail(route, 'SFTP_PERMISSION_DENIED', 500);
    const now = server.files.get(path);
    if (hash && (!now || sha(now) !== hash)) return fail(route, 'SFTP_DESTINATION_CHANGED', 409);
    if (now && !hash && replace !== '1') return fail(route, 'SFTP_DESTINATION_EXISTS', 409);
    server.files.set(path, content);
    return json(route, { ok: true, path, size: content.length, hash: sha(content) });
  });
  await page.route('**/api/sftp/delete', (route) => {
    const { path } = route.request().postDataJSON();
    server.deleted.push(path);
    if (server.folders.has(path) && server.list(path).length) return fail(route, 'SFTP_DIRECTORY_NOT_EMPTY', 409, `${path.split('/').pop()} is not empty. Delete what is in it first.`);
    server.files.delete(path);
    server.folders.delete(path);
    return json(route, { ok: true });
  });
  await page.route('**/api/sftp/download?*', (route) => route.fulfill({ contentType: 'application/octet-stream', body: server.files.get(new URL(route.request().url()).searchParams.get('path')) }));
  await page.goto(url);
  if (files) {
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await expect(page.getByRole('button', { name: 'notes.txt', exact: true })).toBeVisible();
  }
  return server;
}

const field = (page) => page.getByRole('combobox', { name: 'Path of a folder or file' });
const folder = (page) => page.getByRole('navigation', { name: 'Folder' });
const options = (page) => page.getByRole('option');
const chosen = (page) => page.getByRole('option', { selected: true });
const fileButton = (page, name) => page.getByRole('button', { name, exact: true });
const editor = (page) => page.getByRole('textbox', { name: /^Content of/ });

test.describe('the path field', () => {
  test('completes like a shell and opens with Enter, fetching each folder once', async ({ page }) => {
    const server = await openFiles(page);
    await page.keyboard.press('/');
    await expect(field(page)).toHaveValue('/');
    await page.keyboard.type('et');
    await expect(chosen(page)).toHaveText('etc');
    await page.keyboard.press('Tab');
    await expect(field(page)).toHaveValue('/etc/');
    await expect(options(page)).toHaveText(['nginx', 'hostname', 'hosts']);
    await page.keyboard.type('nginx/si');
    await expect(options(page)).toHaveText(['sites-available', 'sites-enabled']);
    // First what they share, then the chosen one.
    await page.keyboard.press('Tab');
    await expect(field(page)).toHaveValue('/etc/nginx/sites-');
    await page.keyboard.press('ArrowDown');
    await expect(chosen(page)).toHaveText('sites-enabled');
    await page.keyboard.press('Tab');
    await expect(field(page)).toHaveValue('/etc/nginx/sites-enabled/');
    await expect(options(page)).toHaveText(['default']);
    await page.keyboard.press('Enter');
    await expect(field(page)).toHaveCount(0);
    await expect(folder(page)).toContainText('sites-enabled');
    await expect(fileButton(page, 'default')).toBeVisible();
    expect(server.listed).toEqual(['.', '/', '/etc', '/etc/nginx', '/etc/nginx/sites-enabled']);
    // The list has the focus again, so the next path can be typed right away.
    await page.keyboard.press('Control+l');
    await expect(field(page)).toHaveValue('/etc/nginx/sites-enabled/');
    await page.keyboard.press('Escape');
    await expect(field(page)).toHaveCount(0);
  });

  test('typing quickly asks for the last folder only, and a slow answer changes nothing', async ({ page }) => {
    const server = await openFiles(page);
    server.delay = 400;
    await page.keyboard.press('/');
    await page.keyboard.type('etc/nginx/', { delay: 20 });
    await expect(options(page).first()).toHaveText('sites-available');
    expect(server.listed.filter((path) => path !== '.' && path !== '/')).toEqual(['/etc/nginx']);
    // On to another folder while the first is still on its way.
    await field(page).fill('/etc/');
    await page.waitForTimeout(250);
    await field(page).fill('/srv/');
    await expect(options(page)).toHaveText(['My photos']);
    await page.waitForTimeout(500);
    await expect(options(page)).toHaveText(['My photos']);
  });

  test('takes pasted paths, ~ and .. and says what does not exist', async ({ page }) => {
    await openFiles(page);
    const go = async (text) => { await page.getByRole('button', { name: 'Type a path' }).click(); await field(page).fill(text); await page.keyboard.press('Enter'); };
    await go('/srv/My photos/ ');
    await expect(folder(page)).toContainText('My photos');
    await go('~/deploy');
    await expect(fileButton(page, 'release.sh')).toBeVisible();
    await go('../..');
    await expect(fileButton(page, 'maja')).toBeVisible();
    await go('/etc//nginx/');
    await expect(fileButton(page, 'nginx.conf')).toBeVisible();

    await go('/etc/nowhere/at/all');
    await expect(page.getByRole('status').filter({ hasText: 'There is no folder /etc/nowhere/at.' })).toBeVisible();
    await expect(field(page)).toBeFocused();
    await field(page).fill('/etc/nope');
    await page.keyboard.press('Enter');
    await expect(page.getByText('There is no “nope” in /etc.')).toBeVisible();
    await field(page).fill('/root/');
    await expect(page.getByText('This login may not open /root.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(folder(page)).toContainText('nginx');
    await expect(fileButton(page, 'nginx.conf')).toBeVisible();
  });

  test('a file opens in its folder: text in the editor, anything else marked', async ({ page }) => {
    await openFiles(page);
    await page.keyboard.press('/');
    await field(page).fill('/etc/hosts');
    await page.keyboard.press('Enter');
    await expect(editor(page)).toHaveValue('127.0.0.1 localhost\n');
    await page.getByRole('button', { name: 'Close the file' }).click();
    await expect(folder(page)).toContainText('etc');
    await expect(fileButton(page, 'hosts')).toBeFocused();
    await page.keyboard.press('/');
    await field(page).fill('~/app.bin');
    await page.keyboard.press('Enter');
    await expect(fileButton(page, 'app.bin')).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('hidden files come after a dot, and Tab leaves when nothing is left to complete', async ({ page }) => {
    await openFiles(page);
    await page.getByRole('button', { name: 'Type a path' }).click();
    await expect(options(page).first()).toHaveText('deploy');
    await expect(page.getByRole('option', { name: '.bashrc' })).toHaveCount(0);
    await field(page).fill('.ba');
    await page.keyboard.press('Tab');
    await expect(field(page)).toHaveValue('.bashrc');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeFocused();
  });

  test('offers recent folders, the one of the tmux session, and home', async ({ page }) => {
    await openFiles(page, { tmux: true });
    await page.getByRole('button', { name: 'tmux', exact: false }).first().click();
    await page.getByRole('button', { name: /work/ }).first().click();
    await expect(page.getByRole('tab', { name: 'work' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.keyboard.press('/');
    await field(page).fill('/srv/My photos');
    await page.keyboard.press('Enter');
    await expect(folder(page)).toContainText('My photos');
    await folder(page).getByRole('button', { name: 'Root folder' }).click();
    await expect(fileButton(page, 'srv')).toBeVisible();
    // The space behind the path is part of the field.
    const box = await folder(page).boundingBox();
    await page.mouse.click(box.x + box.width - 20, box.y + box.height / 2);
    await expect(options(page).filter({ hasText: /Terminal|Recent|Home/ })).toHaveText(['/etc/nginxTerminal', '/srv/My photosRecent', '/home/majaHome']);
    await options(page).filter({ hasText: 'Terminal' }).click();
    await expect(fileButton(page, 'nginx.conf')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('button', { name: 'Type a path' }).click();
    await expect(options(page).filter({ hasText: 'Recent' })).toHaveText(['/etc/nginxRecent', '/srv/My photosRecent']);
    // Signing out leaves nothing behind.
    await page.goto('/dashboard');
    const kept = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('recentFolders')).length);
    expect(await kept()).toBe(1);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect.poll(kept).toBe(0);
  });

  test('works with a finger: tapping walks into folders, and the field has a row of its own', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await openFiles(page, { url: '/ssh/1~pve/101?view=files', files: false });
    await page.getByRole('button', { name: 'Type a path' }).tap();
    await field(page).fill('/');
    await page.getByRole('option', { name: 'etc' }).tap();
    await expect(field(page)).toHaveValue('/etc/');
    await expect(field(page)).toBeFocused();
    await page.getByRole('option', { name: 'nginx' }).tap();
    await expect(options(page).first()).toHaveText('sites-available');
    expect((await field(page).boundingBox()).width).toBeGreaterThan(280);
    await page.getByRole('button', { name: 'Open', exact: true }).tap();
    await expect(fileButton(page, 'nginx.conf')).toBeVisible();
    // Everything in a row is big enough for a fingertip.
    for (const target of [fileButton(page, 'nginx.conf'), page.getByRole('button', { name: 'Actions for nginx.conf' }), page.getByRole('checkbox', { name: 'Select nginx.conf' }).locator('..')]) {
      const { width, height } = await target.boundingBox();
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await context.close();
  });
});

test.describe('the editor', () => {
  test('saves with the keyboard, and keeps the line endings', async ({ page }) => {
    const server = await openFiles(page);
    await fileButton(page, 'notes.txt').click();
    await expect(editor(page)).toHaveValue('one\ntwo\n');
    await expect(editor(page)).toBeFocused();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('three');
    await expect(page.getByText('Not saved yet')).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(server.saves).toEqual([{ token: 'files-1', path: '/home/maja/notes.txt', hash: sha('one\r\ntwo\r\n'), replace: undefined, content: 'one\r\ntwo\r\nthree' }]);
    // The next one starts from what was just written.
    await page.keyboard.type('!');
    await page.keyboard.press('Control+s');
    await expect.poll(() => server.saves.at(-1)).toMatchObject({ hash: sha('one\r\ntwo\r\nthree'), content: 'one\r\ntwo\r\nthree!' });
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Close the file' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('row').filter({ hasText: 'notes.txt' })).toContainText('16 B');
  });

  test('asks before losing changes, also when leaving the page', async ({ page }) => {
    const server = await openFiles(page, { url: '/vm/1~pve/101/console/ssh', files: false });
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Files', exact: true }).last().click();
    await fileButton(page, 'notes.txt').click();
    await editor(page).fill('changed');
    const dialog = page.getByRole('dialog');
    await page.getByRole('button', { name: 'Close the file' }).click();
    await expect(dialog).toContainText('changes that are not saved yet');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(editor(page)).toHaveValue('changed');
    // Another tab of the same page keeps it; the terminal does too.
    await page.getByRole('navigation', { name: 'VM sections' }).getByRole('link', { name: 'Power' }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('navigation', { name: 'VM sections' }).getByRole('link', { name: 'Console' }).click();
    await page.getByRole('tab', { name: /Shell/ }).click();
    await page.getByRole('button', { name: 'Files', exact: true }).last().click();
    await expect(editor(page)).toHaveValue('changed');
    await page.getByRole('link', { name: 'Back to My VMs' }).click();
    await expect(dialog).toContainText('changes that are not saved yet');
    await dialog.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/dashboard/);
    expect(server.saves).toEqual([]);
  });

  test('Ctrl+S during a save that takes long saves the rest afterwards', async ({ page }) => {
    const server = await openFiles(page);
    await fileButton(page, 'notes.txt').click();
    let go;
    const slow = new Promise((resolve) => { go = resolve; });
    await page.route('**/api/sftp/save**', async (route) => { await slow; await route.fallback(); });
    await editor(page).fill('first');
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Saving…')).toBeVisible();
    await editor(page).fill('first and second');
    await page.keyboard.press('Control+s');
    go();
    await expect.poll(() => server.files.get('/home/maja/notes.txt').toString()).toBe('first and second');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  });

  test('does not save over a change on the server unasked', async ({ page }) => {
    const server = await openFiles(page);
    await fileButton(page, 'notes.txt').click();
    await editor(page).fill('mine');
    server.files.set('/home/maja/notes.txt', Buffer.from('theirs'));
    await page.keyboard.press('Control+s');
    const problem = page.getByRole('alert');
    await expect(problem).toContainText('This file changed on the server since you opened it.');
    expect(server.files.get('/home/maja/notes.txt').toString()).toBe('theirs');
    await problem.getByRole('button', { name: 'Save a copy' }).click();
    await expect(page.getByRole('region', { name: 'notes (1).txt' })).toBeVisible();
    expect(server.files.get('/home/maja/notes (1).txt').toString()).toBe('mine');
    // From here on it is the copy that is edited.
    await editor(page).fill('mine, later');
    await page.keyboard.press('Control+s');
    await expect.poll(() => server.files.get('/home/maja/notes (1).txt').toString()).toBe('mine, later');

    server.files.set('/home/maja/notes (1).txt', Buffer.from('theirs again'));
    await editor(page).fill('last word');
    await page.keyboard.press('Control+s');
    await problem.getByRole('button', { name: 'Overwrite' }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(server.files.get('/home/maja/notes (1).txt').toString()).toBe('last word');
    expect(server.files.get('/home/maja/notes.txt').toString()).toBe('theirs');
  });

  test('a file that needs root can be saved as a copy at home', async ({ page }) => {
    const server = await openFiles(page);
    server.refuse = (path) => path.startsWith('/etc');
    await page.keyboard.press('/');
    await field(page).fill('/etc/nginx/nginx.conf');
    await page.keyboard.press('Enter');
    await editor(page).fill('user nobody;\n');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('This login may not save here.');
    await page.getByRole('button', { name: 'Save a copy in /home/maja' }).click();
    await expect(page.getByText('sudo cp /home/maja/nginx.conf /etc/nginx/nginx.conf')).toBeVisible();
    expect(server.files.get('/home/maja/nginx.conf').toString()).toBe('user nobody;\n');
    expect(server.files.get('/etc/nginx/nginx.conf').toString()).toBe('user www-data;\n');
  });

  test('signs in again when the session ran out while somebody was typing', async ({ page }) => {
    const server = await openFiles(page);
    await fileButton(page, 'notes.txt').click();
    await editor(page).fill('took a while');
    const gone = { code: 'SFTP_SESSION_EXPIRED', error: 'SFTP session expired or invalid' };
    let refused = 0;
    await page.route('**/api/sftp/save', (route) => {
      if (!route.request().postDataBuffer().toString().includes('files-1')) return route.fallback();
      refused += 1;
      return route.fulfill({ status: 410, json: gone });
    });
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    expect(refused).toBe(1);
    expect(server.saves).toEqual([expect.objectContaining({ token: 'files-2', content: 'took a while' })]);
  });

  test('survives a console that has to start again', async ({ page }) => {
    const server = await openFiles(page);
    await fileButton(page, 'notes.txt').click();
    await editor(page).fill('not lost');
    server.socket.send(JSON.stringify({ type: 'status', status: 'disconnected' }));
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await expect(editor(page)).toHaveValue('not lost');
    await page.getByRole('region', { name: 'notes.txt' }).getByText('notes.txt').click();
    await page.keyboard.press('Control+s');
    await expect.poll(() => server.files.get('/home/maja/notes.txt').toString()).toBe('not lost');
  });

  test('asks nothing and takes no keys while the terminal is in front', async ({ page }) => {
    await openFiles(page);
    let answer;
    const held = new Promise((resolve) => { answer = resolve; });
    await page.route('**/api/sftp/read', async (route) => { await held; await route.fallback(); });
    await fileButton(page, 'app.bin').click();
    await page.keyboard.press('/');
    await expect(field(page)).toBeVisible();
    await page.getByRole('tab', { name: /Shell/ }).click();
    const read = page.waitForResponse('**/api/sftp/read');
    answer();
    await read;
    await page.waitForTimeout(300); // long enough for a dialog to come up
    await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0);
    await page.keyboard.press('Control+l');
    await page.keyboard.press('/');
    await expect(page.getByRole('combobox', { includeHidden: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('neither text nor an image');
  });

  test('Tab indents like the file does, can be undone, and leaves after Escape', async ({ page }) => {
    await openFiles(page);
    await page.keyboard.press('/');
    await field(page).fill('/etc/nginx/sites-available/default');
    await page.keyboard.press('Enter');
    await expect(editor(page)).toHaveValue('server {\n\tlisten 80;\n}\n');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Tab');
    await expect(editor(page)).toHaveValue('\tserver {\n\t\tlisten 80;\n\t}\n');
    await page.keyboard.press('Shift+Tab');
    await expect(editor(page)).toHaveValue('server {\n\tlisten 80;\n}\n');
    await page.keyboard.press('Control+z');
    await expect(editor(page)).toHaveValue('\tserver {\n\t\tlisten 80;\n\t}\n');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeFocused();
  });

  test('shows images, and offers a download for the rest', async ({ page }) => {
    await openFiles(page);
    await fileButton(page, 'logo.png').click();
    const image = page.getByRole('img', { name: 'logo.png' });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute('src', /^blob:/);
    await page.keyboard.press('Escape');
    await expect(image).toHaveCount(0);
    const dialog = page.getByRole('dialog');
    await fileButton(page, 'latin1.txt').click();
    await expect(dialog).toContainText('This text is not in UTF-8');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await fileButton(page, 'app.bin').click();
    await expect(dialog).toContainText('neither text nor an image');
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download' }).click();
    expect((await download).suggestedFilename()).toBe('app.bin');
  });
});

test.describe('the list', () => {
  const names = (page) => page.getByRole('row').getByRole('button', { name: /^(?!Actions|Name|Modified|Size|The folder above)/ });

  test('sorts by a header, remembers it, and filters', async ({ page }) => {
    await openFiles(page);
    await expect(names(page)).toHaveText([/^deploy/, /^\.bashrc/, /^app\.bin/, /^latin1\.txt/, /^logo\.png/, /^notes\.txt/]);
    await page.getByRole('button', { name: 'Size', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Size' })).toHaveAttribute('aria-sort', 'descending');
    await expect(names(page)).toHaveText([/^deploy/, /^logo\.png/, /^\.bashrc/, /^notes\.txt/, /^app\.bin/, /^latin1\.txt/]);
    await page.getByRole('searchbox', { name: 'Filter this folder' }).fill('TXT');
    await expect(names(page)).toHaveText([/^notes\.txt/, /^latin1\.txt/]);
    await expect(page.getByText('2 of 6 match')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(names(page)).toHaveCount(6);
    await page.reload();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await expect(names(page).nth(1)).toHaveText(/^logo\.png/);
  });

  test('deletes several after one question, and says what stays', async ({ page }) => {
    const server = await openFiles(page);
    const check = (name) => page.getByRole('checkbox', { name: `Select ${name}` });
    await check('deploy').click();
    await check('latin1.txt').click({ modifiers: ['Shift'] });
    await expect(page.getByText(/^4 selected/)).toBeVisible();
    await check('app.bin').click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Delete 2 files and 1 folder?');
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('alert')).toContainText('deploy could not be deleted');
    await expect(page.getByRole('alert')).toContainText('deploy is not empty. Delete what is in it first.');
    expect(server.deleted).toEqual(['/home/maja/deploy', '/home/maja/.bashrc', '/home/maja/latin1.txt']);
    await expect(fileButton(page, '.bashrc')).toHaveCount(0);
    await expect(check('deploy')).toBeChecked();
  });

  test('never touches what the filter hides', async ({ page }) => {
    const server = await openFiles(page);
    await page.getByRole('checkbox', { name: 'Select all' }).click();
    await page.getByRole('searchbox', { name: 'Filter this folder' }).fill('notes');
    await expect(page.getByText(/^1 selected/)).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('notes.txt is deleted from the server for good');
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect.poll(() => server.deleted).toEqual(['/home/maja/notes.txt']);
  });

  test('downloads several one after another', async ({ page }) => {
    await openFiles(page);
    const downloads = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    await page.getByRole('checkbox', { name: 'Select all' }).click();
    await page.getByRole('checkbox', { name: 'Select .bashrc' }).click();
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    await expect(page.getByText('The folders are left out')).toBeVisible();
    await expect.poll(() => downloads).toEqual(['app.bin', 'latin1.txt', 'logo.png', 'notes.txt']);
  });
});

test.describe('the Files button of the VM page', () => {
  test('opens a console window that shows the files', async ({ page }) => {
    await openFiles(page, { url: '/vm/1~pve/101', files: false });
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await expect(fileButton(page, 'notes.txt')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Files', exact: true }).last()).toHaveAttribute('aria-pressed', 'true');
    await fileButton(page, 'notes.txt').click();
    await editor(page).fill('changed');
    await page.getByRole('button', { name: 'Open in new tab', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Save or close the file you are editing first');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(editor(page)).toHaveValue('changed');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Discard changes' }).click();
    await expect(editor(page)).toHaveCount(0);
  });

  test('is a page of its own on a phone', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await openFiles(page, { url: '/vm/1~pve/101', files: false });
    await page.getByRole('button', { name: 'Files', exact: true }).tap();
    await expect(page).toHaveURL(/\/ssh\/1~pve\/101\?name=web-01&view=files$/);
    await expect(fileButton(page, 'notes.txt')).toBeVisible();
    await context.close();
  });
});
