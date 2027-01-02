import test from 'node:test';
import assert from 'node:assert/strict';
import { createFolderCache, createFolderLoader } from './folderCache.js';

// Requests that are answered by hand, in any order.
function server() {
  const asked = [];
  const list = (path, signal) => new Promise((resolve, reject) => {
    asked.push({ path, signal, answer: (entries = []) => resolve({ path, entries }), fail: (status) => reject(Object.assign(new Error('no'), { response: { status } })) });
  });
  return { asked, list, paths: () => asked.map(({ path }) => path) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a folder is fetched once, and again after a while only when it is opened', async () => {
  const { asked, list, paths } = server();
  let clock = 0;
  const cache = createFolderCache(list, () => clock);
  const first = cache.get('/etc');
  asked[0].answer(['a']);
  await first;
  assert.deepEqual((await cache.get('/etc')).entries, ['a']);
  assert.equal(cache.peek('/etc').listing.entries.length, 1);
  clock = 31_000;
  assert.ok(cache.peek('/etc'), 'still good enough for suggestions');
  const again = cache.get('/etc');
  asked[1].answer();
  await again;
  assert.deepEqual(paths(), ['/etc', '/etc']);
});

test('a link is known under both names', async () => {
  const cache = createFolderCache(async () => ({ path: '/usr/bin', entries: [] }));
  await cache.fetch('/bin');
  assert.ok(cache.peek('/usr/bin') && cache.peek('/bin'));
});

test('a folder that does not exist is remembered, a broken connection is not', async () => {
  const { asked, list } = server();
  const cache = createFolderCache(list);
  const missing = cache.fetch('/x');
  asked[0].fail(404);
  await assert.rejects(missing);
  assert.equal(cache.peek('/x').error.response.status, 404);
  await assert.rejects(cache.get('/x'));
  const broken = cache.fetch('/y');
  asked[1].fail(502);
  await assert.rejects(broken);
  assert.equal(cache.peek('/y'), undefined);
});

test('an answer from before a change is not kept', async () => {
  const { asked, list } = server();
  const cache = createFolderCache(list);
  const pending = cache.fetch('/etc');
  cache.clear(); // something was deleted meanwhile
  asked[0].answer(['deleted.txt']);
  await pending;
  assert.equal(cache.peek('/etc'), undefined);
});

test('typing fetches after a pause, and only the folder it ended in', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { asked, list, paths } = server();
  const cache = createFolderCache(list);
  const answers = [];
  const loader = createFolderLoader(cache, (path) => answers.push(path));
  for (const path of ['/', '/etc', '/etc/nginx']) { loader.want(path); t.mock.timers.tick(100); }
  assert.deepEqual(paths(), []);
  t.mock.timers.tick(50);
  assert.deepEqual(paths(), ['/etc/nginx']);
  // More letters in the same folder neither cancel nor repeat it.
  loader.want('/etc/nginx');
  t.mock.timers.tick(500);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].signal.aborted, false);
  asked[0].answer(['x']);
  await settle();
  assert.deepEqual(answers, ['/etc/nginx']);
  loader.want('/etc/nginx');
  t.mock.timers.tick(500);
  assert.equal(asked.length, 1, 'known by now');
});

test('a slow answer for an earlier folder is cancelled and ignored', async () => {
  const { asked, list } = server();
  const cache = createFolderCache(list);
  const answers = [];
  const loader = createFolderLoader(cache, (path) => answers.push(path));
  loader.want('/slow', { soon: true });
  loader.want('/fast', { soon: true });
  assert.equal(asked[0].signal.aborted, true);
  asked[1].answer();
  await settle();
  asked[0].answer(['late']);
  await settle();
  assert.deepEqual(answers, ['/fast']);
  assert.equal(cache.peek('/slow'), undefined);
  loader.want('/third', { soon: true });
  loader.stop();
  assert.equal(asked[2].signal.aborted, true);
});
