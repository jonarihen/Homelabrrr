import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import tailwind from '../tailwind.config.js';

const tokens = Object.fromEntries([...readFileSync(new URL('../../aaris-tokens.css', import.meta.url), 'utf8').matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
const SURFACES = ['bg', 'surface', 'raised', 'hover'];
const TEXTS = ['ink', 'ink-2', 'ink-3', 'accent-text', 'ok', 'warning', 'danger-text'];

// WCAG 2: relative luminance and contrast.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [light, dark] = [luminance(tokens[a]), luminance(tokens[b])].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test('every text colour can be read on every surface', () => {
  for (const text of TEXTS) for (const surface of SURFACES) assert.ok(contrast(text, surface) >= 4.5, `--${text} on --${surface}: ${contrast(text, surface).toFixed(2)}`);
});

test('dark text can be read on a filled button, and what can be pressed has a border that shows', () => {
  for (const fill of ['accent', 'accent-hover', 'ok', 'warning', 'danger']) assert.ok(contrast('bg', fill) >= 4.5, `--bg on --${fill}: ${contrast('bg', fill).toFixed(2)}`);
  for (const surface of ['bg', 'surface']) assert.ok(contrast('line-strong', surface) > contrast('line', surface) + 0.4, `--line-strong on --${surface}`);
});

test('no class name leads to a text colour that is not in the list, or to a token that does not exist', () => {
  const used = (value) => (typeof value === 'string' ? [...value.matchAll(/var\(--([\w-]+)\)/g)].map(([, name]) => name) : Object.values(value).flatMap(used));
  const { textColor, placeholderColor, ...rest } = tailwind.theme.extend;
  for (const name of [...used(textColor), ...used(placeholderColor)]) assert.ok([...TEXTS, 'bg'].includes(name), `text in --${name}`);
  for (const name of used(rest)) assert.ok(tokens[name], `--${name}`);
});

test('styles and components only name tokens that exist', () => {
  const src = new URL('./', import.meta.url);
  for (const file of readdirSync(src, { recursive: true }).filter((name) => /\.(css|jsx?)$/.test(name) && !name.endsWith('.test.js'))) {
    const text = readFileSync(new URL(file, src), 'utf8');
    for (const [, name] of text.matchAll(/var\(--([a-z][\w-]*)/g)) {
      assert.ok(tokens[name] || text.includes(`--${name}:`) || text.includes(`'--${name}'`) || /^(tw|color|ease|spacing)\b/.test(name), `${file} uses --${name}`);
    }
  }
});
