import { EventEmitter } from 'node:events';
import https from 'node:https';
import type { TestContext } from 'node:test';

// A pretend Proxmox for one test: `answer` gets the host and the path of each
// HTTPS request and returns its data. Undefined is a 404, a thrown error means
// that the host cannot be reached.
export function fakeHttps(t: TestContext, answer: (url: URL) => unknown): void {
  const request = (url: URL, _options: unknown, callback: (res: EventEmitter) => void) => {
    const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
    Object.assign(req, {
      setTimeout() {},
      write() {},
      destroy(err: Error) { req.emit('error', err); },
      end() {
        setImmediate(() => {
          let data: unknown;
          try { data = answer(url); } catch (err) { req.emit('error', err); return; }
          const res = Object.assign(new EventEmitter(), { statusCode: data === undefined ? 404 : 200 });
          callback(res);
          res.emit('data', JSON.stringify({ data: data ?? null }));
          res.emit('end');
        });
      },
    });
    return req;
  };
  t.mock.method(https, 'request', request as unknown as typeof https.request);
}
