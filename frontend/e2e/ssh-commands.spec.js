import { test, expect } from '@playwright/test';

// Saved commands, and a key bar with the keys somebody chose.
const b64 = (text) => Buffer.from(text).toString('base64');
const PROMPT = 'ops@web-01:~$ ';

async function setup(page, commands = []) {
  const seen = { commands: [...commands], sent: [], print: null };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace('/api', '');
    const json = (data, status = 200) => route.fulfill({ status, json: data });
    if (path === '/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path === '/preferences/console') return json({});
    if (path.startsWith('/preferences/commands')) {
      const id = Number(path.split('/')[3]);
      const body = request.postDataJSON();
      if (method === 'GET') return json(seen.commands);
      if (method === 'DELETE') { seen.commands = seen.commands.filter((item) => item.id !== id); return json({ ok: true }); }
      if (seen.commands.some((item) => item.name === body.name && item.id !== id)) return json({ error: 'You already have a command with that name' }, 409);
      const saved = { ...body, id: id || seen.commands.length + 1 };
      seen.commands = [...seen.commands.filter((item) => item.id !== saved.id), saved];
      return json(saved);
    }
    if (path === '/ssh/keys') return json([{ id: 5, name: 'laptop' }]);
    if (path.startsWith('/ssh/config/')) return json({ host: '192.0.2.10', port: 22, username: 'ops', hostFingerprint: 'SHA256:demo', complete: true, keyId: 5 });
    if (path === '/ssh/connect') return json({ token: 'token', identity: 'e'.repeat(64) });
    return json({});
  });
  await page.routeWebSocket('**/api/ssh', (socket) => {
    const say = (msg) => socket.send(JSON.stringify(msg));
    seen.print = (text) => say({ type: 'data', ch: 'main', data: b64(text) });
    socket.onMessage((raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'data') seen.sent.push(Buffer.from(msg.data, 'base64').toString());
      if (msg.type === 'tmux') say({ type: 'tmux', id: msg.id, installed: false, sessions: [] });
    });
    say({ type: 'status', status: 'connected' });
    say({ type: 'opened', ch: 'main' });
    seen.print(`\x1b[?2004h${PROMPT}`); // a shell that knows bracketed paste
  });
  await page.goto('/ssh/1~pve/101?name=web-01');
  await expect(page.locator('.xterm-rows').first()).toContainText(PROMPT.trim());
  return seen;
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const sent = (seen) => seen.sent.join('');
const pasted = (text) => `\x1b[200~${text}\x1b[201~`;

test('a command is saved out of the terminal, found again and run without the mouse', async ({ page }) => {
  const seen = await setup(page, [{ id: 1, name: 'Disk space', command: 'df -h', run: true }, { id: 2, name: 'Logs', command: 'journalctl -fu app', run: false }]);
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('sudo apt update');
  seen.print('sudo apt update\r\nAll packages are up to date.\r\n' + PROMPT);
  await expect(page.locator('.xterm-rows').first()).toContainText('up to date');
  const typed = sent(seen);

  await page.keyboard.press('Alt+Shift+R');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Search your commands')).toBeFocused();
  await dialog.getByRole('button', { name: 'Save the last command' }).click();
  await expect(dialog.getByLabel('Command')).toHaveValue('sudo apt update');
  await expect(dialog.getByText(/Leave passwords and tokens out/)).toBeVisible();
  await dialog.getByLabel('Name').fill('Logs');
  await dialog.getByRole('button', { name: 'Save command' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('You already have a command with that name');
  await dialog.getByLabel('Name').fill('Update');
  await dialog.getByRole('button', { name: 'Save command' }).click();
  await expect(dialog.getByRole('button', { name: /^Update/ })).toContainText('Inserts');

  // The first match takes Enter. It waits at the prompt, in a paste the shell recognises.
  await dialog.getByLabel('Search your commands').fill('up');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => sent(seen)).toBe(typed + pasted('sudo apt update'));
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();

  // The next one runs at once. The arrows walk the list.
  await page.keyboard.press('Alt+Shift+R');
  await expect(dialog.getByLabel('Search your commands')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('button', { name: /^Disk space/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => sent(seen)).toBe(`${typed}${pasted('sudo apt update')}${pasted('df -h')}\r`);
});

test('a command of several lines is not run by a simple shell without asking', async ({ page }) => {
  const seen = await setup(page, [{ id: 1, name: 'Two steps', command: 'echo first\necho second', run: false }]);
  const insert = async () => {
    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Alt+Shift+R');
    await page.getByRole('button', { name: /^Two steps/ }).click();
  };
  await insert();
  await expect.poll(() => sent(seen)).toBe(pasted('echo first\recho second'));

  seen.print('\x1b[?2004l'); // now a shell without it
  await page.waitForTimeout(100);
  const before = sent(seen);
  await insert();
  const question = page.getByRole('dialog', { name: 'Run these lines?' });
  await question.getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(sent(seen)).toBe(before);
  await insert();
  await question.getByRole('button', { name: 'Run them' }).click();
  await expect.poll(() => sent(seen)).toBe(`${before}echo first\recho second`);
});

test('a command is changed and deleted', async ({ page }) => {
  const seen = await setup(page, [{ id: 1, name: 'Logs', command: 'journalctl -fu app', run: false }]);
  await button(page, 'Commands').click();
  const dialog = page.getByRole('dialog', { name: /command/i }).first();
  await button(page, 'Edit Logs').click();
  await dialog.getByRole('checkbox', { name: /Run at once/ }).check();
  await button(page, 'Save command').click();
  await expect(page.getByRole('button', { name: /^Logs/ })).toContainText('Runs');
  expect(seen.commands).toEqual([{ id: 1, name: 'Logs', command: 'journalctl -fu app', run: true }]);
  await button(page, 'Edit Logs').click();
  await button(page, 'Delete').click();
  await page.getByRole('dialog', { name: 'Delete saved command?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(/Keep the commands you type often/)).toBeVisible();
  expect(seen.commands).toEqual([]);
  expect(sent(seen)).toBe('');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
  const bar = (page) => page.getByRole('toolbar', { name: 'Terminal keys' });
  const key = (page, name) => bar(page).getByRole('button', { name, exact: true });

  test('one tap on the key bar and one on the command', async ({ page }) => {
    const seen = await setup(page, [{ id: 1, name: 'Disk space', command: 'df -h', run: true }]);
    await key(page, 'Saved commands').tap();
    await page.getByRole('button', { name: /^Disk space/ }).tap();
    await expect.poll(() => sent(seen)).toBe(`${pasted('df -h')}\r`);
    await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(0); // the keyboard stays closed
  });

  test('the search in the output fits a small phone, also when nothing is found', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await setup(page);
    await button(page, 'More actions').tap();
    await page.getByRole('menuitem', { name: /Search the output/ }).tap();
    await page.getByLabel('Search the output').fill('nowhere');
    await expect(page.getByText('Not found')).toBeVisible();
    const box = await button(page, 'Close').last().boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect((await page.getByLabel('Search the output').boundingBox()).width).toBeGreaterThan(85);
  });

  test('Insert leaves a line that was pasted with its end waiting at the prompt', async ({ page }) => {
    const seen = await setup(page);
    seen.print('\x1b[?2004l'); // a shell that takes every line end for Enter
    await button(page, 'More actions').tap();
    await page.getByRole('menuitem', { name: /Write or paste text/ }).tap();
    await page.getByLabel('Text for the terminal').fill('sudo reboot\n');
    await button(page, 'Insert').tap();
    await expect.poll(() => sent(seen)).toBe('sudo reboot');
  });

  test('changing a command brings up the keyboard only when somebody asks for it', async ({ page }) => {
    await setup(page, [{ id: 1, name: 'Disk space', command: 'df -h', run: true }]);
    const typing = page.locator('input:focus, textarea:focus');
    await key(page, 'Saved commands').tap();
    for (const end of ['Cancel', 'Save command']) {
      await button(page, 'Edit Disk space').tap();
      await expect(page.getByLabel('Name')).toBeVisible();
      await expect(typing).toHaveCount(0);
      await button(page, end).tap();
      await expect(page.getByLabel('Search your commands')).toBeVisible();
      await expect(typing).toHaveCount(0);
    }
    // Still inside the dialog for a keyboard or a screen reader.
    await expect(page.locator('[role=dialog]:focus')).toHaveCount(1);
  });

  test('the keys of the bar are chosen, ordered, kept on the phone and reset', async ({ page }) => {
    const seen = await setup(page);
    await button(page, 'More actions').tap();
    await page.getByRole('menuitem', { name: 'Console settings' }).tap();
    const places = page.getByRole('group', { name: 'Key bar' });
    await places.getByRole('button', { name: /, \|$/ }).tap();
    await page.getByRole('group', { name: 'Other keys' }).getByRole('button', { name: 'Ctrl+O' }).tap();
    // Two that are on the bar trade places.
    await places.getByRole('button', { name: 'Place 1, Esc' }).tap();
    await places.getByRole('button', { name: 'Place 2, Tab' }).tap();
    await expect(places.getByRole('button', { name: 'Place 1, Tab' })).toBeVisible();
    await expect(places.getByRole('button', { name: 'Place 2, Esc' })).toBeVisible();
    await page.reload();
    await expect(page.locator('.xterm-rows').first()).toContainText(PROMPT.trim()); // connected again
    await expect(bar(page).getByRole('button').first()).toHaveAccessibleName('Tab');
    await key(page, 'Ctrl+O').tap();
    await expect.poll(() => sent(seen)).toBe('\x0f');
    await key(page, 'More keys').tap();
    await expect(key(page, '|')).toBeVisible();

    await button(page, 'More actions').tap();
    await page.getByRole('menuitem', { name: 'Console settings' }).tap();
    await button(page, 'Reset the key bar').tap();
    await expect(places.getByRole('button', { name: 'Place 1, Esc' })).toBeVisible();
    await expect(button(page, 'Reset the key bar')).toBeDisabled();
  });
});
