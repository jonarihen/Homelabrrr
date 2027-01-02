import { test, expect } from '@playwright/test';

// The SSH workspace on a phone: fingers and an on-screen keyboard, against a
// mocked portal. Composition events come from the browser itself, through CDP.
test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] });

const b64 = (text) => Buffer.from(text).toString('base64');
const entry = (id) => ({ id, identity: null, selected: 0, tabs: [{ kind: 'shell' }] });
const vm = (id, name, status = 'running') => ({ id, name, vmid: 100 + id, hostName: 'Lab cluster', nodeRef: `1~pve${id}`, status });
const directory = [vm(1, 'api-01'), vm(2, 'db-01'), vm(3, 'web-01')];

async function setup(page, { url = '/ssh/8', servers = [entry(1), entry(2)], gone = () => false, deaf = () => false } = {}) {
  const seen = { connects: [], sent: [], sockets: [], project: { id: 8, name: 'Storefront', revision: 1, layout: { active: 1, servers } } };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api', '');
    const json = (data, status = 200) => route.fulfill({ status, json: data });
    if (path === '/auth/me') return json({ id: 7, username: 'operator', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (path === '/ssh/workspaces/servers') return json(directory);
    if (path === '/ssh/workspaces') return json([seen.project]);
    if (path.startsWith('/ssh/workspaces/')) {
      Object.assign(seen.project, { layout: request.postDataJSON().layout, revision: seen.project.revision + 1 });
      return json(seen.project);
    }
    if (path === '/preferences/console') return json(request.method() === 'PUT' ? request.postDataJSON() : {});
    if (path === '/ssh/keys') return json([{ id: 5, name: 'Laptop' }]);
    if (path.startsWith('/ssh/config/')) return json({ host: '192.0.2.1', port: 22, username: 'ops', hostFingerprint: 'SHA256:demo', complete: true, keyId: 5 });
    if (path === '/ssh/connect') {
      const body = request.postDataJSON();
      seen.connects.push(body);
      if (body.resume && gone()) return json({ error: 'The shells on this connection have ended' }, 410);
      return json({ token: `token-${seen.connects.length}`, identity: 'e'.repeat(64) });
    }
    if (path.endsWith('/status')) return json({ node: 'pve1', nodeRef: '1~pve1', vmid: 101, name: 'api-01', status: 'running', type: 'qemu' });
    if (path === '/admin/readiness') return json({ checks: [], summary: { ok: 0, warn: 0, missing: 0, total: 0 } });
    return json([]);
  });
  await page.routeWebSocket('**/api/ssh', (socket) => {
    const say = (msg) => socket.send(JSON.stringify(msg));
    const resumed = seen.connects.at(-1).resume;
    const mine = { say, drop: () => socket.close({ code: 1012 }), closed: false, print: (text) => say({ type: 'data', ch: 'main', data: b64(text) }) };
    seen.sockets.push(mine);
    socket.onClose(() => { mine.closed = true; });
    socket.onMessage((raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'data') msg.text = Buffer.from(msg.data, 'base64').toString();
      seen.sent.push(msg);
      if (deaf(seen)) return;
      if (msg.type === 'tmux') say({ type: 'tmux', id: msg.id, installed: true, sessions: [{ id: '$7', name: 'logs', windows: 1, activeAt: Date.now(), command: 'bash' }] });
      if (msg.type === 'open') say({ type: 'opened', ch: msg.ch });
    });
    say({ type: 'status', status: 'connected', resume: resumed || `console-${seen.sockets.length}`, ...(resumed ? { resumed: ['main'] } : {}) });
    if (!resumed) { say({ type: 'opened', ch: 'main' }); mine.print('ops@api-01:~$ '); }
  });
  await page.goto(url);
  const cdp = await page.context().newCDPSession(page);
  const finger = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  return {
    seen, finger,
    keys: () => seen.sent.filter((m) => m.type === 'data').map((m) => m.text).join(''),
    compose: async (word) => { for (let i = 1; i <= word.length; i += 1) await cdp.send('Input.imeSetComposition', { text: word.slice(0, i), selectionStart: i, selectionEnd: i }); },
    commit: (text) => cdp.send('Input.insertText', { text }),
    drag: async (from, to) => {
      await finger('touchStart', from);
      for (let i = 1; i <= 10; i += 1) await finger('touchMove', [from[0], from[1] + ((to[1] - from[1]) * i) / 10]);
      await page.waitForTimeout(150); // held still at the end, so it does not roll on
      await finger('touchEnd');
    },
  };
}
const key = (page, name) => page.getByRole('toolbar', { name: 'Terminal keys' }).getByRole('button', { name, exact: true });
const terminal = (page) => page.locator('.xterm-rows:visible');
const prompt = (page) => expect(terminal(page)).toContainText('ops@api-01');
const field = (page) => page.locator('.xterm-helper-textarea:focus');

test('words being composed reach the shell letter by letter, and corrections replace them', async ({ page }) => {
  const phone = await setup(page);
  await prompt(page);
  // Nothing brings up the keyboard before somebody asks for it.
  await expect(field(page)).toHaveCount(0);
  await page.touchscreen.tap(200, 300);
  await expect(field(page)).toHaveCount(1);
  await phone.compose('dokc');
  await expect.poll(phone.keys).toBe('dokc');
  await phone.commit('docker ');
  await expect.poll(phone.keys).toBe('dokc\x7f\x7fcker ');
  // The key bar works in the middle of a word, and the keyboard stays open.
  await phone.compose('com');
  await key(page, 'Tab').tap();
  await expect.poll(phone.keys).toBe('dokc\x7f\x7fcker com\t');
  await expect(field(page)).toHaveCount(1);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await expect.poll(phone.keys).toBe('dokc\x7f\x7fcker com\t\x7f\r');
});

test('Ctrl holds for one key, or stays when it is locked', async ({ page }) => {
  const phone = await setup(page);
  await prompt(page);
  await page.touchscreen.tap(200, 300);
  await key(page, 'Ctrl').tap();
  await expect(key(page, 'Ctrl')).toHaveAttribute('aria-pressed', 'true');
  await phone.compose('r');
  await expect(key(page, 'Ctrl')).toHaveAttribute('aria-pressed', 'false');
  await phone.commit('x');
  await expect.poll(phone.keys).toBe('\x12x');
  await key(page, 'Ctrl').tap();
  await key(page, 'Ctrl').tap();
  await key(page, 'Arrow left').tap();
  await key(page, 'Arrow left').tap();
  await expect.poll(phone.keys).toBe('\x12x\x1b[1;5D\x1b[1;5D');
  await key(page, 'Ctrl, locked').tap();
  await key(page, 'Ctrl+C').tap();
  await key(page, 'More keys').tap();
  await key(page, 'Shift+Tab').tap();
  await key(page, 'F10').tap();
  await expect.poll(phone.keys).toBe('\x12x\x1b[1;5D\x1b[1;5D\x03\x1b[Z\x1b[21~');
});

test('Shift from the key bar counts for the arrows, a letter and Enter', async ({ page }) => {
  const phone = await setup(page);
  await prompt(page);
  await page.touchscreen.tap(200, 300);
  await key(page, 'Shift').tap();
  await key(page, 'Arrow left').tap();
  await key(page, 'Arrow left').tap();
  await expect.poll(phone.keys).toBe('\x1b[1;2D\x1b[D');
  await key(page, 'Shift').tap();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await key(page, 'Shift').tap();
  await phone.commit('a');
  await expect.poll(phone.keys).toBe('\x1b[1;2D\x1b[D\n\rA');
  await expect(key(page, 'Shift')).toHaveAttribute('aria-pressed', 'false');
});

test('a tap opens the link under it here, and a program with the mouse never sees it', async ({ page }) => {
  const phone = await setup(page);
  await prompt(page);
  await page.evaluate(() => { window.opened = []; window.open = (url) => { window.opened.push(url); return null; }; });
  const opened = () => page.evaluate(() => window.opened.splice(0));
  const [{ print }] = phone.seen.sockets;
  const tapRow = async (text) => {
    const row = await terminal(page).locator('div', { hasText: text }).first().boundingBox();
    await page.touchscreen.tap(row.x + 30, row.y + row.height / 2);
  };
  print('\x1b[?1049h\x1b[H\x1b[?1002h\x1b[?1006hhttps://x.dev/pull/504\r\n\x1b]8;;https://x.dev/named\x1b\\Named link\x1b]8;;\x1b\\\r\nplain text');
  await expect(terminal(page)).toContainText('plain text');
  await tapRow('pull/504');
  await expect.poll(opened).toEqual(['https://x.dev/pull/504']);
  await tapRow('Named link');
  await expect.poll(opened).toEqual(['https://x.dev/named']);
  // The same spot again, and after the program has drawn something else there.
  await tapRow('Named link');
  await expect.poll(opened).toEqual(['https://x.dev/named']);
  print('\x1b[2;1Hhttps://x.dev/new');
  await expect(terminal(page)).toContainText('x.dev/new');
  await tapRow('x.dev/new');
  await expect.poll(opened).toEqual(['https://x.dev/new']);
  expect(phone.keys()).toBe('');
  await tapRow('plain text');
  await expect.poll(phone.keys).toMatch(/^\x1b\[<0;\d+;3M\x1b\[<0;\d+;3m$/);
  expect(await opened()).toEqual([]);
});

test('a finger scrolls the history, a program, and one that uses the mouse', async ({ page }) => {
  const phone = await setup(page);
  await prompt(page);
  const [{ print }] = phone.seen.sockets;
  print(Array.from({ length: 200 }, (_, i) => `line ${i}\r\n`).join(''));
  await expect(terminal(page)).toContainText('line 199');
  await phone.drag([200, 200], [200, 600]);
  await expect(terminal(page)).not.toContainText('line 199');
  expect(phone.keys()).toBe('');

  print('\x1b[?1049hless');
  await expect(terminal(page)).toContainText('less');
  await phone.drag([200, 500], [200, 300]);
  await expect.poll(phone.keys).toMatch(/^(\x1b\[B){8,16}$/);
  const from = phone.keys().length;
  print('\x1b[?1000h\x1b[?1006hhtop');
  await expect(terminal(page)).toContainText('htop');
  await phone.drag([200, 300], [200, 500]);
  await expect.poll(() => phone.keys().slice(from)).toMatch(/^(\x1b\[<64;\d+;\d+M){2,6}$/);
  const taps = phone.keys().length;
  await page.touchscreen.tap(200, 300);
  await expect.poll(() => phone.keys().slice(taps)).toMatch(/^\x1b\[<0;\d+;\d+M\x1b\[<0;\d+;\d+m$/);
});

test('holding a word selects it, and its end can be dragged on before copying', async ({ page }) => {
  const phone = await setup(page);
  await prompt(page);
  phone.seen.sockets[0].print('\r\nsee /etc/nginx/nginx.conf now\r\nsecond line');
  await expect(terminal(page)).toContainText('second line');
  const box = await terminal(page).boundingBox();
  const row = await terminal(page).locator('div').nth(1).boundingBox();
  const at = [box.x + 80, row.y + row.height / 2];
  await phone.finger('touchStart', at);
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  await expect(bar).toBeVisible();
  await phone.finger('touchEnd');
  await bar.getByRole('button', { name: 'Copy', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('/etc/nginx/nginx.conf');
  await expect(bar).toHaveCount(0);

  await phone.finger('touchStart', at);
  await expect(bar).toBeVisible();
  await phone.finger('touchEnd');
  const grip = await page.locator('[data-grip=end]').boundingBox();
  await phone.finger('touchStart', [grip.x + 10, grip.y + 10]);
  await phone.finger('touchMove', [grip.x + 10, grip.y + 10 + row.height]);
  await phone.finger('touchEnd');
  await bar.getByRole('button', { name: 'Copy', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('/etc/nginx/nginx.conf now\nsecond line');

  // Typing drops the selection, and its buttons with it.
  await phone.finger('touchStart', at);
  await expect(bar).toBeVisible();
  await phone.finger('touchEnd');
  await key(page, 'Tab').tap();
  await expect(bar).toHaveCount(0);
});

test('a dropped connection goes on in the same shell without a trace', async ({ page }) => {
  const phone = await setup(page);
  await prompt(page);
  const { seen } = phone;
  seen.sockets[0].drop();
  await expect.poll(() => seen.connects.length).toBe(2);
  expect(seen.connects[1].resume).toBe('console-1');
  await expect.poll(() => seen.sent.filter((m) => m.type === 'resume')).toEqual([{ type: 'resume', received: { main: 'ops@api-01:~$ '.length } }]);
  seen.sockets[1].print('still here');
  await expect(terminal(page)).toContainText('ops@api-01:~$ still here');
  await expect(terminal(page)).not.toContainText('reconnected');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a connection that drops while it is still setting up finishes that when it is back', async ({ page }) => {
  // The first socket hears nothing: neither the question for tmux sessions nor the second shell.
  const saved = { ...entry(1), identity: 'e'.repeat(64), selected: 1, tabs: [{ kind: 'shell' }, { kind: 'tmux', name: 'logs' }, { kind: 'shell', number: 2 }] };
  const { seen } = await setup(page, { servers: [saved], deaf: ({ sockets }) => sockets.length === 1 });
  await expect.poll(() => seen.sent.some((m) => m.type === 'tmux')).toBe(true);
  const from = seen.sent.length;
  seen.sockets[0].drop();
  await expect.poll(() => seen.sent.slice(from).filter((m) => m.type === 'open').map(({ kind, session }) => ({ kind, session }))
    .sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([{ kind: 'shell', session: undefined }, { kind: 'tmux', session: '$7' }]);
  await expect(page.getByRole('tab', { name: 'logs' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Shell 2' })).toBeVisible();
  await expect(page.getByText(/not found|unavailable/)).toHaveCount(0);
});

test('when the shells are gone, a phone starts a new one and says so', async ({ page }) => {
  const phone = await setup(page, { gone: () => true });
  await prompt(page);
  phone.seen.sockets[0].drop();
  await expect(page.getByText(/shells ended while the connection was gone. This is a new one/)).toBeVisible();
  await expect(terminal(page)).toContainText('reconnected');
  expect(phone.seen.connects.map((c) => c.resume)).toEqual([undefined, 'console-1', undefined]);
});

test('one bar holds the servers and the actions, and nothing sticks out', async ({ page }) => {
  const { seen } = await setup(page);
  await prompt(page);
  await page.getByRole('button', { name: 'Servers, api-01' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Storefront' });
  await expect(sheet.getByRole('button', { name: 'api-01, Connected' })).toHaveAttribute('aria-current', 'true');
  await sheet.getByRole('button', { name: 'db-01, On demand' }).tap();
  await expect(page.getByRole('button', { name: 'Servers, db-01' })).toBeVisible();
  await expect.poll(() => seen.connects.length).toBe(2);
  // Output elsewhere shows on the button that leads there.
  seen.sockets[0].print('done');
  await page.getByRole('button', { name: 'Servers, db-01' }).tap();
  await expect(sheet.getByRole('button', { name: 'api-01, Connected' })).toHaveAccessibleDescription('New output');
  await sheet.getByRole('button', { name: 'Add a server' }).tap();
  await page.getByRole('button', { name: 'Open web-01' }).tap();
  await expect(page.getByRole('button', { name: 'Servers, web-01' })).toBeVisible();
  await expect.poll(() => seen.project.layout.servers.length).toBe(3);
  await page.getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('menuitem', { name: 'Close server' }).tap();
  await page.getByRole('button', { name: 'Close server', exact: true }).tap();
  await expect.poll(() => seen.project.layout.servers.length).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('the open tab is in view with its close button, however many there are', async ({ page }) => {
  await setup(page);
  await prompt(page);
  const plus = page.getByRole('button', { name: 'New shell or tmux session' });
  for (const number of [2, 3, 4]) {
    await plus.tap();
    await page.getByRole('button', { name: /^New shell/ }).last().tap();
    const close = page.getByRole('button', { name: `Close Shell ${number}` });
    await expect(close).toBeVisible();
    const [x, right] = [await close.boundingBox(), (await plus.boundingBox()).x];
    expect(x.x + x.width).toBeLessThanOrEqual(right + 1);
  }
});

test('Back keeps the sessions, and asks where that is not possible', async ({ page }) => {
  const { seen } = await setup(page, { url: '/welcome' });
  await page.getByRole('button', { name: 'Open navigation' }).tap();
  await page.getByRole('link', { name: 'SSH Workspaces' }).tap();
  await page.getByRole('link', { name: 'Resume' }).tap();
  await prompt(page);
  // The list of workspaces is the same page, so going there ends them.
  await page.evaluate(() => window.history.back());
  await page.getByRole('dialog', { name: 'Close workspace?' }).getByRole('button', { name: 'Cancel' }).tap();
  await prompt(page);
  expect(seen.sockets[0].closed).toBe(false);

  await page.goto('/welcome');
  await page.evaluate(() => { window.history.pushState({}, '', '/ssh/8'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await prompt(page);
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole('button', { name: /Restore workspace Storefront/ }).tap();
  await prompt(page);
  expect(seen.sockets[1].closed).toBe(false);
  expect(seen.connects).toHaveLength(2);
});

test('the console of a VM is a page of its own, and Back asks before it ends', async ({ page }) => {
  const { seen } = await setup(page, { url: '/vm/1~pve1/101' });
  await page.getByRole('button', { name: 'SSH', exact: true }).tap();
  await expect(page).toHaveURL(/\/ssh\/1~pve1\/101/);
  await prompt(page);
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Close console' }).tap();
  await expect(page).toHaveURL(/\/vm\/1~pve1\/101$/);
  await expect.poll(() => seen.sockets[0].closed).toBe(true);
});

test('the key bar reaches the screen of a VM, and a repeating key does not repeat Ctrl', async ({ page }) => {
  // noVNC does not accept a mocked socket, so this stands in for it and notes the keys pressed.
  await page.route('**/@novnc_novnc.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.pressed = [];
    export default class RFB extends EventTarget {
      constructor() { super(); setTimeout(() => this.dispatchEvent(new Event('connect'))); }
      sendKey(keysym, code, down) { if (down !== false) window.pressed.push(keysym); }
      disconnect() {}
    }` }));
  await setup(page, { url: '/vnc/1~pve1/101?name=api-01' });
  await expect(page.getByRole('status')).toHaveText('Connected');
  const pressed = () => page.evaluate(() => window.pressed);
  const [CTRL, DELETE] = [0xffe3, 0xffff];
  await key(page, 'Ctrl+C').tap();
  await expect.poll(pressed).toEqual([CTRL, 0x63]);
  await key(page, 'More keys').tap();
  await key(page, 'Ctrl').tap();
  await key(page, 'Delete').dispatchEvent('pointerdown');
  await expect.poll(async () => (await pressed()).length).toBeGreaterThan(7);
  await key(page, 'Delete').dispatchEvent('pointerup');
  // Ctrl for the first one only.
  const keys = (await pressed()).slice(2);
  expect(keys.slice(0, 2)).toEqual([CTRL, DELETE]);
  expect(keys.slice(2).every((keysym) => keysym === DELETE)).toBe(true);
});

test.describe('in Firefox for Android', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0' });
  test('the menu explains how to install the portal as an app', async ({ page }) => {
    await setup(page, { url: '/welcome' });
    await page.getByRole('button', { name: 'Open navigation' }).tap();
    await page.getByRole('button', { name: 'Install app' }).tap();
    await expect(page.getByRole('dialog', { name: 'Install Homelabrrr' })).toContainText('Add app to Home screen');
  });
});
