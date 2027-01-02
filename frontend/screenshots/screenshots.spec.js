// Regenerates docs/screenshots/*.png against a fully mocked API (no backend,
// no real hosts). Run: npm run screenshots   (from frontend/)
import { test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const OUT = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url));
const GB = 1024 ** 3;
const admin = { id: 1, username: 'operator', isAdmin: true, twoFactorEnabled: true, require2fa: false, permissions: {} };

const vm = (vmid, name, node, status, cpu, mem, maxmem, extra = {}) => ({
  vmid, name, node, nodeRef: `1~${node}`, hostName: 'lab-cluster', type: 'qemu', status, cpu, mem: mem * GB, maxmem: maxmem * GB,
  maxcpu: 4, ...extra,
});
const soon = (d) => new Date(Date.now() + d * 864e5).toISOString();
const vms = [
  vm(101, 'web-01', 'pve1', 'running', 0.12, 1.4, 4, { lease: { hasLease: true, status: 'active', expiresAt: soon(21), daysRemaining: 21 } }),
  vm(102, 'db-01', 'pve1', 'running', 0.34, 5.8, 8, { lease: { hasLease: true, status: 'active', expiresAt: soon(40), daysRemaining: 40 } }),
  vm(103, 'media-server', 'pve2', 'running', 0.58, 3.1, 4),
  vm(104, 'k3s-node-1', 'pve2', 'running', 0.21, 2.9, 8, { lease: { hasLease: true, status: 'expiring', expiresAt: soon(3), daysRemaining: 3 } }),
  vm(105, 'build-runner', 'pve1', 'stopped', 0, 0, 4, { schedule: { enabled: true, stopTime: '23:00', startTime: '08:00', days: 31, timezone: 'Europe/Copenhagen' } }),
  vm(106, 'dns-01', 'pve1', 'running', 0.03, 0.2, 1, { type: 'lxc' }),
  vm(107, 'wiki', 'pve2', 'running', 0.05, 0.6, 2, { type: 'lxc' }),
  vm(108, 'game-server', 'pve2', 'stopped', 0, 0, 8),
];

// Repeatable noise, so a regenerated screenshot only changes with the UI.
const noise = (i, seed) => { const v = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453; return v - Math.floor(v); };
const RRD_STEP = { hour: 60, day: 1800, week: 10800, month: 43200, year: 604800 };
function rrd(timeframe) {
  const step = RRD_STEP[timeframe] || 60;
  const end = Math.floor(Date.now() / 1000 / step) * step;
  return Array.from({ length: 60 }, (_, i) => {
    const burst = i > 38 && i < 46 ? 1 : 0;
    return {
      time: end - (59 - i) * step,
      cpu: 0.07 + 0.05 * noise(i, 1) + 0.42 * burst * (0.7 + 0.3 * noise(i, 2)), maxcpu: 4,
      mem: (1.35 + 0.15 * Math.sin(i / 9) + 0.5 * burst) * GB, maxmem: 4 * GB,
      netin: 30e3 + 40e3 * noise(i, 3) + 900e3 * burst * noise(i, 4), netout: 18e3 + 25e3 * noise(i, 5) + 350e3 * burst * noise(i, 6),
      diskread: 4e3 + 9e3 * noise(i, 7) + 2.4e6 * burst * noise(i, 8), diskwrite: 40e3 + 60e3 * noise(i, 9) + 1.3e6 * burst * noise(i, 10),
    };
  });
}

const guestAgent = {
  state: 'running', canConfigure: true, restartRequired: false,
  settings: { enabled: true, freezeFs: true, fstrim: false, type: 'virtio' },
  guest: {
    agentVersion: '9.2.0', hostname: 'web-01', users: ['operator'],
    os: { name: 'Ubuntu 26.04 LTS', kernel: '7.0.0-12-generic', arch: 'x86_64' },
    timezone: { zone: 'CET', offsetSeconds: 3600 },
    filesystems: [
      { mountpoint: '/', device: 'sda1', type: 'ext4', usedBytes: 11.8 * GB, totalBytes: 30.9 * GB },
      { mountpoint: '/boot/efi', device: 'sda15', type: 'vfat', usedBytes: 0.006 * GB, totalBytes: 0.1 * GB },
      { mountpoint: '/srv', device: 'sdb1', type: 'xfs', usedBytes: 81 * GB, totalBytes: 100 * GB },
    ],
    interfaces: [
      { name: 'eth0', mac: 'bc:24:11:00:00:01', addresses: [{ ip: '10.10.0.21', prefix: 24 }, { ip: '2001:db8:10::21', prefix: 64 }] },
      { name: 'docker0', mac: '02:42:8e:11:20:01', addresses: [{ ip: '172.17.0.1', prefix: 16 }] },
      { name: 'br-5f1c', mac: '02:42:19:7a:33:02', addresses: [{ ip: '172.18.0.1', prefix: 16 }] },
    ],
  },
};

const networking = {
  interfaces: [{
    name: 'net0', model: 'virtio', bridge: 'vmbr0', mac: 'BC:24:11:00:00:01', vlanTag: 10, status: 'managed', vlan: { id: 1, name: 'servers', tag: 10 },
    dhcpScopes: [{
      firewallId: 1, firewallName: 'edge-fw', interfaceName: 'vlan10', subnet: '10.10.0.0/24', gateway: '10.10.0.1', rangeStart: '10.10.0.20', rangeEnd: '10.10.0.200',
      reservation: { id: 4, ip: '10.10.0.21', description: 'web-01' }, currentLease: { ip: '10.10.0.21', hostname: 'web-01', status: 'leased', reserved: true }, effectiveIp: '10.10.0.21',
    }],
  }],
};
const exposure = {
  addresses: ['10.10.0.21'],
  portForwards: [{ name: 'web-01 HTTPS', protocol: 'tcp', externalIp: '203.0.113.10', externalPort: 8443, targetIp: '10.10.0.21', targetPort: 443 }],
  websites: [{ id: 3, domain: 'app.example.com', status: 'live', targetIp: '10.10.0.21', targetPort: 8080 }],
  publicIps: [],
};
const sshConfig = { host: '10.10.0.21', port: 22, username: 'operator', hostFingerprint: 'SHA256:q8o2bYd0mJ3x1PvT5rWk7uZc9aLhNf4sEiGgXyQvB6M', keyId: 1, complete: true };
const alarm = (id, kind, extra) => ({ id, kind, threshold: null, minutes: null, mountpoint: '', byMail: true, byDiscord: false, firing: false, percent: null, note: '', ...extra });
const alarms = {
  canEdit: true, channels: { mail: 'ready', discord: { names: ['#lab-alerts'], optedOut: false } },
  alarms: [
    alarm(1, 'disk', { threshold: 80, mountpoint: '/srv', percent: 81, firing: true }),
    alarm(2, 'memory', { threshold: 90, minutes: 10, percent: 35 }),
    alarm(3, 'stopped', { byDiscord: true }),
    alarm(4, 'rebooted', {}),
  ],
};
const mailServer = {
  enabled: true, host: 'smtp.protonmail.ch', port: 587, security: 'starttls', username: 'portal@example.com', hasPassword: true, fromAddress: 'portal@example.com', fromName: 'Homelabrrr',
  outbox: { queued: 0, sent: 41, failed: 0, lastError: '' },
};
const notificationSettings = {
  optOut: false,
  mail: { available: true, address: 'operator@example.com', pending: null, topics: { maintenance: true, critical: true, alarms: true, announcements: false, activity: false } },
  topics: [
    { key: 'maintenance', label: 'Maintenance', about: 'Planned work on hosts and services.' },
    { key: 'critical', label: 'Critical alerts', about: 'A host with your VMs is down or back, a backup or deployment of yours failed, the lease of a VM ends, warnings from administrators, or your account was locked after failed sign-ins.' },
    { key: 'alarms', label: 'VM alarms', about: 'The alarms you set on your VMs. Switching this off silences all of them.' },
    { key: 'announcements', label: 'Other announcements', about: 'News that administrators publish.' },
    { key: 'activity', label: 'Finished work', about: 'Backups and deployments of your VMs that went well.' },
  ],
};
const webhooks = [{ id: 1, name: '#lab-alerts', urlHint: 'discord.com/api/webhooks/1234/••••••', enabled: true, eventTypes: ['node.unreachable', 'backup.failed'] }];
const eventTypes = [{ key: 'node.unreachable', label: 'Node unreachable', category: 'health' }, { key: 'backup.failed', label: 'Backup failed', category: 'backup' }];
const nightAt = (days) => { const at = new Date(); at.setDate(at.getDate() + days); at.setHours(4, 0, 0, 0); return at.toISOString(); };
const toSunday = 7 - new Date().getDay();
const reboots = {
  canEdit: true,
  reboots: [
    { id: 1, repeats: false, nextRunAt: nightAt(2), force: false, lastRunAt: null, lastResult: '', lastError: '' },
    { id: 2, repeats: true, time: '04:00', days: 1, timezone: 'Europe/Copenhagen', nextRunAt: nightAt(toSunday), force: true, lastRunAt: nightAt(toSunday - 7), lastResult: 'ok', lastError: '' },
  ],
};
const snapshots = [
  { name: 'before-upgrade', description: 'Before the 26.04 upgrade', snaptime: Math.floor(Date.now() / 1000) - 6 * 86400 },
  { name: 'clean-install', description: '', snaptime: Math.floor(Date.now() / 1000) - 40 * 86400 },
];

const fw = { id: 1, name: 'edge-fw', host: '192.0.2.1', external_ip: '203.0.113.10', root_wan_zone: 'underlay' };
const vlans = [
  { id: 1, tag: 10, name: 'servers', description: 'Production workloads', mode: 'managed', subnet: { network: '10.10.0.0/24' }, firewallSync: [{ firewallName: 'edge-fw', subnet: '10.10.0.0/24' }] },
  { id: 2, tag: 20, name: 'lab', description: 'Disposable test VMs', mode: 'managed', subnet: { network: '10.20.0.0/24' }, firewallSync: [{ firewallName: 'edge-fw', subnet: '10.20.0.0/24' }] },
  { id: 3, tag: 30, name: 'iot', description: 'Untrusted devices', mode: 'managed', subnet: { network: '10.30.0.0/24' }, firewallSync: [{ firewallName: 'edge-fw', subnet: '10.30.0.0/24' }] },
  { id: 4, tag: 40, name: 'dmz', description: 'Public-facing services', mode: 'managed', subnet: { network: '10.40.0.0/24' }, firewallSync: [{ firewallName: 'edge-fw', subnet: '10.40.0.0/24' }] },
  { id: 5, tag: 99, name: 'storage', description: 'NFS / iSCSI', mode: 'tagged_only', subnet: { network: '10.99.0.0/24' }, firewallSync: [] },
];
const vips = [
  { name: 'Web - HTTPS 443/tcp', managed: true, protocol: 'tcp', extport: 443, mappedip: '10.40.0.11', mappedport: 443 },
  { name: 'Minecraft - Custom 25565/tcp', managed: true, protocol: 'tcp', extport: 25565, mappedip: '10.20.0.15', mappedport: 25565 },
  { name: 'WireGuard - Custom 51820/udp', managed: true, protocol: 'udp', extport: 51820, mappedip: '10.10.0.5', mappedport: 51820 },
  { name: 'legacy-ssh', managed: false, protocol: 'tcp', extport: 2222, mappedip: '10.10.0.20', mappedport: 22 },
];
const images = [
  { id: 1, name: 'Ubuntu 24.04 LTS', nodeRef: '1~pve1', node: '1~pve1', hostName: 'lab-cluster', storage: 'local', size: 620 * 1024 ** 2, url: 'u1' },
  { id: 2, name: 'Debian 12 Bookworm', nodeRef: '1~pve1', node: '1~pve1', hostName: 'lab-cluster', storage: 'local', size: 410 * 1024 ** 2, url: 'u2' },
  { id: 3, name: 'Rocky Linux 9', nodeRef: '1~pve2', node: '1~pve2', hostName: 'lab-cluster', storage: 'local', size: 580 * 1024 ** 2, url: 'u3' },
  { id: 4, name: 'Ubuntu 22.04 LTS', nodeRef: '1~pve2', node: '1~pve2', hostName: 'lab-cluster', storage: 'local', size: 640 * 1024 ** 2, url: 'u4' },
];

function respond(url, method) {
  const p = url.pathname.replace(/^\/api/, '');
  if (method !== 'GET') return {};
  if (p === '/auth/me') return admin;
  if (p === '/vms') return vms;
  if (/^\/vms\/[^/]+\/\d+\/status$/.test(p)) return { ...vms[0], uptime: 1234567, cpus: 4, netin: 9e9, netout: 3e9, diskread: 2e10, diskwrite: 5e10 };
  if (p.endsWith('/rrddata')) return rrd(url.searchParams.get('timeframe'));
  if (p.endsWith('/guest-agent')) return guestAgent;
  if (p.endsWith('/ip-management')) return networking;
  if (p.endsWith('/exposure')) return exposure;
  if (p.startsWith('/ssh/config/')) return sshConfig;
  if (p === '/notifications/mail') return mailServer;
  if (p === '/notifications/preferences') return notificationSettings;
  if (p === '/notifications/webhooks') return webhooks;
  if (p === '/notifications/event-types') return eventTypes;
  if (p.endsWith('/snapshots')) return snapshots;
  if (p.endsWith('/reboots')) return reboots;
  if (p.endsWith('/alarms')) return alarms;
  if (p.endsWith('/cloudinit')) return { cloudInit: true, canReset: true, ciuser: 'operator' };
  if (p.endsWith('/detected-ips')) return { candidates: [{ ip: '10.10.0.21', source: 'guest_agent' }] };
  if (p.endsWith('/config')) return { onboot: 1, scsi0: 'local-lvm:vm-101-disk-0,size=32G', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr0,tag=10' };
  if (p.endsWith('/schedule')) return { schedule: null };
  if (p === '/admin/firewalls') return [fw];
  if (p === '/admin/vlans') return vlans;
  if (p === '/admin/firewalls/1/vips') return vips;
  if (p === '/admin/firewalls/1/vm-targets') return { targets: [] };
  if (p === '/provision/images') return images;
  if (p === '/vms/my-vlans') return vlans.slice(0, 4);
  if (p === '/provision/quota') return {};
  if (p === '/portal/status') return { maintenance: [] };
  if (p.endsWith('/storages')) return [
    { storage: 'local-lvm', type: 'lvmthin', content: 'images,rootdir', avail: 400 * GB, total: 900 * GB },
    { storage: 'tank', type: 'zfspool', content: 'images,rootdir', avail: 1800 * GB, total: 3600 * GB },
  ];
  if (p.endsWith('/networks')) return [{ iface: 'vmbr0' }];
  return [];
}

test.beforeEach(async ({ context }) => {
  await context.route('**/api/**', (route) => {
    const req = route.request();
    return route.fulfill({ json: respond(new URL(req.url()), req.method()) });
  });
});

const shots = [
  ['dashboard', '/dashboard'],
  ['vm-detail', '/vm/1~pve1/101'],
  ['deploy', '/provision'],
  ['vlans', '/admin/vlans'],
  ['port-forwarding', '/admin/port-forwarding'],
];
for (const [name, url] of shots) {
  test(name, async ({ page }) => {
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    if (name === 'deploy') await page.getByRole('button', { name: /Ubuntu 24.04/ }).click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  });
}
