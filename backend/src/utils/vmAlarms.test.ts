import test from 'node:test';
import assert from 'node:assert/strict';
import { diskLevel, levelMessage, parseAlarm, stepLevel, stepPower, type LevelState, type PowerState } from './vmAlarms.ts';

const MIN = 60_000;

test('settings are cleaned per kind, and nonsense is explained', () => {
  assert.deepEqual(parseAlarm({ kind: 'disk', threshold: 85, minutes: 5, mountpoint: '/srv', byMail: true }),
    { kind: 'disk', byMail: true, byDiscord: false, threshold: 85, minutes: null, mountpoint: '/srv' });
  assert.deepEqual(parseAlarm({ kind: 'cpu', threshold: 90, mountpoint: '/', byDiscord: true }),
    { kind: 'cpu', byMail: false, byDiscord: true, threshold: 90, minutes: 10, mountpoint: '' });
  assert.deepEqual(parseAlarm({ kind: 'stopped', threshold: 5, byMail: true }),
    { kind: 'stopped', byMail: true, byDiscord: false, threshold: null, minutes: null, mountpoint: '' });
  for (const [input, message] of [
    [null, /about/], [{ kind: 'fire', byMail: true }, /about/], [{ kind: 'stopped' }, /mail, Discord/], [{ kind: 'stopped', byMail: 'yes' }, /mail, Discord/],
    [{ kind: 'disk', threshold: 0, byMail: true }, /1 and 99/], [{ kind: 'disk', threshold: '85', byMail: true }, /1 and 99/], [{ kind: 'disk', threshold: 85.5, byMail: true }, /1 and 99/],
    [{ kind: 'disk', threshold: 85, mountpoint: '/a\nb', byMail: true }, /disk/], [{ kind: 'cpu', threshold: 85, minutes: 0, byMail: true }, /120 minutes/],
  ] as const) assert.match((parseAlarm(input) as { error: string }).error, message);
});

function run(alarm: { threshold: number; minutes: number | null }, values: [minute: number, percent: number][]) {
  let state: LevelState = {};
  const events: string[] = [];
  for (const [minute, percent] of values) {
    const next = stepLevel(alarm, state, { percent }, minute * MIN);
    state = next.state;
    if (next.event) events.push(`${minute}:${next.event}`);
  }
  return { events, state };
}

test('a disk alarm goes off at its limit and is over a little below it', () => {
  const { events, state } = run({ threshold: 85, minutes: null }, [[0, 84.9], [5, 85], [10, 90], [15, 84], [20, 82.1], [25, 82], [30, 50]]);
  assert.deepEqual(events, ['5:fired', '25:cleared']);
  assert.equal(state.percent, 50);
});

test('a value that hovers around the limit does not send one message after the other', () => {
  const values = Array.from({ length: 20 }, (_, i) => [i * 2, i % 2 ? 70 : 90] as [number, number]);
  // The first round, then silence for half an hour, then one more.
  assert.deepEqual(run({ threshold: 85, minutes: null }, values).events, ['0:fired', '2:cleared', '32:fired', '34:cleared']);
});

test('memory and processor have to stay above the limit for the chosen time', () => {
  assert.deepEqual(run({ threshold: 90, minutes: 10 }, [[0, 95], [5, 95], [9, 80], [10, 95], [15, 99], [20, 92], [21, 60]]).events, ['20:fired', '21:cleared']);
});

test('the fullest filesystem counts, unless one was chosen', () => {
  const disks = [{ mountpoint: '/', usedBytes: 20, totalBytes: 100 }, { mountpoint: '/srv', usedBytes: 90, totalBytes: 100 }, { mountpoint: '/odd', usedBytes: null, totalBytes: 0 }];
  assert.deepEqual(diskLevel(disks, ''), { percent: 90, where: '/srv' });
  assert.deepEqual(diskLevel(disks, '/'), { percent: 20, where: '/' });
  assert.equal(diskLevel(disks, '/gone'), null);
  assert.equal(diskLevel([], ''), null);
});

test('stopping, starting and rebooting are told apart', () => {
  const watch = (looks: [string, number?][]) => {
    let state: PowerState = {};
    return looks.map(([status, uptime], i) => { const next = stepPower(state, { status, uptime }, i * MIN); state = next.state; return next.event; });
  };
  assert.deepEqual(watch([['running', 500], ['running', 560], ['stopped'], ['stopped'], ['stopped'], ['running', 10]]), [null, null, null, 'stopped', null, 'started']);
  // Off for a single look, or not seen off at all: that was a reboot.
  assert.deepEqual(watch([['running', 500], ['stopped'], ['running', 20], ['running', 80]]), [null, null, 'rebooted', null]);
  assert.deepEqual(watch([['running', 500], ['running', 15]]), [null, 'rebooted']);
  // The first look, a pause and an unreachable host say nothing.
  assert.deepEqual(watch([['stopped'], ['running', 5]]), [null, 'started']);
  assert.deepEqual(watch([['running', 500], ['paused', 520], ['unknown'], ['running', 700]]), [null, null, null, null]);
});

test('messages say what, how much and which limit', () => {
  assert.deepEqual(levelMessage('web-01', { kind: 'disk', threshold: 85, minutes: null }, { percent: 91.4, where: '/srv' }, 'fired'), { title: 'web-01: Disk /srv is at 91%', body: 'The limit you set is 85%.' });
  assert.deepEqual(levelMessage('web-01', { kind: 'cpu', threshold: 90, minutes: 10 }, { percent: 60 }, 'cleared'), { title: 'web-01: Processor is back to 60%', body: 'It is below the limit of 90% again.' });
});

test('an alarm that comes back during the quiet time is told when it is over', () => {
  // Again above the limit after 4 minutes, and it stays there.
  assert.deepEqual(run({ threshold: 85, minutes: null }, [[0, 90], [2, 70], [4, 90], [20, 91], [29, 92], [30, 93], [40, 93], [50, 60]]).events, ['0:fired', '2:cleared', '30:fired', '50:cleared']);
  // Just below the limit is not worth a message, and one never told is not reported as over.
  assert.deepEqual(run({ threshold: 85, minutes: null }, [[0, 90], [2, 70], [4, 90], [31, 83], [35, 60]]).events, ['0:fired', '2:cleared']);
});

test('a restart soon after a start is noticed, old numbers from the host are not one', () => {
  const watch = (looks: [second: number, uptime: number][]) => {
    let state: PowerState = {};
    return looks.map(([second, uptime]) => { const next = stepPower(state, { status: 'running', uptime }, second * 1000); state = next.state; return next.event; });
  };
  assert.deepEqual(watch([[0, 10], [60, 20], [120, 80]]), [null, 'rebooted', null]);
  // The portal was away for ten hours.
  assert.deepEqual(watch([[0, 3600], [36_000, 7200]]), [null, 'rebooted']);
  // The host refreshes its numbers now and then; they lag, or stand still for a while.
  assert.deepEqual(watch([[0, 10], [60, 45], [120, 128], [180, 128], [240, 128], [300, 310]]), [null, null, null, null, null, null]);
  assert.deepEqual(watch([[0, 5000], [60, 5000], [180, 5001], [240, 5240]]), [null, null, null, null]);
});

test('an alarm with a very low limit can end as well', () => {
  for (const threshold of [1, 2, 3]) assert.deepEqual(run({ threshold, minutes: null }, [[0, 5], [5, 0.2]]).events, ['0:fired', '5:cleared'], `${threshold}%`);
});
