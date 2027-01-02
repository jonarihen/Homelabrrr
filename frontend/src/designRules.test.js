import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Keeps the look in one place (aaris-design-language.md): pages are built from the
// parts in components/, and nobody writes the style of a button or a field by hand.
const src = new URL('./', import.meta.url);

// The parts themselves, and a few surfaces that are not made of ordinary controls.
const MAY_WRITE_CONTROLS = [
  'components/sections.jsx', 'components/Field.jsx', 'components/Table.jsx', 'components/Tabs.jsx', 'components/ActionMenu.jsx', 'components/Modal.jsx',
  'components/Layout.jsx', 'components/ChangelogPanel.jsx', 'components/InstallApp.jsx', 'components/search/', 'components/ssh/', 'components/SSHSessionPanel.jsx', 'components/files/', 'components/SFTPBrowser.jsx',
  'components/Vnc', 'components/VNC', 'contexts/ConsoleSessionsContext.jsx', 'pages/admin/policies/PolicyMesh', 'pages/admin/policies/MeshRoute',
  'pages/vm/MetricChart.jsx', // the legend inside a graph
];

const RULES = [
  { find: /<(button|input|select|textarea|table)\b/g, say: 'use Button, IconButton, Input, Select, Textarea, Checkbox, Switch or Table', except: MAY_WRITE_CONTROLS },
  { find: /(?<=[\s"'`:])(uppercase|tracking-[\w[])/g, say: 'write sentence case, without letter spacing' },
  { find: /\btext-\[(?:\d|1[01])(?:\.\d+)?px\]/g, say: 'nothing is smaller than 12 px' },
  { find: /(?<=[\s"'`:])(rounded(?!-full)(?:-\w+)*|shadow-\w+|backdrop-blur\S*|font-black|font-extrabold)(?=[\s"'`])/g, say: 'corners are square, and lines replace shadows' },
  { find: /\b(?:text|bg|border|ring|divide|accent|from|to)-(?:slate|zinc|neutral|stone|blue|indigo|violet|purple|fuchsia|sky|cyan|teal|emerald|lime|amber|rose)-\d+/g, say: 'the colours are gray, orange, green, yellow and red' },
  { find: /\.toLocale(?:Date|Time)String\(|new Date\([^)]*\)\.toLocaleString\(|Intl\.DateTimeFormat\(/g, say: 'write dates with utils/dates.js or <When>', except: ['utils/dates.js', 'utils/metricChart.js', 'utils/timeChart.js', 'utils/schedule.js', 'utils/energyView.js'] },
  { find: /window\.(?:confirm|alert|prompt)\(/g, say: 'ask with useConfirm() or a Modal' },
  { find: /\bmx-auto\b[^"'`]*\bmax-w-\w+|\bmax-w-\w+[^"'`]*\bmx-auto\b/g, say: 'the frame of a page is <Page>', only: /^pages\// },
];

// DESIGN_CHECK="pages/admin/UsersPage.jsx components/members/" looks at these only.
const asked = process.env.DESIGN_CHECK?.split(/[\s,]+/).filter(Boolean);

const files = readdirSync(src, { recursive: true }).filter((name) => /\.jsx?$/.test(name) && !name.endsWith('.test.js')).sort();
function problems(file) {
  const text = readFileSync(new URL(file, src), 'utf8');
  return RULES.filter(({ except = [], only }) => !except.some((start) => file.startsWith(start)) && (!only || only.test(file))).flatMap(({ find, say }) => [...text.matchAll(find)]
    .map((match) => `${file}:${text.slice(0, match.index).split('\n').length} ${match[0].trim()}: ${say}`));
}

test('pages and components follow the design language', () => {
  const found = files.filter((file) => (!asked || asked.some((start) => file.startsWith(start)))).flatMap(problems);
  assert.equal(found.length, 0, `\n${found.slice(0, 60).join('\n')}`);
});
