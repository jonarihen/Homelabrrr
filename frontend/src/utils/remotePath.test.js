import test from 'node:test';
import assert from 'node:assert/strict';
import { absolutePath, baseName, completeOnTab, folderProblem, joinPath, parentOf, shellQuote, splitTyped, suggestNames, typedPath } from './remotePath.js';

const where = { here: '/var/www', home: '/home/maja' };
const folder = (name) => ({ name, type: 'directory' });
const file = (name) => ({ name, type: 'file' });
const names = (entries, part) => suggestNames(entries, part).map(({ name }) => name);

test('paths are joined and taken apart around the root', () => {
  assert.equal(joinPath('/', 'etc'), '/etc');
  assert.equal(joinPath('/etc', 'nginx'), '/etc/nginx');
  assert.deepEqual(['/etc/nginx', '/etc', '/'].map(parentOf), ['/etc', '/', '/']);
  assert.equal(baseName('/etc/nginx'), 'nginx');
});

test('typed paths become absolute', () => {
  for (const [typed, path] of [
    ['/etc/nginx/', '/etc/nginx'], ['/', '/'], ['', '/var/www'], ['site', '/var/www/site'], ['./site/', '/var/www/site'],
    ['..', '/var'], ['../log', '/var/log'], ['/etc/../../srv', '/srv'], ['//etc///nginx', '/etc/nginx'],
    ['~', '/home/maja'], ['~/', '/home/maja'], ['~/deploy', '/home/maja/deploy'], ['~backup', '/var/www/~backup'],
    ['  /etc/hosts \n', '/etc/hosts'], ['/srv/My photos/2026\n', '/srv/My photos/2026'],
    ['/srv/My\\ photos', '/srv/My photos'], ["'/srv/My photos'", '/srv/My photos'], ['"/etc/hosts"\n', '/etc/hosts'],
  ]) assert.equal(typedPath(typed, where), path, JSON.stringify(typed));
  assert.equal(absolutePath('~/x', { here: '/', home: '/' }), '/x');
});

test('the part being typed is separate from its folder, and the field keeps what was typed', () => {
  assert.deepEqual(splitTyped('/etc/ng', where), { start: '/etc/', part: 'ng', folder: '/etc' });
  assert.deepEqual(splitTyped('/etc/nginx/', where), { start: '/etc/nginx/', part: '', folder: '/etc/nginx' });
  assert.deepEqual(splitTyped('~/de', where), { start: '~/', part: 'de', folder: '/home/maja' });
  assert.deepEqual(splitTyped('sit', where), { start: '', part: 'sit', folder: '/var/www' });
  assert.deepEqual(splitTyped('/srv/My\\ ph', where), { start: '/srv/', part: 'My ph', folder: '/srv' });
  // The space may be the middle of a name.
  assert.equal(splitTyped('/srv/My ', where).part, 'My ');
});

test('suggestions: the name itself, then beginnings, then the rest, folders first in each', () => {
  const entries = [file('sshd.log'), folder('sshd_config.d'), folder('openssh'), file('ssh'), file('notes.txt'), file('my-ssh.txt'), folder('.ssh')];
  assert.deepEqual(names(entries, 'ssh'), ['ssh', 'sshd_config.d', 'sshd.log', 'openssh', 'my-ssh.txt']);
  assert.deepEqual(names(entries, 'SSH').slice(0, 2), ['sshd_config.d', 'ssh']);
  assert.deepEqual(names(entries, ''), ['openssh', 'sshd_config.d', 'my-ssh.txt', 'notes.txt', 'ssh', 'sshd.log']);
  assert.deepEqual(names([folder('v10'), folder('v9')], 'v'), ['v9', 'v10']);
  assert.equal(suggestNames(entries, 'ssh').find(({ name }) => name === 'openssh').at, 4);
});

test('hidden files only after a dot, and links to folders count as folders', () => {
  const entries = [folder('.ssh'), file('.bashrc'), folder('deploy'), { name: 'bin', type: 'symlink', target: 'directory' }, { name: 'gone', type: 'symlink' }];
  assert.deepEqual(names(entries, ''), ['bin', 'deploy', 'gone']);
  assert.deepEqual(names(entries, '.'), ['.ssh', '.bashrc']);
  assert.deepEqual(suggestNames(entries, 'bin'), [{ name: 'bin', folder: true, at: 0 }]);
  assert.deepEqual(suggestNames(entries, '~', '/etc/'), []);
  for (const part of ['..', '~']) assert.deepEqual(suggestNames(entries, part), [{ name: part, folder: true, at: 0 }]);
});

test('Tab goes to the longest common beginning, then to the chosen entry', () => {
  const tab = (entries, part, active = part ? 0 : -1, picked = false) => completeOnTab(part, suggestNames(entries, part), active, picked);
  const sites = [folder('sites-available'), folder('sites-enabled'), file('nginx.conf')];
  assert.deepEqual(tab(sites, 'si'), { part: 'sites-' });
  assert.deepEqual(tab(sites, 'sites-'), { take: 0 });
  assert.deepEqual(tab(sites, 'sites-e'), { take: 0 });
  assert.deepEqual(tab(sites, 'sites-', 1, true), { take: 1 });
  // The case is corrected on the way.
  assert.deepEqual(tab([folder('Documents'), folder('Downloads')], 'do'), { part: 'Do' });
  assert.deepEqual(tab([folder('README'), file('readme.md')], 're'), { take: 0 });
});

test('Tab without anything typed points at the first entry, or walks into the only one', () => {
  const options = suggestNames([folder('a'), folder('b')], '');
  assert.deepEqual(completeOnTab('', options, -1, false), { choose: 0 });
  assert.deepEqual(completeOnTab('', options, 0, true), { take: 0 });
  assert.deepEqual(completeOnTab('', suggestNames([folder('only')], ''), -1, false), { take: 0 });
});

test('Tab leaves the field when there is nothing to complete', () => {
  assert.equal(completeOnTab('zzz', [], -1, false), null);
  assert.equal(completeOnTab('hosts', suggestNames([file('hosts')], 'hosts'), 0, false), null);
  assert.deepEqual(completeOnTab('nginx', suggestNames([folder('nginx')], 'nginx'), 0, false), { take: 0 });
});

test('only a match inside the names is completed by taking it', () => {
  assert.deepEqual(completeOnTab('ginx', suggestNames([folder('nginx'), file('nginx.conf')], 'ginx'), 0, false), { take: 0 });
});

test('a folder that does not open says why', () => {
  const error = (code, text) => ({ response: { data: { code, error: text } } });
  assert.equal(folderProblem('/x', error('SFTP_PATH_NOT_FOUND')), 'There is no folder /x.');
  assert.equal(folderProblem('/root', error('SFTP_PERMISSION_DENIED')), 'This login may not open /root.');
  assert.equal(folderProblem('/x', error('SSH_TIMEOUT', 'The server did not respond in time')), 'The server did not respond in time');
  assert.match(folderProblem('/x', new Error('Network Error')), /did not answer/);
});

test('a path in a command survives the shell', () => {
  assert.equal(shellQuote('/etc/nginx/nginx.conf'), '/etc/nginx/nginx.conf');
  assert.equal(shellQuote("/srv/it's (1).txt"), "'/srv/it'\\''s (1).txt'");
});
