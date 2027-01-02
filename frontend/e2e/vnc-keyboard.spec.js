import { test, expect } from '@playwright/test';

// A VNC server that lets everyone in, shows nothing and notes the keys it is sent.
// It lives in the page: noVNC refuses the sockets of routeWebSocket().
function fakeVncServer() {
  const Real = window.WebSocket;
  window.vncKeys = [];
  const lengths = { 0: () => 20, 2: (v) => 4 + 4 * v.getUint16(2), 3: () => 10, 4: () => 8, 5: () => 6, 6: (v) => 8 + v.getUint32(4) };
  const hello = new TextEncoder().encode('RFB 003.008\n');
  const screen = [2, 128, 1, 224, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0, 0, 0, 0, 4, 116, 101, 115, 116];
  window.WebSocket = class {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url, protocols) {
      if (!url.endsWith('/api/vnc')) return new Real(url, protocols);
      Object.assign(this, { binaryType: 'arraybuffer', protocol: 'binary', readyState: 0, onopen: null, onmessage: null, onerror: null, onclose: null, step: 0 });
      setTimeout(() => { this.readyState = 1; this.onopen?.({}); this.answer(hello); }, 20);
    }
    answer(bytes) { setTimeout(() => this.onmessage?.({ data: new Uint8Array(bytes).buffer })); }
    send(data) {
      const bytes = new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength).slice();
      const replies = [[1, 1], [0, 0, 0, 0], screen];
      if (this.step < replies.length) { this.answer(replies[this.step]); this.step += 1; return; }
      for (let at = 0; at < bytes.length;) {
        const view = new DataView(bytes.buffer, at);
        if (view.getUint8(0) === 4) window.vncKeys.push(`${view.getUint8(1) ? '+' : '-'}${view.getUint32(4).toString(16)}`);
        at += lengths[view.getUint8(0)](view);
      }
    }
    close() { this.readyState = 3; setTimeout(() => this.onclose?.({ code: 1000, wasClean: true })); }
  };
}

async function open(page, path) {
  await page.route('**/api/**', (route) => {
    const at = new URL(route.request().url()).pathname;
    const json = (value) => route.fulfill({ json: value });
    if (at === '/api/auth/me') return json({ id: 7, username: 'maja', isAdmin: false, twoFactorEnabled: true, permissions: {} });
    if (at.endsWith('/status')) return json({ node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', type: 'qemu', status: 'running', uptime: 86400, assigned: true });
    if (at.endsWith('/vnc-ticket')) return json({ ticket: 'ticket', token: 'token' });
    if (at.endsWith('/config')) return json({});
    return json([]);
  });
  await page.addInitScript(fakeVncServer);
  await page.goto(path);
}
const keys = (page, from) => page.evaluate((at) => window.vncKeys.slice(at), from);
const screen = (page) => page.getByRole('application', { name: /Screen of web-01/ });
const typed = (text) => [...text].flatMap((letter) => [`+${letter.charCodeAt(0).toString(16)}`, `-${letter.charCodeAt(0).toString(16)}`]);

for (const [where, path] of [['its own page', '/vnc/2~pve/101?name=web-01'], ['the VM page', '/vm/2~pve/101/console/vnc']]) {
  test(`on ${where}, what is typed after connecting goes to the VM, and there is a way out`, async ({ page }) => {
    await open(page, path);
    await expect(screen(page)).toBeFocused();
    await page.keyboard.type('ls');
    await expect.poll(() => keys(page)).toEqual(typed('ls'));

    // Tab belongs to the VM, so the page says how to leave, and lets go of Shift on the way.
    await page.keyboard.press('Tab');
    await expect(screen(page)).toBeFocused();
    await expect(page.getByText(/Keys go to the VM\. Shift\+F12 to leave/)).toBeVisible();
    await page.keyboard.press('Shift+F12');
    const way = page.getByRole('button', { name: 'Type into the VM' });
    await expect(way).toBeFocused();
    await expect.poll(() => keys(page, 4)).toEqual(['+ff09', '-ff09', '+ffe1', '-ffe1']);

    // The screen is one of the stops of Tab.
    for (let i = 0; i < 6 && !await screen(page).evaluate((el) => el === document.activeElement); i += 1) await page.keyboard.press('Tab');
    await expect(screen(page)).toBeFocused();
    // The toolbar does not take the keyboard away from someone using the mouse.
    await page.getByRole('button', { name: 'Ctrl+Alt+Del' }).click();
    await expect(screen(page)).toBeFocused();
    await page.keyboard.type('x');
    await expect.poll(() => keys(page, -2)).toEqual(typed('x'));
  });
}

test('SSH opens beside a screen that is connected in the page', async ({ page }) => {
  await open(page, '/vm/2~pve/101/console/vnc');
  await expect(screen(page)).toBeFocused();
  await page.locator('header').getByRole('button', { name: 'SSH', exact: true }).click();
  await expect(page.getByRole('group', { name: /Move SSH to web-01/ })).toBeVisible();
  await expect(screen(page)).toBeVisible();
  await expect(page).toHaveURL(/\/vm\/2~pve\/101\/console\/vnc$/);
});

test('a console that connects does not take the keyboard from an open menu', async ({ page }) => {
  let connect;
  const waiting = new Promise((resolve) => { connect = resolve; });
  await open(page, '/vm/2~pve/101');
  await page.route('**/vnc-ticket', async (route) => { await waiting; return route.fulfill({ json: { ticket: 'ticket', token: 'token' } }); });
  await page.getByRole('link', { name: 'Console', exact: true }).click();
  await page.getByRole('button', { name: 'Power', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Reboot' })).toBeFocused();
  connect();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Type into the VM' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Reboot' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Type into the VM' }).click();
  await expect(screen(page)).toBeFocused();
});

test('Paste types the clipboard into the VM, and asks for the text where the browser keeps it', async ({ page }) => {
  await page.addInitScript(() => { navigator.clipboard.readText = () => (window.copied === undefined ? Promise.reject(new Error('denied')) : Promise.resolve(window.copied)); });
  await open(page, '/vnc/2~pve/101?name=web-01');
  await expect(screen(page)).toBeFocused();
  await page.getByRole('button', { name: 'Paste' }).click();
  const dialog = page.getByRole('dialog', { name: 'Paste into the VM' });
  await expect(dialog.getByLabel('Text for the VM')).toBeFocused();
  await dialog.getByLabel('Text for the VM').fill('hi');
  await dialog.getByRole('button', { name: 'Type it into the VM' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => keys(page, -4)).toEqual(typed('hi'));
  await page.evaluate(() => { window.copied = 'ok'; });
  await page.getByRole('button', { name: 'Paste' }).click();
  await expect.poll(() => keys(page, -4)).toEqual(typed('ok'));
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test('the screen has a name and leaves the keyboard alone', async ({ page }) => {
    await open(page, '/vnc/2~pve/101?name=web-01');
    await expect(screen(page)).toBeVisible();
    await expect(screen(page)).not.toBeFocused();
    await expect(page.getByText('Type into the VM')).toHaveCount(0);
  });
});
