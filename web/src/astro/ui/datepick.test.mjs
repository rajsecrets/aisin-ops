// Shared part: the date picker (parts/datepick.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, dayName, isIso, monthCells, parseTime, pickDay, pickerHtml, quickDays, whenText } from './datepick.js';

test('parseTime: the ways people type a time', () => {
  const ok = { 9: '9:00 am', 930: '9:30 am', '9:30': '9:30 am', '9:30 pm': '9:30 pm', '9.30pm': '9:30 pm', '21:00': '9:00 pm', '12 am': '12:00 am', '12pm': '12:00 pm', '0:15': '12:15 am', '4:25': '4:25 am' };
  for (const [k, v] of Object.entries(ok)) assert.equal(parseTime(k), v, k);
  for (const bad of ['xyz', '25:00', '9:75', '13 pm', '0 am', '9:3']) assert.equal(parseTime(bad), null, bad);
  assert.equal(parseTime(''), '');
  assert.equal(parseTime('   '), '');
});

test('dates count in UTC, so no day is lost', () => {
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dayName('2026-11-26'), 'Thu 26 Nov');
  assert.ok(isIso('2026-11-26'));
  assert.ok(!isIso('2026-02-30'));
  assert.ok(!isIso('26 Nov'));
});

test('whenText: one day, a span, and a time', () => {
  assert.equal(whenText({ start: '2026-11-26' }), 'Thu 26 Nov');
  assert.equal(whenText({ start: '2026-11-26', end: '2026-11-28', time: '9:30 am' }), 'Thu 26 to Sat 28 Nov, 9:30 am');
  assert.equal(whenText({ start: '2026-10-31', end: '2026-11-02' }), 'Sat 31 Oct to Mon 2 Nov');
  assert.equal(whenText({ start: null }), 'No date');
});

test('monthCells: 42 days from Monday; November 2026 starts on Sun 1, after 6 October days', () => {
  const c = monthCells(2026, 10);
  assert.equal(c.length, 42);
  assert.equal(c[0].iso, '2026-10-26');
  assert.ok(c[0].out);
  assert.equal(c[6].iso, '2026-11-01');
  assert.ok(!c[6].out);
});

test('pickDay: first click sets the start, a later day the end, an earlier day starts again', () => {
  let s = { start: '2026-11-23', end: null, picked: false };
  s = pickDay(s, '2026-11-26');
  assert.deepEqual([s.start, s.end], ['2026-11-26', null], 'the first click after opening moves the start');
  s = pickDay(s, '2026-11-28');
  assert.deepEqual([s.start, s.end], ['2026-11-26', '2026-11-28']);
  s = pickDay(s, '2026-11-20');
  assert.deepEqual([s.start, s.end], ['2026-11-20', null], 'with an end set, a click starts a new span');
  s = pickDay(s, '2026-11-18');
  assert.deepEqual([s.start, s.end], ['2026-11-18', null], 'an earlier day is a new start');
  const one = pickDay(pickDay({ start: '2026-11-23', picked: false }, '2026-11-24', { range: false }), '2026-11-27', { range: false });
  assert.deepEqual([one.start, one.end], ['2026-11-27', null], 'single day mode never sets an end');
});

test('quick days: Today, Tomorrow, and Monday next week', () => {
  assert.deepEqual(quickDays('2026-11-24'), [['Today', '2026-11-24'], ['Tomorrow', '2026-11-25'], ['Next week', '2026-11-30']]);
  assert.equal(quickDays('2026-11-30')[2][1], '2026-12-07', 'from a Monday, next week is seven days on');
});

test('the picker: no duration, no repeat; the span shaded; today ringed; days outside min and max off', () => {
  const html = pickerHtml({ start: '2026-11-26', end: '2026-11-28', time: '9:30 am', view: [2026, 10] }, { today: '2026-11-24', min: '2026-11-02' });
  assert.doesNotMatch(html, /Repeat|Duration|25m|1h30/);
  assert.match(html, /class="pt-cd pt-sel pt-from" data-cd="2026-11-26"/);
  assert.match(html, /class="pt-cd pt-mid" data-cd="2026-11-27"/);
  assert.match(html, /class="pt-cd pt-sel pt-to" data-cd="2026-11-28"/);
  assert.match(html, /class="pt-cd pt-tdy" data-cd="2026-11-24"/);
  assert.match(html, /data-cd="2026-11-01" aria-label="Sunday 1 November 2026" aria-pressed="false" disabled/);
  assert.match(html, /Thu 26 Nov to Sat 28 Nov, 3 days/);
  assert.match(html, /value="9:30 am"/);
});
