import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCron, cronMatches, nextRun } from '../server/cron.mjs';

const at = (s) => new Date(s);

test('parses wildcards, steps, lists, ranges', () => {
  const c = parseCron('*/15 9-17 * * 1,3,5');
  assert.ok(c.minutes.has(0) && c.minutes.has(15) && c.minutes.has(45) && !c.minutes.has(7));
  assert.ok(c.hours.has(9) && c.hours.has(17) && !c.hours.has(8));
  assert.ok(c.dow.has(1) && c.dow.has(3) && c.dow.has(5) && !c.dow.has(2));
  assert.equal(c.dom.size, 31);
});

test('rejects malformed expressions', () => {
  assert.throws(() => parseCron('* * *'));
  assert.throws(() => parseCron('61 * * * *'));
  assert.throws(() => parseCron('*/0 * * * *'));
  assert.throws(() => parseCron('5-1 * * * *'));
});

test('dow 7 aliases to Sunday', () => {
  const c = parseCron('0 0 * * 7');
  assert.ok(c.dow.has(0));
});

test('matches minutes in local time', () => {
  const c = parseCron('30 7 * * *');
  assert.equal(cronMatches(c, at('2026-12-13T07:30:00'), undefined), true);
  assert.equal(cronMatches(c, at('2026-12-13T07:31:00'), undefined), false);
});

test('dom and dow are OR-ed when both restricted', () => {
  const c = parseCron('0 12 1 * 1'); // 1st of month OR Monday
  assert.equal(cronMatches(c, at('2026-06-01T12:00:00'), undefined), true); // Monday+1st
  assert.equal(cronMatches(c, at('2026-06-08T12:00:00'), undefined), true); // Monday
  assert.equal(cronMatches(c, at('2026-06-02T12:00:00'), undefined), false); // Tuesday, 2nd
});

test('nextRun finds the next slot across days', () => {
  const c = parseCron('15 3 * * *');
  const next = nextRun(c, at('2026-12-13T10:00:00'), undefined);
  assert.equal(next.getFullYear(), 2026);
  assert.equal(next.getMonth(), 11);
  assert.equal(next.getDate(), 14);
  assert.equal(next.getHours(), 3);
  assert.equal(next.getMinutes(), 15);
});

test('nextRun respects a named timezone', () => {
  const c = parseCron('0 9 * * *');
  const next = nextRun(c, at('2026-12-13T02:00:00Z'), 'Asia/Singapore');
  // 09:00 SGT == 01:00 UTC
  assert.equal(next.toISOString(), '2026-12-14T01:00:00.000Z');
});

test('nextRun handles monthly schedules', () => {
  const c = parseCron('0 0 1 * *');
  const next = nextRun(c, at('2026-12-13T10:00:00'), undefined);
  assert.equal(next.getMonth(), 0);
  assert.equal(next.getDate(), 1);
});
