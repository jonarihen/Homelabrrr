import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';

// Only the Proxmox HTTPS layer is faked; getHostStatus takes the host row itself.
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused';
process.env.SECRET_ENCRYPTION_KEY ||= '44'.repeat(32);
const { getHostStatus } = await import('./proxmox.ts');
const { encryptSecret } = await import('./utils/secrets.ts');

const replies: Record<string, unknown> = {
  '/api2/json/version': { version: '9.0', release: '9.0' },
  '/api2/json/nodes': [{ node: 'pve1', status: 'online' }],
  '/api2/json/cluster/resources': [
    { type: 'qemu', vmid: 100, status: 'running' },
    { type: 'qemu', vmid: 101, status: 'stopped' },
    { type: 'lxc', vmid: 102, status: 'running' },
    { type: 'lxc', vmid: 103, status: 'stopped' },
    { type: 'storage', id: 'storage/pve1/local', status: 'running' },
  ],
};

test('the VM totals of a host include containers', async () => {
  https.request = ((url: URL, _o: unknown, cb: (res: EventEmitter & { statusCode: number }) => void) => {
    const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
    Object.assign(req, { setTimeout: () => {}, destroy: () => {}, write: () => {} });
    req.end = () => {
      const res = Object.assign(new EventEmitter(), { statusCode: 200 });
      cb(res);
      res.emit('data', JSON.stringify({ data: replies[url.pathname] }));
      res.emit('end');
    };
    return req;
  }) as unknown as typeof https.request;
  const status = await getHostStatus({ id: 1, name: 'pve-a', host: 'pve.example.com', port: 8006, token_id: 'r@pam!t', token_secret: encryptSecret('x'), verify_tls: true });
  assert.equal(status.online, true, String(status.error));
  assert.equal(status.vmCount, 4);
  assert.equal(status.runningVms, 2);
});
