import { test, expect } from '@playwright/test';

// Jobs that stopped halfway and the upkeep of the portal, against a mocked API.
const job = (type, id, extra) => ({ type, id, node: '1~pve1', vmid: 105, label: 'web-05', source_type: 'create', status: 'needs_review', detail: 'Portal monitoring was interrupted by a restart — reconcile it', upid: 'UPID:x', request_id: 'req-1', actor_username: 'maja', upstream_status: null, created_at: '2027-01-01T10:00:00Z', phase: 'create', ownershipReview: null, ...extra });
const made = job('provision', 31);
const unseen = job('provision', 32, { label: 'mail-01', vmid: 106, upid: '' });
const cloned = job('provision', 33, { label: 'clone-02', vmid: 107, source_type: 'template' });
const moved = job('migration', 7, { label: '1~pve1 → 2~edge1', vmid: 104, source_type: undefined });
const failed = job('provision', 29, { label: 'old', vmid: 109, status: 'error', detail: 'storage is full', upstream_status: 'stopped:no space', ownershipReview: { assignments: [{ id: 3, user_id: 4, vmid: 109 }], leases: [], history: [] } });
const data = (operations) => ({
  operations, database: { databaseBytes: 14_155_776, retentionDays: { audit: 365, jobs: 90 } }, backups: { enabled: true, latest: null, lastFullRestoreVerifiedAt: null },
  encryption: { currentKeyId: 'primary', legacyKeyCount: 0 }, encryptionRotation: { total: 0, undecryptable: 0 }, capabilities: { rotateEncryption: true },
});

async function open(page, operations, { answers = {}, isAdmin = true } = {}) {
  const sent = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api/, '');
    if (request.method() !== 'GET') {
      const body = request.postDataJSON();
      sent.push([request.method(), path, body]);
      return route.fulfill(answers[path]?.(body) || { json: {} });
    }
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, username: 'owner', isAdmin, twoFactorEnabled: true, permissions: { canManageHosts: true } } });
    return route.fulfill({ json: path === '/admin/operations' ? data(operations) : [] });
  });
  await page.goto('/admin/operations');
  return sent;
}
// The part of the page about one job; the list at the end has it too.
const stuck = (page, title) => page.getByRole('heading', { name: title }).locator('xpath=ancestor::div[contains(@class, "border")][1]');

test('without a task to check against, an administrator writes down how they know', async ({ page }) => {
  let confirmed = false;
  const sent = await open(page, [unseen], { answers: {
    '/admin/operations/provision/32/resolve': () => (confirmed ? { json: { ok: true } } : { status: 403, json: { code: 'REAUTHENTICATION_REQUIRED', error: 'x' } }),
    '/auth/reauthenticate': () => { confirmed = true; return { json: { ok: true } }; },
  } });
  const card = stuck(page, 'New VM mail-01');
  await expect(card).toContainText('The portal lost sight of the task and cannot ask about it.');
  await expect(card.getByRole('button', { name: 'Ask Proxmox' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Mark as finished' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark as finished?' });
  const field = dialog.getByLabel('How did you check it?');
  await expect(field).toHaveAttribute('maxlength', '1000');
  await field.fill('short    ');
  await dialog.getByRole('button', { name: 'Mark as finished' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Write at least 10 characters.');
  expect(sent).toEqual([]);

  await field.fill(' The task ended with OK and it boots ');
  await dialog.getByRole('button', { name: 'Mark as finished' }).click();
  const identity = page.getByRole('dialog', { name: 'Confirm your identity' });
  await identity.getByLabel('Current password').fill('fixture-password');
  await identity.getByRole('button', { name: /^Confirm/ }).click();
  await expect(page.getByText('New VM mail-01: finished.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  const body = { status: 'ready', verified: true, evidence: 'The task ended with OK and it boots' };
  expect(sent.filter(([, path]) => path.endsWith('/resolve')).map(([, , each]) => each)).toEqual([body, body]);
});

test('a refusal of the server is shown where the text was written, which stays', async ({ page }) => {
  await open(page, [unseen], { answers: { '/admin/operations/provision/32/resolve': () => ({ status: 409, json: { error: 'The VM does not carry this operation’s creation marker' } }) } });
  await stuck(page, 'New VM mail-01').getByRole('button', { name: 'Mark as finished' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark as finished?' });
  await dialog.getByLabel('How did you check it?').fill('I looked at the VM');
  await dialog.getByRole('button', { name: 'Mark as finished' }).click();
  await expect(dialog.getByRole('alert')).toContainText('creation marker');
  await expect(dialog.getByLabel('How did you check it?')).toHaveValue('I looked at the VM');
});

test('Proxmox is asked, and the answer says what comes next', async ({ page }) => {
  const sent = await open(page, [made, moved], { answers: {
    '/admin/operations/provision/31/reconcile': () => ({ json: { status: 'needs_review', upstream: { status: 'stopped', exitstatus: 'OK' } } }),
    '/admin/operations/migration/7/reconcile': () => ({ json: { status: 'needs_review', upstream: { status: 'running' } } }),
  } });
  await stuck(page, 'New VM web-05').getByRole('button', { name: 'Ask Proxmox' }).click();
  await expect(page.getByText('The task in Proxmox ended well. Look at the VM there, then mark the job as finished.')).toBeVisible();
  const migration = stuck(page, 'Migration of VM 104 from pve1 to edge1');
  await migration.getByRole('button', { name: 'Ask Proxmox' }).click();
  await expect(page.getByText('Proxmox is still working on it. Ask again later.')).toBeVisible();
  // A migration that arrived changes where the portal looks for the VM, so it is a question too.
  await migration.getByRole('button', { name: 'Mark as finished' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark as finished?' });
  await expect(dialog).toContainText('From now on the portal looks for VM 104 on edge1.');
  await dialog.getByRole('button', { name: 'Mark as finished' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent.at(-1)).toEqual(['POST', '/admin/operations/migration/7/resolve', { status: 'ok' }]);
});

test('a copied VM can only be closed, and that is asked first', async ({ page }) => {
  const sent = await open(page, [cloned]);
  const card = stuck(page, 'New VM clone-02');
  await expect(card).toContainText('it cannot complete this VM');
  await expect(card.getByRole('button', { name: 'Mark as finished' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Mark as failed' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark as failed?' });
  await expect(dialog).toContainText('Nothing is deleted in Proxmox');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(sent).toEqual([]);
  await card.getByRole('button', { name: 'Mark as failed' }).click();
  await dialog.getByRole('button', { name: 'Mark as failed' }).click();
  await expect.poll(() => sent).toEqual([['POST', '/admin/operations/provision/33/resolve', { status: 'error' }]]);
});

test('the list explains what a failed job left behind, and forgets it on request', async ({ page }) => {
  const sent = await open(page, [failed]);
  await expect(page.getByText('Nothing is stuck')).toBeVisible();
  const row = page.getByRole('row', { name: /New VM old/ });
  await expect(row).toContainText('records left');
  await row.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByText('storage is full')).toBeVisible();
  await expect(page.getByText('VM 109 still has 1 owner and 0 leases in the portal')).toBeVisible();
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('dialog')).toContainText('no VM, disk or setting is deleted in Proxmox');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect.poll(() => sent).toEqual([['DELETE', '/admin/operations/provision/29', null]]);
});

test('who is no administrator is not offered what the server refuses them', async ({ page }) => {
  await open(page, [unseen], { isAdmin: false });
  const card = stuck(page, 'New VM mail-01');
  await expect(card).toContainText('Only an administrator can mark it as finished');
  await expect(card.getByRole('button', { name: 'Mark as finished' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Mark as failed' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Back up now|Clean up now/ })).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });
  test('a stuck job fits, with its buttons in reach', async ({ page }) => {
    await open(page, [made]);
    const button = stuck(page, 'New VM web-05').getByRole('button', { name: 'Mark as failed' });
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
