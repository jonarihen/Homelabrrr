import { test, expect } from '@playwright/test';

test.use({ timezoneId: 'Europe/Copenhagen', viewport: { width: 1440, height: 1100 } });

const GB = 1024 ** 3;
const END = Date.parse('2026-12-29T11:20:00+01:00') / 1000;
// CPU climbs 1% per sample; samples 20-29 are missing (the VM was off).
const rows = (step) => Array.from({ length: 61 }, (_, i) => ({
  time: END - (60 - i) * step,
  ...(i >= 20 && i < 30 ? {} : { cpu: i / 100, mem: 2 * GB, maxmem: 8 * GB, netin: 2048, netout: 1024, diskread: 0, diskwrite: 4096 }),
}));

async function openVm(page, rrd) {
  const asked = [];
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { id: 7, username: 'operator', isAdmin: false, twoFactorEnabled: true, permissions: {} } });
    if (url.pathname.endsWith('/status')) return route.fulfill({ json: { node: 'pve', nodeRef: '2~pve', vmid: 101, name: 'web-01', status: 'running', type: 'qemu', cpus: 4, maxmem: 8 * GB, mem: 2 * GB } });
    if (url.pathname.endsWith('/rrddata')) { asked.push(url.searchParams.get('timeframe')); return rrd(route, asked.at(-1)); }
    if (url.pathname.endsWith('/config') || url.pathname.includes('/ssh/config/')) return route.fulfill({ json: {} });
    if (url.pathname.endsWith('/ip-management')) return route.fulfill({ json: { interfaces: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/vm/2~pve/101/graphs');
  return asked;
}
const graph = (page, name) => page.getByRole('group', { name: new RegExp(`^${name} graph`) });
const reading = (page, name) => page.getByRole('region', { name, exact: true }).getByTestId('reading');

test('graphs have a value scale, a time scale, and read the same moment everywhere', async ({ page }) => {
  const asked = await openVm(page, (route, timeframe) => route.fulfill({ json: rows(timeframe === 'hour' ? 60 : 1800) }));
  await expect(page.getByText('Tue 29 Dec, 10:20–11:20, one sample per minute.')).toBeVisible();
  const cpu = page.getByRole('region', { name: 'CPU', exact: true });
  for (const label of ['0%', '20%', '40%', '60%', '10:30', '11:00']) await expect(cpu.locator('svg text', { hasText: new RegExp(`^${label}$`) })).toHaveCount(1);
  await expect(cpu.getByRole('row', { name: /Usage/ })).toContainText('60.0%');

  await expect(reading(page, 'CPU')).toHaveCount(0);
  const box = await graph(page, 'CPU').boundingBox();
  const plotLeft = box.x + 68;
  const plotWidth = box.width - 68 - 12;
  await page.mouse.move(plotLeft + plotWidth * 0.5, box.y + 80);
  await expect(reading(page, 'CPU')).toContainText('Tue 29 Dec, 10:50');
  await expect(reading(page, 'CPU')).toContainText('30.0%');
  await expect(reading(page, 'Memory')).toContainText('25.0% · 2.00 GB of 8.00 GB');
  await expect(reading(page, 'Network')).toContainText('2.0 KB/s');
  await expect(reading(page, 'Disk')).toContainText('4.0 KB/s');

  // Downtime reads as missing, not as 0%.
  await page.mouse.move(plotLeft + plotWidth * 0.42, box.y + 80);
  await expect(reading(page, 'CPU')).toContainText('no data');
  await page.mouse.move(box.x, box.y - 60);
  await expect(reading(page, 'CPU')).toHaveCount(0);

  await page.getByRole('button', { name: 'Show the last 24 hours' }).click();
  await expect(page.getByText(/one sample per 30 minutes/)).toBeVisible();
  expect(new Set(asked)).toEqual(new Set(['hour', 'day']));
});

test('graphs are readable by keyboard and as a table', async ({ page }) => {
  await openVm(page, (route) => route.fulfill({ json: rows(60) }));
  await graph(page, 'CPU').focus();
  await page.keyboard.press('End');
  await expect(reading(page, 'CPU')).toContainText('60.0%');
  await page.keyboard.press('ArrowLeft');
  await expect(reading(page, 'CPU')).toContainText('59.0%');
  await page.keyboard.press('Escape');
  await expect(reading(page, 'CPU')).toHaveCount(0);

  await page.getByText('Show the values as a table').click();
  await expect(page.getByRole('row', { name: /Tue 29 Dec, 11:20/ })).toContainText('60.0%');
  await expect(page.getByRole('row', { name: /Tue 29 Dec, 10:45/ })).toContainText('—');
});

test('a failed load says so and can be retried', async ({ page }) => {
  let broken = true;
  await openVm(page, (route) => (broken ? route.fulfill({ status: 502, json: { error: 'down' } }) : route.fulfill({ json: rows(60) })));
  await expect(page.getByText('Could not load the performance data.')).toBeVisible();
  broken = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(graph(page, 'CPU')).toBeVisible();
});
