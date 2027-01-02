// Run with:  node --test src/utils/tmux.test.ts   (from backend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  attachCommand, createCommand, isTmuxSessionId, isTmuxSessionName, killCommand, listCommand, parseCapture, parseFolder, parseLayout,
  parseScrolled, parseSessions,
} from './tmux.ts';

// A stand-in `tmux` that prints the arguments it received, one per line.
const dir = mkdtempSync(join(tmpdir(), 'tmux-test-'));
writeFileSync(join(dir, 'tmux'), '#!/bin/sh\nfor arg in "$@"; do printf "<%s>\\n" "$arg"; done\n');
chmodSync(join(dir, 'tmux'), 0o755);
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The way sshd runs it: the user's login shell gets the whole line.
const run = (command: string, path = `${dir}:/usr/bin:/bin`) => execFileSync('/bin/sh', ['-c', command], { env: { PATH: path, HOME: '/nonexistent' } })
  .toString().trim().split('\n').map((line) => line.slice(1, -1));

test('arguments survive both shells unchanged, `$` and quotes included', () => {
  assert.deepEqual(run(killCommand('$12')), ['kill-session', '-t', '$12']);
  assert.deepEqual(run(createCommand('work')), ['new-session', '-d', '-s', 'work', '-P', '-F', '#{session_id}']);
  // Not reachable (names are checked first), but quoting must hold on its own.
  assert.deepEqual(run(createCommand("a'; touch /tmp/x; echo '$(id)")).slice(3, 4), ["a'; touch /tmp/x; echo '$(id)"]);
  assert.equal(run(listCommand())[0], 'list-sessions');
});

test('attaching switches the mouse on quietly, and only when asked', () => {
  assert.deepEqual(run(attachCommand('$3', false)), ['-u', 'attach-session', '-t', '$3']);
  // The set-option output is discarded, so only the attach shows.
  assert.deepEqual(run(attachCommand('$3', true)), ['-u', 'attach-session', '-t', '$3']);
  assert.match(attachCommand('$3', true), /mouse on/);
});

test('a guest without tmux answers 127', () => {
  const empty = mkdtempSync(join(tmpdir(), 'no-tmux-'));
  try {
    // Only builtins are available, which is all the check may rely on.
    assert.throws(() => execFileSync('/bin/sh', ['-c', listCommand().replace(/:\/usr\/local\/bin[^"]*/, '')], { env: { PATH: empty } }), (err: any) => err.status === 127);
  } finally { rmSync(empty, { recursive: true, force: true }); }
});

test('sessions are parsed, newest first, with awkward names intact', () => {
  assert.deepEqual(parseSessions('$0|2|0|1798583000|0|bash|my work|x\n$1|1|1|1798583652|1|codex|main\n\njunk\n$x|1|0|1|0|a|b\n'), [
    { id: '$1', name: 'main', windows: 1, attached: 1, activeAt: 1798583652000, command: 'codex', mouse: true },
    { id: '$0', name: 'my work|x', windows: 2, attached: 0, activeAt: 1798583000000, command: 'bash', mouse: false },
  ]);
  assert.deepEqual(parseSessions(''), []);
  assert.equal(parseSessions(Array.from({ length: 500 }, (_, i) => `$${i}|1|0|${i}|0|sh|s${i}`).join('\n')).length, 100);
  assert.doesNotMatch(parseSessions('$0|1|0|1|0|sh|a\u001b[31mb')[0].name, /\u001b/);
});

test('only ids and names tmux could have produced are accepted', () => {
  for (const ok of ['$0', '$123']) assert.ok(isTmuxSessionId(ok));
  for (const bad of ['0', '$', '$1;id', '$1 ', '$(id)', 1, null, undefined]) assert.ok(!isTmuxSessionId(bad), String(bad));
  for (const ok of ['main', 'work-2', '_x', 'A']) assert.ok(isTmuxSessionName(ok));
  for (const bad of ['', '-t', 'a b', 'a:b', 'a.b', "a'b", 'x'.repeat(51), 5, null]) assert.ok(!isTmuxSessionName(bad), String(bad));
});

test('the layout counts the status line only when it is on top', () => {
  const panes = '0|0|79|22\n81|0|159|22\n';
  assert.deepEqual(parseLayout(`on|bottom\n${panes}`).map((p) => [p.top, p.bottom]), [[0, 22], [0, 22]]);
  assert.deepEqual(parseLayout(`2|top\n${panes}`).map((p) => [p.left, p.top, p.bottom]), [[0, 2, 24], [81, 2, 24]]);
  assert.deepEqual(parseLayout(`off|top\n${panes}`)[0], { left: 0, top: 0, right: 79, bottom: 22 });
  assert.deepEqual(parseLayout('on|bottom\nrubbish\n1|2|3\n-1|0|5|5'), []);
  assert.deepEqual(parseLayout(''), []);
});

test('a capture says when a full-screen program is in the way', () => {
  assert.deepEqual(parseCapture('0\n$ ls   \na\n\n\n'), { fullScreen: false, text: '$ ls\na' });
  assert.equal(parseCapture('1\nGNU nano\n').fullScreen, true);
});

test('only scrolling counts as scrolled back, also for a tmux that cannot name its mode', () => {
  for (const yes of ['1|copy-mode\n', '1|view-mode', '2|copy-mode', '1|']) assert.ok(parseScrolled(yes), yes);
  for (const no of ['0|\n', '0|copy-mode', '1|tree-mode', '1|clock-mode', '', '|']) assert.ok(!parseScrolled(no), no);
});

test('a folder is a whole path or nothing', () => {
  assert.equal(parseFolder('/home/maja/My files \n'), '/home/maja/My files ');
  assert.equal(parseFolder('\n'), '');
  assert.equal(parseFolder('no such session\n'), '');
});
