// Run with:  node --test src/utils/metricChart.test.js   (from frontend/)
process.env.TZ = 'Europe/Copenhagen';
const { default: test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const {
  metricPoints, nearestSample, rangeText, sampleStep, sampleTime, seriesPaths, stepText, summarize, timeAxis, valueAxis,
} = await import('./metricChart.js');

const at = (text) => new Date(text).getTime();
const HOUR = 3_600_000;
const labels = (axis) => axis.map((tick) => tick.label);

test('rrd rows become points; missing samples stay missing instead of turning into zero', () => {
  const points = metricPoints([
    { time: 120, cpu: 0.5, mem: 512, maxmem: 1024, netin: 10, netout: 0, diskread: 1, diskwrite: 2 },
    { time: 60 },
    { cpu: 1 }, null,
  ]);
  assert.equal(points.length, 2);
  assert.deepEqual(points[0], { at: 60_000, cpu: null, mem: null, memBytes: null, memTotal: null, netin: null, netout: null, diskread: null, diskwrite: null });
  assert.equal(points[1].cpu, 50);
  assert.equal(points[1].mem, 50);
  assert.equal(points[1].netout, 0);
  assert.deepEqual(metricPoints(undefined), []);
  assert.deepEqual(metricPoints({ error: 'x' }), []);
});

test('the summary ignores missing samples and reports the last measured value', () => {
  const points = metricPoints([{ time: 60, cpu: 0.1 }, { time: 120, cpu: 0.3 }, { time: 180 }]);
  const { latest, average, peak } = summarize(points, 'cpu');
  assert.deepEqual([latest, Math.round(average), peak], [30, 20, 30]);
  assert.equal(summarize(points, 'netin'), null);
});

test('percent axes show their scale: idle stays low, memory always runs to 100%', () => {
  assert.equal(valueAxis('percent', 0.3).max, 4);
  assert.deepEqual(labels(valueAxis('percent', 37).ticks), ['0%', '10%', '20%', '30%', '40%']);
  assert.equal(valueAxis('percent', 97).max, 100);
  assert.ok(valueAxis('percent', 130).max >= 130);
  assert.deepEqual(labels(valueAxis('share', 12).ticks), ['0%', '25%', '50%', '75%', '100%']);
  assert.ok(valueAxis('share', 104).max >= 104);
});

test('rate axes pick a unit and use round numbers in it', () => {
  assert.deepEqual(labels(valueAxis('rate', 90 * 1024).ticks), ['0', '25 KB/s', '50 KB/s', '75 KB/s', '100 KB/s']);
  assert.deepEqual(labels(valueAxis('rate', 1.5 * 1024 ** 2).ticks), ['0', '0.5 MB/s', '1.0 MB/s', '1.5 MB/s']);
  assert.equal(valueAxis('rate', 0).ticks[0].label, '0');
  for (const peak of [1, 900, 5000, 3e6, 7e9]) assert.ok(valueAxis('rate', peak).max >= peak, String(peak));
});

test('time axes use round local clock times that suit the range', () => {
  const end = at('2026-12-29T11:21:00+01:00');
  assert.deepEqual(labels(timeAxis(end - HOUR, end, 6)), ['10:30', '10:40', '10:50', '11:00', '11:10', '11:20']);
  assert.deepEqual(labels(timeAxis(end - 24 * HOUR, end, 6)), ['12:00', '16:00', '20:00', 'Tue 29', '04:00', '08:00']);
  assert.deepEqual(labels(timeAxis(end - 7 * 24 * HOUR, end, 7)), ['Wed 23', 'Thu 24', 'Fri 25', 'Sat 26', 'Sun 27', 'Mon 28', 'Tue 29']);
  assert.deepEqual(labels(timeAxis(end - 365 * 24 * HOUR, end, 6)), ['Jan 2026', 'Apr', 'Jul', 'Oct']);
});

test('time axes never exceed the room and stay in order across a clock change', () => {
  for (const night of ['2026-03-29T12:00:00+02:00', '2026-10-25T12:00:00+01:00']) {
    for (const hours of [1, 6, 24, 72, 168, 720, 8760]) {
      for (const room of [2, 4, 8]) {
        const ticks = timeAxis(at(night) - hours * HOUR, at(night), room);
        assert.ok(ticks.length >= 1 || hours * HOUR < 8 * HOUR, `${night} ${hours}h room ${room}: no ticks`);
        assert.ok(ticks.length <= room + 1, `${night} ${hours}h room ${room}: ${ticks.length}`);
        assert.ok(ticks.every((tick, index) => index === 0 || tick.at > ticks[index - 1].at));
      }
    }
  }
});

test('the range and resolution are described in words', () => {
  assert.equal(rangeText(at('2026-12-29T10:21:00+01:00'), at('2026-12-29T11:21:00+01:00')), 'Tue 29 Dec, 10:21–11:21');
  assert.equal(rangeText(at('2026-12-28T11:00:00+01:00'), at('2026-12-29T11:00:00+01:00')), 'Mon 28 Dec, 11:00 – Tue 29 Dec, 11:00');
  assert.equal(sampleTime(at('2026-12-29T10:21:00+01:00')), 'Tue 29 Dec, 10:21');
  assert.deepEqual([60_000, 1_800_000, HOUR, 6 * HOUR, 24 * HOUR, 168 * HOUR].map(stepText), ['minute', '30 minutes', 'hour', '6 hours', 'day', '7 days']);
});

test('downtime breaks the line, and a lone sample is still drawn', () => {
  const points = metricPoints([{ time: 60, cpu: 0.1 }, { time: 120, cpu: 0.2 }, { time: 180 }, { time: 240, cpu: 0.3 }, { time: 600, cpu: 0.4 }, { time: 660, cpu: 0.5 }]);
  const step = sampleStep(points);
  assert.equal(step, 60_000);
  const paths = seriesPaths(points, 'cpu', step, (time) => time / 60_000, (value) => value, 100);
  assert.deepEqual(paths.lines, ['M1.0,10.0 L2.0,20.0', 'M10.0,40.0 L11.0,50.0']);
  assert.deepEqual(paths.dots, [[4, 30]]);
  assert.equal(paths.areas[0], 'M1.0,10.0 L2.0,20.0 L2.0,100 L1.0,100 Z');
});

test('nearestSample finds the closest sample at any position', () => {
  const points = [10, 20, 50].map((time) => ({ at: time }));
  assert.deepEqual([0, 14, 16, 35, 36, 99].map((time) => nearestSample(points, time)), [0, 0, 1, 1, 2, 2]);
  assert.equal(nearestSample([], 5), -1);
});
