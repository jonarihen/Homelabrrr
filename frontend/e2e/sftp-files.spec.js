import { writeFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// The file browser next to a terminal: uploads, renaming, deleting and the folder it is in.
async function openFiles(page, url = '/ssh/1~pve/101') {
  await page.route('**/api/**', route => route.fulfill({ json: route.request().url().endsWith('/config') ? {} : [] }));
  await page.route('**/api/auth/me', route => route.fulfill({ json: {
    id: 11, username: 'operator', isAdmin: false, twoFactorEnabled: true, require2fa: false, permissions: {},
  } }));
  await page.route('**/api/vms/1~pve/101/status', route => route.fulfill({ json: { name: 'test-vm', vmid: 101, node: 'pve', nodeRef: '1~pve', status: 'running' } }));
  await page.route('**/api/ssh/keys', route => route.fulfill({ json: [{ id: 1, name: 'test-key', encrypted: true }] }));
  await page.route('**/api/ssh/config/1~pve/101', route => route.fulfill({ json: {
    host: '192.0.2.10', port: 22, username: 'root', hostFingerprint: 'SHA256:test',
  } }));
  await page.route('**/api/ssh/connect', route => route.fulfill({ json: { token: 'ssh-token' } }));
  await page.routeWebSocket('**/api/ssh', socket => socket.send(JSON.stringify({ type: 'status', status: 'connected' })));
  await page.route('**/api/sftp/connect', route => route.fulfill({ json: { token: 'sftp-token' } }));

  const files = new Map([['x.txt', 'old'], ['keep.txt', 'old']]);
  const listed = [];
  await page.route('**/api/sftp/ls', route => {
    const { path } = route.request().postDataJSON();
    listed.push(path);
    const here = path === '.' ? '/home/operator' : path;
    const entries = [...files].map(([name]) => ({ name, type: 'file', size: 3 }));
    return route.fulfill({ json: { path: here, entries: [{ name: 'photos', type: 'directory', size: 0 }, ...entries] } });
  });
  const uploads = [];
  await page.route('**/api/sftp/upload', route => {
    const body = route.request().postData();
    const name = body.match(/filename="([^"]+)"/)[1];
    const replace = /name="replace"\r\n\r\n1/.test(body);
    uploads.push([name, replace]);
    if (files.has(name) && !replace) return route.fulfill({ status: 409, json: { code: 'SFTP_DESTINATION_EXISTS', error: `${name} already exists in this folder` } });
    files.set(name, 'new');
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(url);
  await page.getByLabel('Key passphrase').fill('test-passphrase');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  // The VM page has a Files button of its own, above the one of the console.
  await page.getByRole('button', { name: 'Files', exact: true }).last().click();
  await expect(page.getByText('x.txt', { exact: true })).toBeVisible();
  return { files, listed, uploads };
}

async function act(page, name, action) {
  await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}
const text = (name, content = name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
async function pick(page, ...picked) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await (await chooser).setFiles(picked);
}

test('asks before replacing a file, and can keep both or skip', async ({ page }) => {
  const { files, uploads } = await openFiles(page);
  const dialog = page.getByRole('dialog');

  await pick(page, text('x.txt'));
  await expect(dialog).toContainText('x.txt is already in this folder');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(uploads).toEqual([]);

  await pick(page, text('x.txt'));
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByText('Uploaded x.txt')).toBeVisible();
  expect(uploads).toEqual([['x.txt', true]]);

  await pick(page, text('x.txt'), text('new.txt'));
  await dialog.getByRole('button', { name: 'Keep both' }).click();
  await expect(page.getByText('Uploaded 2 files')).toBeVisible();
  expect(uploads.slice(1)).toEqual([['x (1).txt', false], ['new.txt', false]]);

  await pick(page, text('x.txt'), text('keep.txt'), text('third.txt'));
  await expect(dialog).toContainText('2 of your files are already in this folder');
  await dialog.getByRole('button', { name: 'Skip them' }).click();
  await expect.poll(() => uploads.at(-1)).toEqual(['third.txt', false]);
  expect(files.get('keep.txt')).toBe('old');
});

test('a changed file can be picked again right away', async ({ page }, testInfo) => {
  const { files, uploads } = await openFiles(page);
  // A file on disk: browsers report no change when the same one is picked again.
  const path = testInfo.outputPath('again.txt');
  writeFileSync(path, 'one');
  await pick(page, path);
  await expect.poll(() => uploads.length).toBe(1);
  files.delete('again.txt');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'again.txt' })).toHaveCount(0);
  writeFileSync(path, 'one two');
  await pick(page, path);
  await expect.poll(() => uploads.length).toBe(2);
});

test('a file that appeared since the folder was listed is not replaced unasked', async ({ page }) => {
  const { files, uploads } = await openFiles(page);
  files.set('late.txt', 'theirs');
  await pick(page, text('late.txt'));
  await expect(page.getByRole('dialog')).toContainText('late.txt is already in this folder');
  expect(files.get('late.txt')).toBe('theirs');
  await page.getByRole('dialog').getByRole('button', { name: 'Keep both' }).click();
  await expect.poll(() => uploads.at(-1)).toEqual(['late (1).txt', false]);
});

test('a second conflict is about the name that was chosen, not the original', async ({ page }) => {
  const { files, uploads } = await openFiles(page);
  await pick(page, text('x.txt'));
  files.set('x (1).txt', 'theirs'); // appears between the question and the upload
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Keep both' }).click();
  await expect(dialog).toContainText('x (1).txt is already in this folder');
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect.poll(() => uploads.at(-1)).toEqual(['x (1).txt', true]);
  expect(files.get('x.txt')).toBe('old');
});

test('a question that comes up behind the terminal waits until Files is open', async ({ page }) => {
  const { files } = await openFiles(page);
  files.set('late.txt', 'theirs');
  let answer;
  const held = new Promise(resolve => { answer = resolve; });
  await page.route('**/api/sftp/upload', async route => { await held; await route.fallback(); });
  await pick(page, text('late.txt'));
  await page.getByRole('tab', { name: /Shell/ }).click();
  const listed = page.waitForResponse('**/api/sftp/ls');
  answer();
  await listed;
  await page.waitForTimeout(400); // long enough for a question to come up
  await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('late.txt is already in this folder');
});

test('the question also waits while the console is on a tab that is not open', async ({ page }) => {
  const { files } = await openFiles(page, '/vm/1~pve/101/console/ssh');
  files.set('late.txt', 'theirs');
  let answer;
  const held = new Promise(resolve => { answer = resolve; });
  await page.route('**/api/sftp/upload', async route => { await held; await route.fallback(); });
  await pick(page, text('late.txt'));
  const sections = page.getByRole('navigation', { name: 'VM sections' });
  await sections.getByRole('link', { name: 'Power' }).click();
  const listed = page.waitForResponse('**/api/sftp/ls');
  answer();
  await listed;
  await page.waitForTimeout(400); // long enough for a question to come up
  await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCount(0);
  await sections.getByRole('link', { name: 'Console' }).click();
  await expect(page.getByRole('dialog')).toContainText('late.txt is already in this folder');
});

test('renames in the row and deletes only after a question that names the file', async ({ page }) => {
  await openFiles(page);
  const calls = [];
  for (const action of ['rename', 'delete']) {
    await page.route(`**/api/sftp/${action}`, route => { calls.push([action, route.request().postDataJSON()]); return route.fulfill({ json: { ok: true } }); });
  }
  await act(page, 'keep.txt', 'Rename');
  const field = page.getByLabel('New name for keep.txt');
  await expect(field).toBeFocused();
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await act(page, 'keep.txt', 'Rename');
  await field.fill('kept.txt');
  await field.press('Enter');
  await expect.poll(() => calls.at(-1)?.[1].name).toBe('kept.txt');

  await act(page, 'keep.txt', 'Delete');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('keep.txt is deleted from the server for good');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(calls).toHaveLength(1);
  await act(page, 'keep.txt', 'Delete');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => calls.at(-1)).toEqual(['delete', { token: 'sftp-token', path: '/home/operator/keep.txt', isDirectory: false }]);
});

test('the folder is still open after a look at the terminal, with a fresh list', async ({ page }) => {
  const { files, listed } = await openFiles(page);
  await page.getByRole('button', { name: 'photos', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Folder' })).toContainText('photos');
  await page.getByRole('tab', { name: /Shell/ }).click();
  await expect(page.getByRole('navigation', { name: 'Folder' })).toBeHidden();
  files.set('made-in-the-shell.txt', '');
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Folder' })).toContainText('photos');
  await expect(page.getByText('made-in-the-shell.txt', { exact: true })).toBeVisible();
  expect(listed.at(-1)).toBe('/home/operator/photos');
});
