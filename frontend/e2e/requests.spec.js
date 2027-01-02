import { test, expect } from '@playwright/test';

const vm = { node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', type: 'qemu', status: 'running', maxcpu: 2, maxmem: 2 ** 31, canDelete: true, canGrowDisk: true };
const quota = { usage: { cores: 2, memoryGb: 2, diskGb: 32 }, limits: { maxCores: null, maxMemoryGb: null, maxStorageGb: 100 } };
const open = (over) => ({ id: 1, kind: 'quota', title: 'Higher limit: 500 GB storage', reason: 'For the photo archive', wanted: { storageGb: 500 }, username: 'maja', problem: '', createdAt: '2027-01-02T10:00:00Z', ...over });

async function portal(page, path, { admin = false, routes = {}, ...data } = {}) {
  const state = { mine: [], toDecide: [], news: [], vms: [vm], sent: [], ...data };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname.replace('/api', '');
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    const key = `${request.method()} ${at}`;
    if (routes[key]) { state.sent.push([key, request.postDataJSON()]); const [status, body] = routes[key](state); return json(body, status); }
    if (at === '/auth/me') return json({ id: 7, username: admin ? 'boss' : 'maja', isAdmin: admin, twoFactorEnabled: true, permissions: {} });
    if (at === '/requests/summary') return json({ waiting: state.toDecide.map(({ id, username, title }) => ({ id, username, title })), news: state.news });
    if (key === 'GET /requests') return json({ mine: state.mine, toDecide: state.toDecide });
    if (key === 'POST /requests/news/seen') { const { ids } = request.postDataJSON(); state.news = state.news.filter((item) => !ids.includes(item.id)); return json({ ok: true }); }
    if (request.method() === 'POST' && at.startsWith('/requests')) {
      state.sent.push([key, request.postDataJSON()]);
      if (at.endsWith('/withdraw')) state.mine[0].state = 'withdrawn';
      if (/approve|decline/.test(at)) state.toDecide = state.toDecide.filter((row) => !at.includes(`/${row.id}/`));
      return json({ id: 9 }, 201);
    }
    if (at === '/vms') return json(state.vms);
    if (at === '/provision/quota') return json(quota);
    if (at.endsWith('/status') && at.startsWith('/vms')) return json(vm);
    if (at.endsWith('/config')) return json({ boot: 'order=scsi0', scsi0: 'local-lvm:vm-101-disk-0,size=32G' });
    if (at.endsWith('/exposure')) return json({ addresses: ['192.0.2.21'], complete: true, portForwards: [], websites: [], publicIps: [] });
    if (at.startsWith('/portal/status')) return json({ overall: 'operational', hostsTotal: 1, hostsOnline: 1 });
    if (at === '/admin/readiness') return json({ checks: [], summary: { ok: 1, total: 1, warn: 0, missing: 0 } });
    return json([]);
  });
  await page.goto(path);
  return state;
}

test('reaching a limit leads to asking for exactly what is missing', async ({ page }) => {
  const state = await portal(page, '/vm/2~pve/101/settings', { routes: {
    'PUT /vms/2~pve/101/resize-disk': () => [403, { error: 'Storage quota exceeded: 32/100 GB allocated, request needs 268 GB more', needs: { userId: 7, storageGb: 300 } }],
  } });
  await page.getByRole('button', { name: 'Grow disk scsi0' }).click();
  await page.getByLabel('New size in GB').fill('300');
  await page.getByRole('button', { name: 'Grow disk', exact: true }).click();
  await expect(page.getByText('You have reached your limit')).toBeVisible();
  await page.getByRole('button', { name: 'Ask for a higher limit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask for a higher limit' });
  await expect(dialog.getByLabel('New limit: storage in GB')).toHaveValue('300');
  await expect(dialog.getByText('Now 100 GB, 32 GB in use. Leave it empty to keep it.')).toBeVisible();
  await expect(dialog.getByRole('spinbutton')).toHaveCount(1); // the other limits do not exist
  await dialog.getByLabel('What do you need it for?').fill('The photo archive');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Your request is sent.')).toBeVisible();
  // Only the request went out: the form below it was not sent again.
  expect(state.sent.map(([key]) => key)).toEqual(['PUT /vms/2~pve/101/resize-disk', 'POST /requests']);
  expect(state.sent[1][1]).toEqual({ kind: 'quota', wanted: { storageGb: 300 }, reason: 'The photo archive' });
});

test('a port forward is asked for where it is missing, with the VM filled in', async ({ page }) => {
  const state = await portal(page, '/vm/2~pve/101/networking');
  await page.getByRole('button', { name: 'Ask for a port forward' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask for a port forward: web-01' });
  await dialog.getByLabel('Port in the VM').fill('25565');
  await dialog.getByLabel('What do you need it for?').fill('A game server');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.sent[0][1]).toEqual({ kind: 'port_forward', wanted: { port: 25565, protocol: 'tcp' }, reason: 'A game server', node: '2~pve', vmid: 101 });
});

test('somebody without a VM is shown the way to one', async ({ page }) => {
  const state = await portal(page, '/welcome', { vms: [] });
  await expect(page.getByText('You have no VM yet')).toBeVisible();
  await page.getByRole('button', { name: 'Ask to create VMs' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask for permission' });
  await expect(dialog.getByLabel('I want to')).toHaveValue('can_provision');
  await dialog.getByLabel('What do you need it for?').fill('To learn Linux');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect.poll(() => state.sent.length).toBe(1);
  expect(state.sent[0][1]).toEqual({ kind: 'right', wanted: { right: 'can_provision' }, reason: 'To learn Linux' });
});

test('one\'s own requests with their answers, and taking one back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const state = await portal(page, '/requests', { mine: [
    { id: 3, title: 'Port forward: 25565/tcp to web-01', reason: 'x', state: 'open', answer: '', granted: '', createdAt: '2027-01-02T10:00:00Z', decidedAt: null, decidedBy: '' },
    { id: 2, title: '<b>Not bold</b>', reason: 'x', state: 'declined', answer: 'Not this\nyear', granted: '', createdAt: '2027-01-01T10:00:00Z', decidedAt: '2027-01-01T12:00:00Z', decidedBy: 'boss' },
  ] });
  await expect(page.getByText('<b>Not bold</b>')).toBeVisible();
  await expect(page.getByText('Declined', { exact: true })).toBeVisible();
  await expect(page.getByText(/answered .+ by boss/).locator('time').last()).toHaveAttribute('datetime', '2027-01-01T12:00:00.000Z');
  await page.getByRole('button', { name: 'Withdraw: Port forward: 25565/tcp to web-01' }).click();
  await expect(page.getByText('Withdrawn', { exact: true })).toBeVisible();
  expect(state.sent[0][0]).toBe('POST /requests/3/withdraw');
  expect(await page.evaluate(() => document.querySelector('main').scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('button', { name: 'New request' }).click();
  const dialog = page.getByRole('dialog', { name: 'New request' });
  await dialog.getByLabel('What do you need?').selectOption('port_forward');
  await dialog.getByLabel('VM', { exact: true }).selectOption('web-01');
  await dialog.getByLabel('What do you need?').selectOption('other');
  await dialog.getByLabel('What is it about?').fill('A new image');
  await dialog.getByLabel('What do you need it for?').fill('Debian 13');
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.sent[1][1]).toEqual({ kind: 'other', wanted: { subject: 'A new image' }, reason: 'Debian 13' });
});

test('news stay on the overview until they have been seen', async ({ page }) => {
  await portal(page, '/welcome', { news: [{ id: 5, title: 'Your request was approved: higher limit', body: 'Higher limit: 500 GB storage\nYour limit is now 200 GB storage.', path: '/provision', createdAt: '2027-01-02T10:00:00Z' }] });
  await expect(page.getByText('Your limit is now 200 GB storage.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Your request was approved: higher limit')).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByRole('heading', { name: 'News for you' })).toHaveCount(0);
});

test('an administrator sees who waits, gives less than asked for, and needs a reason to decline', async ({ page }) => {
  const state = await portal(page, '/welcome', { admin: true, toDecide: [open(), open({ id: 2, kind: 'other', title: 'A new image', wanted: { subject: 'A new image' }, username: 'nils', problem: 'It did not work' })], routes: {
    'GET /requests/1/choices': () => [200, { limits: [{ key: 'storageGb', now: 100, used: 32 }] }],
    'GET /requests/2/choices': () => [200, {}],
  } });
  await expect(page.getByRole('heading', { name: '2 requests wait for your answer' })).toBeVisible();
  const menu = page.getByRole('link', { name: /^Requests 2/ });
  await menu.click();
  await expect(page.getByText('Could not be approved: It did not work')).toBeVisible();
  await page.getByRole('button', { name: /^Answer maja/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Request from maja' });
  await expect(dialog.getByText('Asked for 500. The limit is 100 now, and 32 is in use.')).toBeVisible();
  await dialog.getByLabel('Storage in GB').fill('200');
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved. maja is told.')).toBeVisible();
  await expect(page.getByRole('link', { name: /^Requests 1/ })).toBeVisible();

  await page.getByRole('button', { name: /^Answer nils/ }).click();
  const second = page.getByRole('dialog', { name: 'Request from nils' });
  await expect(second.getByRole('button', { name: 'Mark as done' })).toBeEnabled();
  await second.getByRole('button', { name: 'Decline' }).click();
  await expect(second.getByRole('alert')).toContainText('write a short reason');
  await second.getByLabel('Answer to nils').fill('We have one already');
  await second.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByText('Nobody is waiting for an answer.')).toBeVisible();
  const posted = state.sent.filter(([key]) => key.startsWith('POST'));
  expect(posted).toEqual([
    ['POST /requests/1/approve', { values: { storageGb: 200 }, answer: '' }],
    ['POST /requests/2/decline', { answer: 'We have one already' }],
  ]);
});

test('of several limits some can be given, and one that is gone or high enough by now stays out', async ({ page }) => {
  const state = await portal(page, '/requests', { admin: true, toDecide: [open({ title: 'Higher limits', wanted: { cores: 16, memoryGb: 32, storageGb: 500 } })], routes: {
    'GET /requests/1/choices': () => [200, { limits: [{ key: 'cores', now: 4, used: 2 }, { key: 'memoryGb', now: null, used: 2 }, { key: 'storageGb', now: 600, used: 32 }] }],
  } });
  await page.getByRole('button', { name: /^Answer maja/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Processor cores')).toHaveValue('16');
  await expect(dialog.getByLabel('Memory in GB')).toBeDisabled();
  await expect(dialog.getByLabel('Storage in GB')).toHaveValue('');
  await dialog.getByLabel('Processor cores').fill('');
  await expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await dialog.getByLabel('Storage in GB').fill('700');
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.sent.at(-1)).toEqual(['POST /requests/1/approve', { values: { storageGb: 700 }, answer: '' }]);
});

test('a VM that has an owner is not replaced by one with a similar name', async ({ page }) => {
  await portal(page, '/requests', { admin: true, toDecide: [open({ kind: 'access', title: 'Access to a VM: web (100)', wanted: { what: 'vm', name: 'web (100)' }, node: '1~pve', vmid: 100 })], routes: {
    'GET /requests/1/choices': () => [200, { vms: [{ node: '2~pve', vmid: 205, name: 'web' }, { node: '2~pve', vmid: 100, name: 'other' }] }],
  } });
  await page.getByRole('button', { name: /^Answer maja/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('web (100) is not in the list: it has an owner, or its host does not answer.')).toBeVisible();
  await expect(dialog.getByLabel('VM')).toHaveValue('');
});

test('a port forward is approved on the firewall that can do it, with a free port', async ({ page }) => {
  const state = await portal(page, '/requests', { admin: true, toDecide: [open({ kind: 'port_forward', title: 'Port forward: 443/tcp to web-01', wanted: { port: 443, protocol: 'tcp', externalPort: 443, vm: 'web-01' }, node: '2~pve', vmid: 101 })], routes: {
    'GET /requests/1/choices': () => [200, { firewalls: [
      { id: 1, name: 'edge-1', externalIp: '203.0.113.1', ip: '', ready: false, problem: 'VLAN servers is not synced.', port: null },
      { id: 2, name: 'edge-2', externalIp: '203.0.113.2', ip: '192.0.2.21', ready: true, problem: '', port: 8444 },
    ] }],
  } });
  await page.getByRole('button', { name: /^Answer maja/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Firewall')).toHaveValue('2');
  await expect(dialog.getByLabel('Port outside')).toHaveValue('8444');
  await expect(dialog.getByText('Port 443 was asked for, but it is taken or reserved.')).toBeVisible();
  await dialog.getByLabel('Firewall').selectOption('1');
  await expect(dialog.getByText('VLAN servers is not synced.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await dialog.getByLabel('Firewall').selectOption('2');
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.sent.at(-1)).toEqual(['POST /requests/1/approve', { values: { firewallId: 2, port: 443, protocol: 'tcp', externalPort: 8444 }, answer: '' }]);
});
