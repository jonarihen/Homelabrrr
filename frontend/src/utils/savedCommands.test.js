import test from 'node:test';
import assert from 'node:assert/strict';
import { findCommands, nameFor } from './savedCommands.js';

test('a command names itself after its first line', () => {
  assert.equal(nameFor('sudo systemctl restart caddy\necho done'), 'systemctl restart caddy');
  assert.match(nameFor('journalctl -u app --since today | grep -i error | less'), /^journalctl -u app .{1,21}…$/);
});

test('the search looks in names and commands, names first', () => {
  const commands = [{ name: 'Logs', command: 'journalctl -fu app' }, { name: 'app restart', command: 'systemctl restart app' }, { name: 'Disk', command: 'df -h' }];
  const names = (query) => findCommands(commands, query).map(({ name }) => name);
  assert.deepEqual(names(''), ['app restart', 'Disk', 'Logs']);
  assert.deepEqual(names('app'), ['app restart', 'Logs']);
  assert.deepEqual(names('APP journal'), ['Logs']);
  assert.deepEqual(names('nothing'), []);
});
