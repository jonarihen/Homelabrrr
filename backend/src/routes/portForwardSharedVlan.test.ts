import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { users, pveHosts, vmAssignments, vmSshConfigs, vlans, userVlans, firewalls, firewallVlanSync, managedVips } from '../db/schema/index.ts';
import { FortiGateAPI } from '../fortigate.ts';

// A VLAN can hold several members' VMs, so being on it does not make another
// member's port forward yours to remove.
let testDb: TestDatabase;
let app: express.Express;
let closeDb: (() => Promise<void>) | undefined;
let firewallId: number;
let node: string;

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY ||= '77'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));

  const [me] = await testDb.db.insert(users)
    .values({ username: 'pf-member', password: 'x', can_manage_port_forwards: true }).returning({ id: users.id });
  const [other] = await testDb.db.insert(users)
    .values({ username: 'pf-neighbour', password: 'x' }).returning({ id: users.id });
  const [host] = await testDb.db.insert(pveHosts)
    .values({ name: 'pf-pve', host: 'pve.example', token_id: 'test@pve!portal', token_secret: 'test-secret' })
    .returning({ id: pveHosts.id });
  node = `${host.id}~pve`;
  await testDb.db.insert(vmAssignments).values([
    { user_id: me.id, node, vmid: 100 },
    { user_id: other.id, node, vmid: 101 },
  ]);
  await testDb.db.insert(vmSshConfigs).values([
    { node, vmid: 100, host: '10.30.0.10', port: 22 },
    { node, vmid: 101, host: '10.30.0.11', port: 22 },
  ]);
  const [vlan] = await testDb.db.insert(vlans)
    .values({ name: 'shared', tag: 300, mode: 'managed', subnet_cidr: '10.30.0.0/24' }).returning({ id: vlans.id });
  await testDb.db.insert(userVlans).values([{ user_id: me.id, vlan_id: vlan.id }, { user_id: other.id, vlan_id: vlan.id }]);
  const [fw] = await testDb.db.insert(firewalls)
    .values({ name: 'fw', host: '192.168.100.1', api_key: 'testkey', vdom: 'lab', root_vdom: 'root', verify_tls: false })
    .returning({ id: firewalls.id });
  firewallId = fw.id;
  await testDb.db.insert(firewallVlanSync).values({ firewall_id: fw.id, vlan_id: vlan.id, interface_name: 'vlan300' });
  // 'pf-theirs' points at an address the member also has saved for their own VM:
  // that must not make it theirs.
  await testDb.db.insert(vmSshConfigs).values({ node, vmid: 102, host: '10.30.0.11', port: 22 });
  await testDb.db.insert(vmAssignments).values({ user_id: me.id, node, vmid: 102 });
  await testDb.db.insert(managedVips).values([['pf-mine', '10.30.0.10', 8001, me.id], ['pf-theirs', '10.30.0.11', 8002, other.id]]
    .map(([name, ip, port, creator]) => ({
      firewall_id: fw.id, vip_name: name as string, ext_port: port as number, mapped_ip: ip as string, mapped_port: 80,
      vlan_interface: 'vlan300', artifacts: [{ type: 'vip', name, vdom: 'root' }], created_by_user_id: creator as number,
    })));

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { userId: me.id, username: 'pf-member', isAdmin: false, reauthenticatedAt: Date.now() } as never;
    next();
  });
  app.use('/', (await import('./admin.ts')).default);
});

beforeEach(t => {
  t.mock.method(https, 'request', (url: URL, _options: unknown, callback: (res: EventEmitter) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      write() {}, setTimeout() {}, destroy(err: Error) { outgoing.emit('error', err); },
      end() {
        queueMicrotask(() => {
          const socket = Object.assign(new EventEmitter(), { encrypted: true, connecting: true, authorized: false });
          outgoing.emit('socket', socket);
          socket.emit('secureConnect');
          const incoming = Object.assign(new EventEmitter(), { statusCode: 200 });
          callback(incoming);
          const data = url.pathname.endsWith('/nodes') ? [{ node: 'pve' }]
            : url.pathname.endsWith('/config') ? { net0: 'virtio=AA:BB:CC:00:00:01,bridge=vmbr0,tag=300' }
              : [{ vmid: 100, node: 'pve', type: 'qemu' }, { vmid: 101, node: 'pve', type: 'qemu' }, { vmid: 102, node: 'pve', type: 'qemu' }];
          incoming.emit('data', JSON.stringify({ data }));
          incoming.emit('end');
        });
      },
    });
  });
});

after(async () => {
  await closeDb?.();
  await testDb?.drop();
});

const remaining = async () => (await testDb.db.select({ name: managedVips.vip_name }).from(managedVips)
  .where(eq(managedVips.firewall_id, firewallId))).map((row) => row.name).sort();

test('a member cannot remove a neighbour\'s forward on a shared VLAN', async (t) => {
  const deleted = t.mock.method(FortiGateAPI.prototype, 'deleteVip', async () => {});
  const res = await request(app).delete(`/firewalls/${firewallId}/vips/pf-theirs`);
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(deleted.mock.callCount(), 0);
  assert.deepEqual(await remaining(), ['pf-mine', 'pf-theirs']);
});

test('a member can still remove their own forward on a shared VLAN', async (t) => {
  t.mock.method(FortiGateAPI.prototype, 'deleteVip', async () => {});
  const res = await request(app).delete(`/firewalls/${firewallId}/vips/pf-mine`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(await remaining(), ['pf-theirs']);
});

test('a reserved port stays reserved when the public IP id is sent empty', async () => {
  for (const publicIpId of [undefined, null, '']) {
    const res = await request(app).post(`/firewalls/${firewallId}/vips`)
      .send({ name: 'web', extPort: 443, mappedPort: 443, node, vmid: 100, publicIpId });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.match(res.body.error, /reserved on the shared address/);
  }
});

test('a member cannot publish a neighbour\'s address by saving it for their own VM', async (t) => {
  const reserved = t.mock.method(FortiGateAPI.prototype, 'getDhcpServers', async () => []);
  t.mock.method(FortiGateAPI.prototype, 'getDhcpLeases', async () => []);
  const publish = (vmid: number) => request(app).post(`/firewalls/${firewallId}/vips`).send({ name: 'web', extPort: 8100, mappedPort: 8100, node, vmid });
  const res = await publish(102);
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.blocked.code, 'contested_ip');

  // The firewall knows who has an address, whatever was saved.
  reserved.mock.mockImplementation(async () => [{ interface: 'vlan300', 'reserved-address': [{ ip: '10.30.0.10', mac: '02:00:00:00:00:99' }] }]);
  assert.equal((await publish(100)).body.blocked.code, 'contested_ip');
  reserved.mock.mockImplementation(async () => [{ interface: 'vlan300', 'reserved-address': [{ ip: '10.30.0.50', mac: 'aa:bb:cc:00:00:01' }] }]);
  const { body } = await request(app).get(`/firewalls/${firewallId}/vm-targets`);
  assert.deepEqual(body.targets.filter((vm) => vm.vmid === 100).map((vm) => [vm.ip, vm.ipSource, vm.eligible]), [['10.30.0.50', 'dhcp_reservation', true]]);
});

test('the suggested outside port is free on the firewall and not reserved', async (t) => {
  t.mock.method(FortiGateAPI.prototype, 'getVips', async () => [{ name: 'by-hand', portforward: 'enable', extip: '0.0.0.0', extport: '2222', protocol: 'tcp' }]);
  const suggest = async (query: string) => (await request(app).get(`/firewalls/${firewallId}/free-port?${query}`)).body;
  assert.deepEqual(await suggest('protocol=tcp&port=22'), { port: 2223 });
  assert.deepEqual(await suggest('protocol=udp&port=22'), { port: 2222 });
  assert.deepEqual(await suggest('protocol=tcp&port=25565'), { port: 25565 });
  assert.equal((await request(app).get(`/firewalls/${firewallId}/free-port?protocol=tcp&port=0`)).status, 400);
});
