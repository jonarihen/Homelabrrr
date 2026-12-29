// Run with:  node --test src/utils/consoleSettings.test.ts   (from backend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSOLE_SETTING_RULES, normalizeConsoleSettings } from './consoleSettings.ts';

const defaults = Object.fromEntries(Object.entries(CONSOLE_SETTING_RULES).map(([key, rule]) => [key, rule.fallback]));

test('anything that is not a settings object becomes the defaults', () => {
  for (const junk of [undefined, null, 5, 'x', [], [{ fontSize: 20 }], {}]) assert.deepEqual(normalizeConsoleSettings(junk), defaults);
});

test('each bad value falls back on its own, unknown keys are dropped', () => {
  assert.deepEqual(normalizeConsoleSettings({
    fontSize: 18, theme: 'nord', cursorBlink: 'yes', wheelInApps: 'sideways', scrollSpeed: NaN, isAdmin: true, __proto__: { x: 1 },
  }), { ...defaults, fontSize: 18, theme: 'nord' });
});

test('numbers are held to their range and step', () => {
  assert.equal(normalizeConsoleSettings({ fontSize: 400 }).fontSize, 28);
  assert.equal(normalizeConsoleSettings({ fontSize: 13.4 }).fontSize, 13);
  assert.equal(normalizeConsoleSettings({ lineHeight: 1.27 }).lineHeight, 1.25);
  assert.equal(normalizeConsoleSettings({ scrollback: -5 }).scrollback, 500);
});

test('a default user name must look like one', () => {
  for (const ok of ['root', 'ubuntu', 'john.doe', '_svc', 'user@corp']) assert.equal(normalizeConsoleSettings({ defaultUsername: ok }).defaultUsername, ok);
  for (const bad of ['-oProxyCommand=x', 'a b', '', '1x', 'x'.repeat(65), 7]) assert.equal(normalizeConsoleSettings({ defaultUsername: bad }).defaultUsername, '');
});

test('cleaning twice changes nothing', () => {
  const once = normalizeConsoleSettings({ lineHeight: 1.333, fontSize: 11, defaultKeyId: 4 });
  assert.deepEqual(normalizeConsoleSettings(once), once);
});
