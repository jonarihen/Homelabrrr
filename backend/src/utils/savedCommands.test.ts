import test from 'node:test';
import assert from 'node:assert/strict';
import { savedCommand } from './savedCommands.ts';

test('a saved command keeps its lines and nothing a terminal would obey', () => {
  assert.deepEqual(savedCommand({ name: ' Update ', command: 'sudo apt update &&\r\n\tsudo apt upgrade\n', run: 1, user_id: 3 }),
    { name: 'Update', command: 'sudo apt update &&\n\tsudo apt upgrade', run: false });
  assert.equal(savedCommand({ name: 'x', command: 'ls', run: true }).run, true);
  for (const command of ['', '  ', 42, 'x'.repeat(4001), 'ls\x1b[2J', 'ls\x03', 'ls\u009b']) assert.throws(() => savedCommand({ name: 'x', command }), { status: 400 });
  for (const name of ['', 'x'.repeat(65), 'a\nb', 'safe\u202erm']) assert.throws(() => savedCommand({ name, command: 'ls' }), { status: 400 });
});
