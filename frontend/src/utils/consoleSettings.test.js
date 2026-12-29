// Run with:  node --test src/utils/consoleSettings.test.js   (from frontend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSOLE_DEFAULTS, FONTS, FONT_SIZE, THEMES, terminalOptions, withDefaults } from './consoleSettings.js';
import { CONSOLE_SETTING_RULES, normalizeConsoleSettings } from '../../../backend/src/utils/consoleSettings.ts';

test('the browser and the server agree on every setting and its default', () => {
  assert.deepEqual(CONSOLE_DEFAULTS, normalizeConsoleSettings({}));
  assert.deepEqual(Object.keys(THEMES), CONSOLE_SETTING_RULES.theme.options);
  assert.deepEqual(Object.keys(FONTS), CONSOLE_SETTING_RULES.fontFamily.options);
  assert.deepEqual(FONT_SIZE, { min: CONSOLE_SETTING_RULES.fontSize.min, max: CONSOLE_SETTING_RULES.fontSize.max });
});

test('a missing or odd reply still gives usable settings', () => {
  for (const reply of [undefined, null, [], 'x', {}]) assert.deepEqual(withDefaults(reply), CONSOLE_DEFAULTS);
  assert.equal(withDefaults({ fontSize: 20, other: 1 }).fontSize, 20);
  assert.equal('other' in withDefaults({ other: 1 }), false);
  assert.equal(terminalOptions({ ...CONSOLE_DEFAULTS, theme: 'gone', fontFamily: 'gone' }).theme, THEMES.homelabrrr.colors);
});

test('every theme defines all 16 colours', () => {
  for (const [name, { colors }] of Object.entries(THEMES)) {
    assert.equal(Object.keys(colors).length, 21, name);
    for (const value of Object.values(colors)) assert.match(value, /^#[0-9a-f]{6}$/i, name);
  }
});
