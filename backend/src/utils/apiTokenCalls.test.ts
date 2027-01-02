// The list on the tokens page against the real routes and the rule that is enforced.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTestDatabase, type TestDatabase } from '../testUtils/pgTestDb.ts';
import { API_CALLS, apiTokenGuide } from './apiTokenCalls.ts';
import { API_TOKEN_SCOPES, WRITE_RULES, requiredScopeForRequest } from './apiTokenScopes.ts';

let testDb: TestDatabase;
let closeDb: () => Promise<void>;
let auth: typeof import('../middleware/auth.ts');
const mounts: { prefix: string; router: any }[] = [];

before(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.url;
  process.env.SECRET_ENCRYPTION_KEY = '77'.repeat(32);
  ({ closeDb } = await import('../db/client.ts'));
  auth = await import('../middleware/auth.ts');
  // index.ts starts a server when it is imported, so read its mounts instead.
  const source = await readFile(new URL('../index.ts', import.meta.url), 'utf8');
  const files = new Map([...source.matchAll(/^import (\w+)[^;]*? from '\.(\/routes\/\w+\.ts)';$/gm)].map(([, name, file]) => [name, file]));
  for (const [, prefix, name] of source.matchAll(/^app\.use\('(\/api\/[^']+)',\s+(\w+)\);$/gm)) {
    const file = files.get(name);
    if (file) mounts.push({ prefix, router: (await import(`..${file}`)).default });
  }
});
after(async () => { await closeDb(); await testDb.drop(); });

// Everything Express would run for a request, by its own matching, or null.
function handlersFor(router: any, method: string, path: string, passed: unknown[] = []): unknown[] | null {
  for (const layer of router.stack) {
    if (!layer.match(path)) continue;
    if (layer.route) {
      if (layer.route.methods[method.toLowerCase()]) return [...passed, ...layer.route.stack.map((step) => step.handle)];
    } else if (layer.handle.stack) {
      const found = handlersFor(layer.handle, method, path.slice(layer.path.length) || '/', passed);
      if (found) return found;
    } else passed.push(layer.handle);
  }
  return null;
}
const find = (method: string, path: string) => {
  const real = path.replace(':node', '1~pve1').replace(':vmid', '101').replace(':id', '5');
  for (const { prefix, router } of mounts) {
    if (!`${real}/`.startsWith(`${prefix}/`)) continue;
    const handlers = handlersFor(router, method, real.slice(prefix.length) || '/');
    if (handlers) return handlers;
  }
  return null;
};

test('every call that is listed exists and takes a token', () => {
  assert.ok(mounts.length > 15);
  assert.equal(find('POST', '/api/vms/:node/:vmid/nothing'), null);
  const browserOnly = [auth.requireInteractiveSession, auth.requireRecentReauthentication] as unknown[];
  assert.ok(find('POST', '/api/ssh/keys/:id/private-key')?.some((handler) => browserOnly.includes(handler)));
  for (const { method, path } of API_CALLS) {
    const handlers = find(method, path);
    assert.ok(handlers, `${method} ${path} does not exist`);
    assert.ok(!handlers.some((handler) => browserOnly.includes(handler)), `${method} ${path} is for the browser only`);
  }
});

test('the rights are the ones that are enforced, each with calls and what it covers', () => {
  const guide = apiTokenGuide();
  assert.deepEqual(guide.map(({ scope }) => scope), [...API_TOKEN_SCOPES]);
  assert.equal(guide.flatMap(({ calls }) => calls).length, API_CALLS.length); // none fell through
  for (const { scope, rule, calls } of guide) {
    assert.ok(rule && calls.length, scope);
    for (const call of calls) assert.equal(requiredScopeForRequest(call), scope);
  }
  for (const { prefix, scope } of WRITE_RULES) {
    if (scope) assert.ok(guide.find((item) => item.scope === scope)?.rule.includes(prefix), prefix);
  }
});
