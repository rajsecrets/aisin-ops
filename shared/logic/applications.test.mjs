// node --test shared/logic/applications.test.mjs   The applications switch rule (applications.js), plan section 10.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applicationsState, CLOSING_SOON_MS, isTakingNow, msOf, windowOf } from './applications.js';

const SEC = 1000;
const HOUR = 3600 * SEC;
const DAY = 24 * HOUR;
const OPEN = Date.UTC(2027, 0, 4, 3, 30); // Mon 4 Jan 2027, 9:00 am IST
const CLOSE = Date.UTC(2027, 0, 24, 18, 29); // Sun 24 Jan 2027, 11:59 pm IST
const START = Date.UTC(2027, 1, 7, 18, 30);
const ts = (ms) => ({ toMillis: () => ms });
const NEW = { status: 'Applications open', openAt: ts(OPEN), closeAt: ts(CLOSE), firstWeekStart: ts(START) };
const OLD = { status: 'open', opensAt: ts(OPEN), closesAt: ts(CLOSE), startDate: '2027-02-08' };
const at = (c, now) => applicationsState(c, now).state;

test('closing soon is the last 3 days', () => {
  assert.equal(CLOSING_SOON_MS, 3 * 24 * 3600 * 1000);
});

test('the five states at their edges (new names)', () => {
  assert.equal(at({ ...NEW, status: 'Planning' }, OPEN), 'notset');
  assert.equal(at(NEW, OPEN - SEC), 'scheduled');
  assert.equal(at(NEW, OPEN), 'open');
  assert.equal(at(NEW, OPEN + SEC), 'open');
  assert.equal(at(NEW, CLOSE - CLOSING_SOON_MS - SEC), 'open');
  assert.equal(at(NEW, CLOSE - CLOSING_SOON_MS), 'closing', 'exactly 72 hours left is closing soon');
  assert.equal(at(NEW, CLOSE - CLOSING_SOON_MS + SEC), 'closing');
  assert.equal(at(NEW, CLOSE - SEC), 'closing');
  assert.equal(at(NEW, CLOSE), 'closed', 'at closeAt it is closed');
  assert.equal(at(NEW, CLOSE + SEC), 'closed');
});

test('what comes back with the state', () => {
  assert.deepEqual(applicationsState(NEW, OPEN - HOUR), { state: 'scheduled', openAt: OPEN, closeAt: CLOSE, startAt: START, msLeft: HOUR });
  assert.deepEqual(applicationsState(NEW, CLOSE - DAY), { state: 'closing', openAt: OPEN, closeAt: CLOSE, startAt: START, msLeft: DAY });
  assert.equal(applicationsState(NEW, OPEN).msLeft, CLOSE - OPEN);
  assert.equal(applicationsState(NEW, CLOSE).msLeft, null);
  assert.deepEqual(applicationsState({ status: 'Planning' }, OPEN), { state: 'notset', openAt: null, closeAt: null, startAt: null, msLeft: null });
});

test('old names only (the Cohort 2 shape)', () => {
  assert.equal(at(OLD, OPEN - SEC), 'scheduled');
  assert.equal(at(OLD, OPEN), 'open');
  assert.equal(at(OLD, CLOSE - CLOSING_SOON_MS), 'closing');
  assert.equal(at(OLD, CLOSE), 'closed');
  assert.equal(windowOf(OLD).startAt, Date.UTC(2027, 1, 8));
});

test('both names set: the new name wins; a null new name falls back to the old', () => {
  const both = { ...OLD, ...NEW, opensAt: ts(OPEN - 9 * DAY), closesAt: ts(CLOSE + 9 * DAY), startDate: '2030-01-01' };
  assert.deepEqual(windowOf(both), { openAt: OPEN, closeAt: CLOSE, startAt: START });
  assert.deepEqual(windowOf({ ...OLD, openAt: null, closeAt: null, firstWeekStart: null }), { openAt: OPEN, closeAt: CLOSE, startAt: Date.UTC(2027, 1, 8) });
});

test('status words: both open words take applications; Planning is not set; Reviewing or later is closed', () => {
  for (const s of ['Reviewing', 'Onboarding', 'Running', 'Closing', 'Closed', 'Archived', 'closed']) assert.equal(at({ ...NEW, status: s }, OPEN + DAY), 'closed', s);
  for (const s of ['Planning', undefined, 'draft', '']) assert.equal(at({ ...NEW, status: s }, OPEN + DAY), 'notset', String(s));
  assert.equal(at({ status: 'open' }, OPEN), 'open', 'an old open cohort with no dates is open');
  assert.equal(at({ status: 'Applications open', closeAt: ts(CLOSE) }, 0), 'open', 'no openAt: open from the start');
  assert.equal(isTakingNow(NEW, OPEN), true);
  assert.equal(isTakingNow(NEW, CLOSE - DAY), true);
  assert.equal(isTakingNow(NEW, OPEN - 1), false);
  assert.equal(isTakingNow(null, OPEN), false);
});

test('every kind of stored time', () => {
  assert.equal(msOf(ts(5)), 5);
  assert.equal(msOf(new Date(7)), 7);
  assert.equal(msOf(9), 9);
  assert.equal(msOf('2027-01-04T03:30:00Z'), OPEN);
  assert.equal(msOf({ seconds: 10, nanoseconds: 5e6 }), 10005);
  assert.equal(msOf({ _seconds: 10, _nanoseconds: 0 }), 10000);
  for (const bad of [null, undefined, '', 'soon', NaN, {}, new Date('x')]) assert.equal(msOf(bad), null);
  assert.deepEqual(windowOf({ openAt: new Date(OPEN), closeAt: CLOSE, firstWeekStart: '2027-02-07T18:30:00.000Z' }), { openAt: OPEN, closeAt: CLOSE, startAt: START });
  assert.deepEqual(windowOf(undefined), { openAt: null, closeAt: null, startAt: null });
});
