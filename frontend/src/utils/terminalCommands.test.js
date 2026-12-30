import test from 'node:test';
import assert from 'node:assert/strict';
import { lastCommand, promptPattern } from './terminalCommands.js';

const P = 'op@web-01:~$ ';
const find = (text, hints = [P]) => lastCommand(text.split('\n'), hints);

test('the last command and everything it printed', () => {
  const text = `${P}uptime\n 10:00 up 3 days\n${P}ls\na\n\nb  \n${P}`;
  assert.deepEqual(find(text), { command: 'ls', line: `${P}ls`, output: 'a\n\nb' });
  // Half a command is already typed, or Enter was pressed on empty lines.
  assert.equal(find(`${text}git sta`).command, 'ls');
  assert.equal(find(`${P}ls\na\n${P}\n${P}\n${P}`).output, 'a');
  assert.deepEqual(find(`${P}true\n${P}`), { command: 'true', line: `${P}true`, output: '' });
});

test('output whose command has scrolled away or was cleared is still copied', () => {
  assert.deepEqual(find(`498\n499\n500\n${P}`), { command: '', line: '', output: '498\n499\n500' });
  assert.equal(find(P), null);
  assert.equal(find(`\n\n${P}`), null);
});

test('a command that is still running gives what it printed so far', () => {
  assert.equal(find(`${P}ping host\nreply 1\nreply 2`).output, 'reply 1\nreply 2');
});

test('another directory is the same prompt', () => {
  assert.equal(find(`${P}cd /var/log\nop@web-01:/var/log$ ls\nsyslog\nop@web-01:/var/log$ `).command, 'ls');
  assert.equal(find('[root@db ~]# id\nuid=0\n[root@db etc]# ', ['[root@db ~]# ']).output, 'uid=0');
});

test('it works without having seen anybody type', () => {
  assert.equal(find(`${P}ls\na\n${P}`, []).command, 'ls');
  assert.equal(find('❯ ls\na\n❯', []).output, 'a');
  assert.equal(find('just some text\nwithout any', []), null);
  assert.equal(find('', []), null);
});

test('questions and passwords in between are part of the output', () => {
  const text = `${P}sudo apt upgrade\n[sudo] password for op:\n3 packages\nContinue? [Y/n] y\nDone.\n`;
  const hints = [P, '[sudo] password for op: ', 'Continue? [Y/n] '];
  assert.equal(find(`${text}${P}`, hints).command, 'sudo apt upgrade');
  assert.match(find(`${text}${P}`, hints).output, /^\[sudo\][^]*Done\.$/);
  // Also while it runs on after the question.
  assert.equal(find(text, hints).command, 'sudo apt upgrade');
});

test('output that contains prompt characters is not mistaken for a prompt', () => {
  const text = `${P}cat notes\ncosts $ 5\n> quoted\n# heading\nop@web-02:~$ other host\n${P}`;
  assert.equal(find(text).command, 'cat notes');
  assert.equal(find('$ echo\n5 $ x\n$ ', ['$ ']).command, 'echo');
  assert.equal(find('>>> 1+1\n2\n>>> ', ['>>> ']).output, '2');
});

test('a line that only looks like a prompt does not replace the one typed at', () => {
  assert.deepEqual(find(`${P}report\ncosts $ 5`), { command: 'report', line: `${P}report`, output: 'costs $ 5' });
  assert.equal(find(`${P}report\ncosts $ 5\ncosts $ 6`).output, 'costs $ 5\ncosts $ 6');
  assert.equal(find(`${P}copy\nprogress 44%\nprogress 45%`).output, 'progress 44%\nprogress 45%');
  // A real prompt nobody typed at yet, on another host: used before, and waiting.
  assert.equal(find(`${P}ssh db\nop@db:~$ id\nuid=0\nop@db:~$ `).command, 'id');
});

test('special characters in a prompt are taken literally', () => {
  assert.ok(promptPattern('(a+b) [x]* $ ').test('(a+b) [y]* $ ls'));
  assert.equal(promptPattern('   '), null);
});
