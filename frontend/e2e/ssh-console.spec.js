import { test, expect } from '@playwright/test';

// The console against a mocked portal: a WebSocket that answers like the
// backend bridge, and records what the browser sends.
const b64 = (text) => Buffer.from(text).toString('base64');
const text = (data) => Buffer.from(data, 'base64').toString();
const savedLogin = { host: '192.0.2.10', port: 22, username: 'ubuntu', hostFingerprint: 'SHA256:known', keyId: 2, complete: true };
const keys = [{ id: 1, name: 'desktop' }, { id: 2, name: 'laptop' }, { id: 3, name: 'locked', encrypted: true }];

async function setup(page, { config = savedLogin, keyList = keys, settings = {}, candidates = [], tmux = null } = {}) {
  const seen = { connects: [], saved: [], scans: [], settings: [], sent: [], sockets: [], tokens: 0 };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const body = () => request.postDataJSON();
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, username: 'operator', isAdmin: false, twoFactorEnabled: true, permissions: {} } });
    if (path === '/api/ssh/keys') return route.fulfill({ json: keyList });
    if (path === '/api/preferences/console') {
      if (request.method() === 'PUT') seen.settings.push(body());
      return route.fulfill({ json: request.method() === 'PUT' ? body() : settings });
    }
    if (path.endsWith('/scan-fingerprint')) { seen.scans.push(body()); return route.fulfill({ json: { hostFingerprint: 'SHA256:scanned' } }); }
    if (path.startsWith('/api/ssh/config/')) {
      if (request.method() === 'PUT') { seen.saved.push(body()); return route.fulfill({ json: { ok: true } }); }
      return route.fulfill({ json: config });
    }
    if (path === '/api/ssh/connect') { seen.connects.push(body()); seen.tokens += 1; return route.fulfill({ json: { token: `token-${seen.tokens}` } }); }
    if (path.endsWith('/detected-ips')) return route.fulfill({ json: { candidates } });
    return route.fulfill({ json: {} });
  });
  await page.routeWebSocket('**/api/ssh', (socket) => {
    const say = (msg) => socket.send(JSON.stringify(msg));
    seen.sockets.push({ socket, say, print: (value, ch = 'main') => say({ type: 'data', ch, data: b64(value) }) });
    socket.onMessage((raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'data') msg.text = text(msg.data);
      seen.sent.push(msg);
      if (msg.type === 'open') say({ type: 'opened', ch: msg.ch });
      if (msg.type === 'close') say({ type: 'closed', ch: msg.ch });
      if (msg.type === 'tmux') say({ type: 'tmux', id: msg.id, ...(tmux ? tmux(msg) : { installed: false, sessions: [] }) });
    });
    say({ type: 'status', status: 'connected' });
    say({ type: 'opened', ch: 'main' });
  });
  await page.goto('/ssh/1~pve/101?name=web-01');
  return seen;
}
const connected = (page) => expect(page.getByText('Connected', { exact: true })).toBeVisible();
const keysSent = (seen, from = 0) => seen.sent.slice(from).filter((m) => m.type === 'data').map((m) => m.text).join('');
const printed = (page, value) => expect(page.locator('.xterm-rows').first()).toContainText(value);
async function overText(page, value) {
  const point = await page.evaluate((needle) => {
    const walker = document.createTreeWalker(document.querySelector('.xterm-rows'), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(needle);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at); range.setEnd(node, at + needle.length);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    return null;
  }, value);
  await page.mouse.move(point.x, point.y + 60);
  await page.mouse.move(point.x, point.y, { steps: 3 });
}

test('saved details and a key without passphrase connect without a form', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  expect(seen.connects).toEqual([{ node: '1~pve', vmid: 101, keyId: 2, passphrase: '' }]);
  expect(seen.saved).toEqual([]);
});

test('the form comes up when connecting by itself is off, or a passphrase is needed', async ({ page }) => {
  const seen = await setup(page, { settings: { autoConnect: false } });
  await expect(page.getByLabel('User')).toHaveValue('ubuntu');
  await expect(page.getByLabel('Key', { exact: true })).toHaveValue('2');
  await expect(page.getByLabel('Key passphrase')).toHaveCount(0);
  await page.getByLabel('Key', { exact: true }).selectOption('locked');
  await page.getByLabel('Key passphrase').fill('secret');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await connected(page);
  expect(seen.connects).toEqual([{ node: '1~pve', vmid: 101, keyId: 3, passphrase: 'secret' }]);
});

test('a new VM needs one click: address and server key are looked up', async ({ page }) => {
  const seen = await setup(page, {
    config: { host: null, port: 22, username: 'debian', hostFingerprint: '', keyId: null, complete: false },
    candidates: [{ ip: '192.0.2.44', source: 'guest_agent' }, { ip: '192.0.2.45', source: 'dhcp_lease' }],
  });
  await expect(page.getByLabel('Address')).toHaveValue('192.0.2.44');
  await expect(page.getByText(/First visit.*SHA256:scanned/)).toBeVisible();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await connected(page);
  expect(seen.saved).toEqual([{ host: '192.0.2.44', port: 22, username: 'debian', hostFingerprint: 'SHA256:scanned' }]);

  // Another address is another server: its key is read before connecting.
  await page.reload();
  await page.getByRole('button', { name: '192.0.2.45' }).click();
  await expect(page.getByText(/First visit/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await connected(page);
  expect(seen.scans.at(-1)).toEqual({ host: '192.0.2.45', port: 22 });
});

test('the wheel scrolls programs that did not ask for the mouse', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  const [{ print }] = seen.sockets;
  await page.locator('.xterm-screen').hover();
  // On the normal screen the wheel belongs to the scrollback.
  print('hello\r\n'); await printed(page, 'hello');
  let from = seen.sent.length;
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(150);
  expect(keysSent(seen, from)).toBe('');

  print('\x1b[?1049h\x1b[?1hless'); await printed(page, 'less');
  from = seen.sent.length;
  await page.mouse.wheel(0, 100);
  await expect.poll(() => keysSent(seen, from)).toBe('\x1bOB'.repeat(3));

  print('\x1b[H\x1b[2J  GNU nano 7.2'); await printed(page, 'GNU nano');
  from = seen.sent.length;
  await page.mouse.wheel(0, -100);
  await expect.poll(() => keysSent(seen, from)).toBe('\x1b[1;3A'.repeat(3));

  // With mouse reporting on, the program gets the wheel itself.
  print('\x1b[?1000;1006h.'); await printed(page, 'GNU nano 7.2.');
  from = seen.sent.length;
  await page.mouse.wheel(0, 100);
  await expect.poll(() => keysSent(seen, from)).toMatch(/^\x1b\[<65;\d+;\d+M$/); // eslint-disable-line no-control-regex
});

test('links open here, even while a program has the mouse, and it never sees the click', async ({ page, context }) => {
  await context.route('https://example.com/**', (route) => route.fulfill({ body: 'opened' }));
  const seen = await setup(page);
  await connected(page);
  const [{ print }] = seen.sockets;
  print('\x1b[?1049h\x1b[?1000;1002;1003;1006hFailed to open browser for https://example.com/issues/589: none found\r\n\x1b]8;;https://example.com/marked\x1b\\manual\x1b]8;;\x1b\\');
  await printed(page, 'manual');
  for (const [target, url] of [['issues', 'https://example.com/issues/589'], ['manual', 'https://example.com/marked']]) {
    await overText(page, target);
    await expect(page.getByRole('paragraph').filter({ hasText: url })).toBeVisible();
    const from = seen.sent.length;
    const popup = context.waitForEvent('page');
    await page.mouse.down();
    await page.mouse.up();
    expect((await popup).url()).toBe(url);
    expect(keysSent(seen, from)).not.toMatch(/\[<0;/);
    await page.bringToFront();
  }
});

test('tmux sessions are browsed, opened beside the shell, created and ended', async ({ page }) => {
  const session = (id, name) => ({ id, name, windows: 2, attached: 0, activeAt: Date.now() - 300_000, command: 'codex', mouse: false });
  let sessions = [session('$0', 'work')];
  const seen = await setup(page, {
    tmux: (msg) => {
      if (msg.action === 'create') { sessions = [session('$1', msg.name), ...sessions]; return { installed: true, sessions, created: '$1' }; }
      if (msg.action === 'kill') sessions = sessions.filter((s) => s.id !== msg.session);
      return { installed: true, sessions };
    },
  });
  await connected(page);
  const menu = page.getByRole('button', { name: /^tmux/ });
  await menu.click();
  await expect(page.getByText('2 windows, codex, active 5 minutes ago')).toBeVisible();
  await page.getByRole('button', { name: /^work/ }).click();
  const tab = page.getByRole('tab', { name: 'work' });
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => seen.sent.find((m) => m.type === 'open')).toMatchObject({ kind: 'tmux', session: '$0', mouse: true });

  // Opening it again only shows the tab that is there.
  await page.getByRole('tab', { name: 'Shell' }).click();
  await menu.click();
  await page.getByRole('button', { name: /^work/ }).click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(seen.sent.filter((m) => m.type === 'open')).toHaveLength(1);

  await menu.click();
  await page.getByLabel('New session name').fill('fresh');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('tab', { name: 'fresh' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Detach from fresh' }).click();
  await expect(page.getByRole('tab', { name: 'fresh' })).toHaveCount(0);

  await menu.click();
  await page.getByRole('button', { name: 'End session work' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'End session' }).click();
  await expect.poll(() => seen.sent.some((m) => m.action === 'kill' && m.session === '$0')).toBe(true);
});

test('without tmux on the VM there is no tmux button', async ({ page }) => {
  await setup(page);
  await connected(page);
  await expect(page.getByRole('button', { name: 'Console settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^tmux/ })).toHaveCount(0);
});

test('a lost console keeps its output and reconnects with Enter', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  seen.sockets[0].print('before the drop\r\n'); await printed(page, 'before the drop');
  await seen.sockets[0].socket.close();
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  await page.locator('.xterm-screen').click();
  await page.keyboard.press('Enter');
  await connected(page);
  expect(seen.connects).toHaveLength(2);
  await printed(page, 'reconnected');
  await printed(page, 'before the drop');
});

test('a changed server key leads back to the details', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  seen.sockets[0].say({ type: 'error', error: 'The SSH host key does not match the saved fingerprint' });
  await page.getByRole('button', { name: 'Change sign-in details' }).click();
  await expect(page.getByLabel('Server key fingerprint')).toHaveValue('SHA256:known');
  await page.getByRole('button', { name: 'Read the key from the server again' }).click();
  await expect(page.getByLabel('Server key fingerprint')).toHaveValue('SHA256:scanned');
});

test('settings apply to the open terminal and are saved for next time', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  const height = () => page.locator('.xterm-rows > div').first().evaluate((el) => el.getBoundingClientRect().height);
  const before = await height();
  await page.getByRole('button', { name: 'Console settings' }).click();
  await page.getByLabel('Font size').fill('24');
  await page.getByLabel('Theme').selectOption('Dracula');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect(await height()).toBeGreaterThan(before * 1.4);
  expect(seen.settings.at(-1)).toMatchObject({ fontSize: 24, theme: 'dracula', scrollSpeed: 3 });
  // The same settings live on the account page.
  await page.goto('/account/console');
  await expect(page.getByRole('link', { name: 'SSH console' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByLabel('Scroll speed')).toBeVisible();
});

test('a dropped connection comes back by itself, and waits for Enter once the shells are gone', async ({ page }) => {
  const seen = await setup(page, { settings: {} });
  await connected(page);
  // A portal that keeps the shells says so with an id to come back with.
  seen.sockets[0].say({ type: 'status', status: 'connected', resume: 'console-1' });
  seen.sockets[0].print('$ make'); await printed(page, '$ make');
  let status = 503;
  await page.route('**/api/ssh/connect', (route) => {
    seen.connects.push(route.request().postDataJSON());
    return route.fulfill({ status, json: { error: 'x' } });
  });
  seen.sockets[0].socket.close({ code: 1012 });
  await expect(page.getByText(/keeps your shells for ten minutes/)).toBeVisible();
  // The portal being out of reach is no reason to give up, or to write anything.
  await expect.poll(() => seen.connects.length).toBeGreaterThan(2);
  expect(seen.connects.slice(1).every((c) => c.resume === 'console-1')).toBe(true);
  await expect(page.locator('.xterm-rows')).not.toContainText('ended');
  status = 410;
  await printed(page, 'The shells ended while the connection was gone. Press Enter to reconnect.');
  const tries = seen.connects.length;
  await page.waitForTimeout(1500);
  expect(seen.connects).toHaveLength(tries);
});

test('a shell closed while the connection was gone is closed on the server as well', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  seen.sockets[0].say({ type: 'status', status: 'connected', resume: 'console-1' });
  await page.getByRole('button', { name: 'New shell on this connection' }).click();
  await page.getByRole('tab', { name: 'Shell 2' }).click();
  let down = true;
  await page.route('**/api/ssh/connect', (route) => (down ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { token: 'again' } })));
  seen.sockets[0].socket.close({ code: 1012 });
  await expect(page.getByText(/keeps your shells for ten minutes/)).toBeVisible();
  await page.getByRole('button', { name: 'Close Shell 2' }).click();
  down = false;
  await expect.poll(() => seen.sockets.length, { timeout: 10_000 }).toBe(2);
  seen.sockets[1].say({ type: 'status', status: 'connected', resume: 'console-1', resumed: ['main', 't1'] });
  await expect.poll(() => seen.sent.filter((m) => m.type === 'close').map((m) => m.ch)).toEqual(['t1']);
  await expect(page.getByRole('tab', { name: 'Shell', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('the console fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await setup(page, { tmux: () => ({ installed: true, sessions: [] }) });
  await expect(page.getByRole('tab', { name: 'Shell' })).toBeVisible();
  await page.getByRole('button', { name: 'New shell or tmux session' }).click();
  await expect(page.getByLabel('New session name')).toBeVisible();
  const box = await page.getByRole('dialog', { name: 'New terminal' }).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('opening the console by its address loads the settings without a second try', async ({ page }) => {
  // StrictMode runs effects twice while developing, which hides a lost first request.
  await page.route('**/src/main.jsx*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll('StrictMode', 'Fragment') });
  });
  const seen = await setup(page, { settings: { autoConnect: false } });
  await expect(page.getByLabel('User')).toHaveValue('ubuntu');
  expect(seen.connects).toEqual([]);
});

test('leaving while it reconnects opens no connection nobody can see', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  let answer;
  await page.route('**/api/ssh/connect', (route) => { answer = () => route.fulfill({ json: { token: 'late' } }); });
  await seen.sockets[0].socket.close();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect.poll(() => !!answer).toBe(true);
  await page.evaluate(() => { history.pushState({}, '', '/account/console'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.getByText('Connected', { exact: true })).toHaveCount(0);
  await expect(page.locator('.xterm')).toHaveCount(0);
  const late = page.waitForResponse('**/api/ssh/connect');
  await answer();
  await late;
  await page.waitForTimeout(200);
  expect(seen.sockets).toHaveLength(1);
});

test('files are opened with the new login after changing the sign-in details', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  const logins = [];
  await page.route('**/api/sftp/connect', (route) => { logins.push(route.request().postDataJSON().keyId); return route.fulfill({ json: { token: `files-${logins.length}` } }); });
  await page.route('**/api/sftp/ls', (route) => route.fulfill({ json: { path: '/home/ubuntu', entries: [] } }));
  await page.getByRole('button', { name: 'Files' }).click();
  await expect.poll(() => logins).toEqual([2]);
  await seen.sockets[0].socket.close();
  await page.getByRole('button', { name: 'Change sign-in details' }).click();
  await page.getByLabel('Key', { exact: true }).selectOption('desktop');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await connected(page);
  await page.getByRole('button', { name: 'Files' }).click();
  await expect.poll(() => logins).toEqual([2, 1]);
});

test('a selection dragged past the edge scrolls programs that handle the mouse', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  const [{ print }] = seen.sockets;
  const box = await page.locator('.xterm-screen').boundingBox();
  print('\x1b[?1049h\x1b[?1000;1002;1006hvim'); await printed(page, 'vim');
  await page.mouse.move(box.x + 100, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 100);
  let from = seen.sent.length;
  await page.waitForTimeout(250);
  expect(keysSent(seen, from)).toBe(''); // inside, nothing moves by itself
  await page.mouse.move(box.x + 100, box.y - 20);
  // eslint-disable-next-line no-control-regex
  await expect.poll(() => (keysSent(seen, from).match(/\x1b\[<64;/g) || []).length).toBeGreaterThan(2); // wheel up
  await page.mouse.up();
  await page.waitForTimeout(100);
  from = seen.sent.length;
  await page.waitForTimeout(250);
  expect(keysSent(seen, from)).toBe('');
});

test('in tmux the drag stays in its pane, down to the last line and when it ends', async ({ page }) => {
  const session = { id: '$1', name: 'work', windows: 1, attached: 0, activeAt: 0, command: 'bash', mouse: true };
  const seen = await setup(page, { tmux: ({ action }) => (action === 'layout' ? { panes: [{ left: 0, top: 0, right: 500, bottom: 9 }, { left: 0, top: 11, right: 500, bottom: 200 }] } : { installed: true, sessions: [session] }) });
  await connected(page);
  await page.getByRole('button', { name: /^tmux/ }).click();
  await page.getByRole('button', { name: /^work/ }).click();
  const [{ print }] = seen.sockets;
  const opened = () => seen.sent.find((m) => m.type === 'open');
  await expect.poll(() => !!opened()).toBe(true);
  print('\x1b[?1049h\x1b[?1000;1002;1006htmux', opened().ch);
  await expect(page.locator('.xterm-rows').last()).toContainText('tmux');
  const box = await page.locator('.xterm-screen').last().boundingBox();
  const rowHeight = box.height / seen.sent.filter((m) => m.type === 'resize' && m.ch === opened().ch).at(-1).rows;
  const from = seen.sent.length;
  // Begins in the margin beside the text.
  await page.mouse.move(box.x - 2, box.y + rowHeight * 3.5);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + rowHeight * 5.5);
  await page.mouse.move(box.x + 60, box.y + rowHeight * 15.5);
  // Moves between the last two rows of the upper pane; the wheel would end tmux's history view.
  await expect.poll(() => keysSent(seen, from)).toContain('\x1b[<32;1;9M\x1b[<32;1;10M\x1b[<32;1;9M');
  expect(keysSent(seen, from)).not.toContain('\x1b[<65;');
  await page.mouse.up();
  // eslint-disable-next-line no-control-regex
  await expect.poll(() => keysSent(seen, from).match(/\x1b\[<0;\d+;(\d+)m/)?.[1]).toBe('10');
});

test('scrolled back in tmux, the terminal offers the way to the end, and leaves keys to tmux', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let scrolled = false;
  const session = { id: '$0', name: 'work', windows: 1, attached: 0, activeAt: Date.now(), command: 'bash' };
  const seen = await setup(page, { tmux: ({ action }) => {
    if (action === 'scrolled') return { scrolled };
    if (action === 'leave-scroll') { scrolled = false; return { scrolled }; }
    return { installed: true, sessions: [session] };
  } });
  await connected(page);
  await page.getByRole('button', { name: /^tmux/ }).click();
  await page.getByRole('button', { name: /^work/ }).click();
  const opened = () => seen.sent.find((m) => m.type === 'open');
  await expect.poll(opened).toBeTruthy();
  seen.sockets[0].print('\x1b[?1049h\x1b[?1000;1002;1006htmux', opened().ch);
  await expect(page.locator('.xterm-rows').last()).toContainText('tmux');
  const jump = page.getByRole('button', { name: 'Jump to the end' });
  const wheelUp = async () => { scrolled = true; await page.locator('.xterm-screen').last().hover(); await page.mouse.wheel(0, -100); };

  await wheelUp();
  await expect(jump).toBeVisible();
  // Single keys go to tmux as they are: / searches, v selects.
  let from = seen.sent.length;
  await page.keyboard.type('/v');
  await expect.poll(() => keysSent(seen, from)).toBe('/v');
  // A paste now belongs to that search.
  await page.evaluate(() => navigator.clipboard.writeText('error'));
  await page.keyboard.press('Control+v');
  await expect.poll(() => keysSent(seen, from)).toBe('/verror');
  await expect(jump).toBeVisible();
  expect(seen.sent.some((m) => m.action === 'leave-scroll')).toBe(false);
  // tmux left it by itself, for instance with q.
  scrolled = false;
  await page.keyboard.type('q');
  await expect(jump).toHaveCount(0);

  await wheelUp();
  // It comes up where the mouse may be, and must not hold up the wheel.
  await jump.hover();
  from = seen.sent.length;
  await page.mouse.wheel(0, 100);
  await expect.poll(() => keysSent(seen, from)).toMatch(/^\x1b\[<65;\d+;\d+M$/); // eslint-disable-line no-control-regex
  await jump.click();
  await expect(jump).toHaveCount(0);
  expect(seen.sent.filter((m) => m.action === 'leave-scroll')).toMatchObject([{ session: '$0' }]);
  await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(1);

  // tmux would drop a paste, so that leaves first, and what follows stays behind it.
  await wheelUp();
  await expect(jump).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText('docker ps'));
  from = seen.sent.length;
  await page.keyboard.press('Control+v');
  await page.keyboard.type(' -a');
  await expect.poll(() => keysSent(seen, from)).toBe('docker ps -a');
  const order = seen.sent.slice(from).map((m) => m.action || m.type);
  expect(order.indexOf('leave-scroll')).toBeLessThan(order.indexOf('data'));
  await expect(jump).toHaveCount(0);
});

test('the last command, its output or everything can be copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const history = `$ ls\n${Array.from({ length: 300 }, (_, i) => `file-${i}`).join('\n')}\n$`;
  const session = { id: '$1', name: 'work', windows: 1, attached: 0, activeAt: 0, command: 'bash', mouse: true };
  const seen = await setup(page, { tmux: ({ action }) => (action === 'capture' ? { fullScreen: false, text: history } : { installed: true, sessions: [session] }) });
  await connected(page);
  const [{ print }] = seen.sockets;
  const copy = async (name) => {
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await page.getByRole('menuitem', { name }).click();
  };
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const out = Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\r\n');
  print('motd\r\nop@web-01:~$ '); await printed(page, 'op@web-01');
  await page.keyboard.type('make');
  print(`make\r\n${out}\r\nop@web-01:~/app$ `); await expect(page.locator('.xterm-rows').first()).toContainText('~/app$');
  await copy(/^Last output/);
  await expect(page.getByText('Copied the output of “make”, 120 lines')).toBeVisible();
  expect(await clipboard()).toBe(out.replaceAll('\r', ''));
  await copy(/^Last command and output/);
  await expect.poll(clipboard).toMatch(/^op@web-01:~\$ make\nline 0\n/);
  await copy(/^Everything/);
  await expect.poll(clipboard).toMatch(/^motd\n/);

  print('\x1b[?1049hnano'); await printed(page, 'nano');
  await copy(/^Last output/);
  await expect(page.getByText(/Not possible while a full-screen program is open/)).toBeVisible();

  // A tmux tab asks tmux, which knows more than the screen shows.
  await page.getByRole('button', { name: /^tmux/ }).click();
  await page.getByRole('button', { name: /^work/ }).click();
  await copy(/^Last output/);
  await expect(page.getByText('Copied the output of “ls”, 300 lines')).toBeVisible();
});

test('Ctrl+K belongs to the shell in a terminal, and searches the portal beside it', async ({ page }) => {
  const seen = await setup(page);
  await connected(page);
  const search = page.getByRole('dialog', { name: 'Search the portal' });
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Control+k');
  await expect.poll(() => keysSent(seen)).toBe('\x0b');
  await expect(search).toHaveCount(0);

  await page.route('**/api/vms/1~pve/101/status', (route) => route.fulfill({ json: { node: 'pve', nodeRef: '1~pve', vmid: 101, name: 'web-01', status: 'running' } }));
  await page.goto('/vm/1~pve/101/console/ssh');
  await connected(page);
  const before = seen.sent.length;
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Control+k');
  await expect.poll(() => keysSent(seen, before)).toBe('\x0b');
  await expect(search).toHaveCount(0);
  await page.getByRole('navigation', { name: 'VM sections' }).getByRole('link', { name: 'Console' }).focus();
  await page.keyboard.press('Control+k');
  await expect(search).toBeVisible();
});
