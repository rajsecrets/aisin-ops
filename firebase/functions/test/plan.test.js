// npm test   (node --test test/plan.test.js, no Firebase needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseSettings, inWindow, decide, pickOpenCohort, reminderData, closeText, dateKey, MAX_PER_COHORT } from '../src/plan.js';
import { signUid, verifyUid, unsubscribeLink, signLink, verifyLink, dayOf, RESUME_MAX_DAYS } from '../src/token.js';

const IST = (s) => new Date(`${s}+05:30`);
const settings = normaliseSettings({
  notApplied: { enabled: true, afterDays: 2, beforeCloseDays: 3 },
  closingSoon: { enabled: true, daysBefore: [7, 1] },
  window: { startHour: 10, endHour: 18, tz: 'Asia/Kolkata' },
  minGapDays: 3, testMode: true,
});
const cohort = { id: 'cohort-2', name: 'Cohort 2', programme: 'Fundamentals of Safe AI', status: 'open',
  opensAt: IST('2026-10-01T00:00:00'), closesAt: IST('2026-10-31T23:59:59') };
const person = (o = {}) => ({ email: 'a@example.org', emailVerified: true, disabled: false, isStaff: false, emailOptOut: false,
  hasApplied: false, signedUpAt: IST('2026-10-05T09:00:00'), lastReminderAt: null, remindersSent: {}, ...o });

test('defaults are safe', () => {
  const s = normaliseSettings(null);
  assert.equal(s.exists, false);
  assert.equal(s.testMode, true);
  assert.equal(s.notApplied.enabled, false);
  assert.equal(normaliseSettings({ window: { tz: 'Not/AZone' } }).window.tz, 'Asia/Kolkata');
});

test('send window is India time', () => {
  assert.equal(inWindow(IST('2026-10-20T09:59:00'), settings.window), false);
  assert.equal(inWindow(IST('2026-10-20T10:00:00'), settings.window), true);
  assert.equal(inWindow(IST('2026-10-20T17:59:00'), settings.window), true);
  assert.equal(inWindow(IST('2026-10-20T18:00:00'), settings.window), false);
});

test('not applied: after afterDays, once per cohort', () => {
  const ctx = { now: IST('2026-10-06T11:00:00'), settings, cohort };
  assert.equal(decide(person(), ctx).reason, 'too-soon');
  const d = decide(person(), { ...ctx, now: IST('2026-10-07T11:00:00') });
  assert.equal(d.send, true);
  assert.equal(d.kind, 'notApplied');
  assert.equal(decide(person({ remindersSent: { 'cohort-2__notApplied': 1 } }), { ...ctx, now: IST('2026-10-07T11:00:00') }).send, false);
});

test('not applied waits for the cohort to open for early sign ups', () => {
  const p = person({ signedUpAt: IST('2026-08-01T10:00:00') });
  assert.equal(decide(p, { now: IST('2026-10-02T11:00:00'), settings, cohort }).reason, 'too-soon');
  assert.equal(decide(p, { now: IST('2026-10-03T11:00:00'), settings, cohort }).send, true);
});

test('closing soon: 7 days and 1 day before the closing day', () => {
  const sent = { 'cohort-2__notApplied': 1 };
  assert.equal(decide(person({ remindersSent: sent }), { now: IST('2026-10-23T11:00:00'), settings, cohort }).reason, 'nothing-due');
  const d7 = decide(person({ remindersSent: sent }), { now: IST('2026-10-24T11:00:00'), settings, cohort });
  assert.deepEqual([d7.kind, d7.stage, d7.daysLeft], ['closingSoon', 'closingSoon-7', 7]);
  const d1 = decide(person({ remindersSent: { ...sent, 'cohort-2__closingSoon-7': 1 } }), { now: IST('2026-10-30T11:00:00'), settings, cohort });
  assert.deepEqual([d1.stage, d1.daysLeft], ['closingSoon-1', 1]);
});

test('closing soon wins over not applied, and not applied stays out of the last days', () => {
  const d = decide(person({ signedUpAt: IST('2026-10-20T10:00:00') }), { now: IST('2026-10-29T11:00:00'), settings, cohort });
  assert.equal(d.stage, 'closingSoon-7');
  const only = normaliseSettings({ ...settings, closingSoon: { enabled: false } });
  assert.equal(decide(person(), { now: IST('2026-10-29T11:00:00'), settings: only, cohort }).reason, 'too-close-for-not-applied');
});

test('min gap, opt out, unverified, applied', () => {
  const ctx = { now: IST('2026-10-24T11:00:00'), settings, cohort };
  assert.equal(decide(person({ lastReminderAt: IST('2026-10-22T11:00:00') }), ctx).reason, 'min-gap');
  assert.equal(decide(person({ lastReminderAt: IST('2026-10-21T10:00:00') }), ctx).send, true);
  assert.equal(decide(person({ emailOptOut: true }), ctx).reason, 'opted-out');
  assert.equal(decide(person({ emailVerified: false }), ctx).reason, 'unverified');
  assert.equal(decide(person({ hasApplied: true }), ctx).reason, 'applied');
});

test('open cohort pick', () => {
  const now = IST('2026-10-20T11:00:00');
  assert.equal(pickOpenCohort([cohort, { ...cohort, id: 'x', status: 'closed' }], now).id, 'cohort-2');
  assert.equal(pickOpenCohort([cohort], IST('2026-11-01T00:00:01')), null);
});

test('email data and dates', () => {
  assert.equal(closeText(cohort.closesAt, 'Asia/Kolkata'), 'Saturday 31 October, 11:59 pm IST');
  assert.equal(dateKey(new Date('2026-10-20T20:00:00Z'), 'Asia/Kolkata'), '2026-10-21');
  const data = reminderData({ decision: { kind: 'closingSoon', daysLeft: 1 }, cohort, tz: 'Asia/Kolkata', first: 'Asha',
    applyUrl: 'https://aisafetyindia.org/apply.html', unsubscribeUrl: 'https://x.test/u' });
  assert.equal(data.title, 'Applications close tomorrow.');
  assert.match(data.note, /^Hi Asha, there is still time/);
  for (const v of Object.values(data)) assert.ok(!String(v).includes(String.fromCharCode(0x2014)), 'no em dashes');
});

test('unsubscribe token', () => {
  const secret = 'x'.repeat(40);
  const t = signUid('abc123', secret);
  assert.equal(verifyUid('abc123', t, secret), true);
  assert.equal(verifyUid('abc124', t, secret), false);
  assert.equal(verifyUid('abc123', t, 'y'.repeat(40)), false);
  assert.match(unsubscribeLink('https://h.test/unsubscribe', 'abc123', secret), /\?u=abc123&d=[0-9]+&t=[A-Za-z0-9_-]{43}$/);
  assert.throws(() => signUid('abc', 'short'));
});

// v2.10 Y9 (red team B8): links carry their signed issue day; any valid link stops reminders, only a fresh one may resume.
test('B8: v2 links: signed issue day, stop always, resume only within RESUME_MAX_DAYS', () => {
  const secret = 'x'.repeat(40);
  const now = new Date('2026-11-02T06:00:00Z');
  const link = new URL(unsubscribeLink('https://h.test/unsubscribe', 'abc123', secret, now));
  const d = link.searchParams.get('d'), t = link.searchParams.get('t');
  assert.equal(Number(d), dayOf(now));
  assert.deepEqual(verifyLink('abc123', t, d, secret, now), { ok: true, fresh: true });
  const later = (days) => new Date(now.getTime() + days * 864e5);
  assert.deepEqual(verifyLink('abc123', t, d, secret, later(RESUME_MAX_DAYS)), { ok: true, fresh: true }, 'day 180');
  assert.deepEqual(verifyLink('abc123', t, d, secret, later(RESUME_MAX_DAYS + 1)), { ok: true, fresh: false }, 'day 181: stop only');
  assert.deepEqual(verifyLink('abc123', t, d, secret, later(3650)), { ok: true, fresh: false }, 'ten years on: still stops');
  // the day is signed: moving it forward breaks the token
  assert.equal(verifyLink('abc123', t, String(Number(d) + 200), secret, later(300)).ok, false);
  assert.equal(verifyLink('abc124', t, d, secret, now).ok, false, 'another uid');
  assert.equal(verifyLink('abc123', t, d, 'y'.repeat(40), now).ok, false, 'another secret');
  for (const bad of ['-1', '1e5', 'abc', '1234567', ' 1'])
    assert.equal(verifyLink('abc123', signLink('abc123', bad, secret), bad, secret, now).ok, false, bad);
  // a link dated far in the future (cannot be made without the secret, but still) never resumes
  const fut = String(dayOf(now) + 30);
  assert.deepEqual(verifyLink('abc123', signLink('abc123', fut, secret), fut, secret, now), { ok: true, fresh: false });
  // v1 links (sent before v2.10): stop only
  assert.deepEqual(verifyLink('abc123', signUid('abc123', secret), '', secret, now), { ok: true, fresh: false });
  assert.equal(verifyLink('abc123', signUid('abc123', secret), d, secret, now).ok, false, 'a v1 token with a d is not a v2 token');
  assert.equal(verifyLink('abc123', t, '', secret, now).ok, false, 'a v2 token without its d');
});

// ---------- v2.9: the started marker and the closing day ----------

const s29 = normaliseSettings({ ...settings, closingSoon: { enabled: true } });   // the v2.9 defaults: [7, 0], started on
const started = (o = {}) => person({ applyStarted: { cohort: 'cohort-2', at: IST('2026-10-20T19:30:00') }, ...o });
const NA = { 'cohort-2__notApplied': 1 };

test('v2.9 defaults: daysBefore [7, 0] (a week before and the closing day), the started switch on unless set false', () => {
  const s = normaliseSettings({});
  assert.deepEqual(s.closingSoon.daysBefore, [0, 7]);
  assert.equal(s.closingSoon.started, true);
  assert.equal(normaliseSettings({ closingSoon: { started: false } }).closingSoon.started, false);
  assert.equal(MAX_PER_COHORT, 3);
});

test('v2.9 a week before: started gets A, not started the plain closing soon', () => {
  const ctx = { now: IST('2026-10-24T11:00:00'), settings: s29, cohort };
  const a = decide(started({ remindersSent: NA }), ctx);
  assert.deepEqual([a.send, a.kind, a.stage, a.daysLeft], [true, 'startedWeek', 'closingSoon-7', 7]);
  const p = decide(person({ remindersSent: NA }), ctx);
  assert.deepEqual([p.kind, p.stage], ['closingSoon', 'closingSoon-7']);
});

test('v2.9 no day-before email any more', () => {
  const sent = { ...NA, 'cohort-2__closingSoon-7': 1 };
  for (const p of [person({ remindersSent: sent }), started({ remindersSent: sent })]) {
    assert.equal(decide(p, { now: IST('2026-10-30T11:00:00'), settings: s29, cohort }).reason, 'nothing-due');
  }
});

test('v2.9 the closing day: started gets the last day email, not started gets C, only with 2 hours or more left', () => {
  const sent = { ...NA, 'cohort-2__closingSoon-7': 1 };
  const ctx = { now: IST('2026-10-31T10:00:00'), settings: s29, cohort };
  const a = decide(started({ remindersSent: sent }), ctx);
  assert.deepEqual([a.send, a.kind, a.stage, a.daysLeft], [true, 'startedLastDay', 'closingSoon-0', 0]);
  const c = decide(person({ remindersSent: sent }), ctx);
  assert.deepEqual([c.send, c.kind, c.stage], [true, 'lastDay', 'closingSoon-0']);
  const late = { ...ctx, now: IST('2026-10-31T22:00:00') };
  assert.equal(decide(started({ remindersSent: sent }), late).reason, 'under-2-hours');
  assert.equal(decide(person({ remindersSent: sent }), late).reason, 'under-2-hours');
  assert.equal(decide(person({ remindersSent: { ...sent, 'cohort-2__closingSoon-0': 1 } }), ctx).reason, 'max-per-cohort');
});

test('v2.9 the gap: the closing day stage ignores it only after an earlier closing soon stage', () => {
  const ctx = { now: IST('2026-10-31T10:00:00'), settings: normaliseSettings({ ...settings, closingSoon: { enabled: true }, minGapDays: 10 }), cohort };
  const recent = IST('2026-10-24T11:00:00');
  assert.equal(decide(person({ remindersSent: { 'cohort-2__closingSoon-7': 1 }, lastReminderAt: recent }), ctx).kind, 'lastDay');
  assert.equal(decide(person({ remindersSent: NA, lastReminderAt: recent }), ctx).reason, 'min-gap');
  assert.equal(decide(person({ remindersSent: { 'cohort-2__closingSoon-7': 1 }, lastReminderAt: recent }),
    { ...ctx, now: IST('2026-10-29T11:00:00') }).reason, 'min-gap', 'other days keep the gap');
});

test('v2.9 started: another cohort, or the switch off, counts as not started; applied, opted out and staff get nothing', () => {
  const ctx = { now: IST('2026-10-24T11:00:00'), settings: s29, cohort };
  assert.equal(decide(started({ applyStarted: { cohort: 'cohort-1', at: IST('2026-03-01T10:00:00') } }), ctx).kind, 'closingSoon');
  const off = normaliseSettings({ ...settings, closingSoon: { enabled: true, started: false } });
  assert.equal(decide(started(), { ...ctx, settings: off }).kind, 'closingSoon');
  assert.equal(decide(started(), { ...ctx, settings: off, now: IST('2026-10-31T10:00:00') }).kind, 'lastDay');
  assert.equal(decide(started({ hasApplied: true }), ctx).reason, 'applied');
  assert.equal(decide(started({ emailOptOut: true }), ctx).reason, 'opted-out');
  assert.equal(decide(started({ isStaff: true }), ctx).reason, 'staff');
  assert.equal(decide(started({ lastReminderAt: IST('2026-10-22T11:00:00') }), ctx).reason, 'min-gap');
});

test('v2.9 at most three reminders per person per cohort, whatever daysBefore holds', () => {
  const many = normaliseSettings({ ...settings, closingSoon: { enabled: true, daysBefore: [14, 7, 3, 1] } });
  const sent = { ...NA, 'cohort-2__closingSoon-14': 1, 'cohort-2__closingSoon-7': 1, 'cohort-1__closingSoon-1': 1 };
  assert.equal(decide(person({ remindersSent: sent }), { now: IST('2026-10-29T11:00:00'), settings: many, cohort }).reason, 'max-per-cohort');
  const two = { ...NA, 'cohort-2__closingSoon-7': 1, 'cohort-1__x': 1, 'cohort-1__y': 1 };
  assert.equal(decide(person({ remindersSent: two }), { now: IST('2026-10-30T11:00:00'), settings: many, cohort }).stage, 'closingSoon-1');
});

test('v2.9 email copy: subjects, when lines, notes, buttons, the real cohort name, /apply, no minutes, no dashes', () => {
  const c = { ...cohort, name: 'Cohort 2', closesAt: IST('2026-11-07T23:59:00') };
  const base = { cohort: c, tz: 'Asia/Kolkata', first: 'Priya', applyUrl: 'https://aisafetyindia.org/apply', unsubscribeUrl: 'https://x.test/u' };
  const a = reminderData({ ...base, decision: { kind: 'startedWeek', daysLeft: 7 } });
  assert.equal(a.subject, '[Action needed] 1 week left to finish your Cohort 2 application');
  assert.equal(a.title, '1 week left to finish your application.');
  assert.equal(a.when, 'Applications close Saturday 7 November, 11:59 pm IST');
  assert.equal(a.note, 'Hi Priya, your application to Cohort 2 (Fundamentals of Safe AI) is started but not yet submitted. Your answers are saved on the device you started on, so open this link there to carry on where you left off. Short, plain answers are fine; please write them yourself.');
  assert.equal(a.action_label, 'Finish your application');
  const l = reminderData({ ...base, decision: { kind: 'startedLastDay', daysLeft: 0 } });
  assert.equal(l.subject, '[Action needed] Last day to finish your Cohort 2 application');
  assert.equal(l.title, 'Today is the last day to finish your application.');
  assert.equal(l.when, 'Applications close tonight, Saturday 7 November, 11:59 pm IST');
  assert.match(l.note, /saved on the device you started on/);
  assert.equal(l.action_label, 'Finish your application');
  const cc = reminderData({ ...base, decision: { kind: 'lastDay', daysLeft: 0 } });
  assert.equal(cc.subject, 'Last day to apply to Cohort 2');
  assert.equal(cc.title, 'Applications close today.');
  assert.equal(cc.when, 'Applications close tonight, Saturday 7 November, 11:59 pm IST');
  assert.equal(cc.note, 'Hi Priya, you made an account with AI Safety India but have not applied to Cohort 2 yet. Today is the last day.');
  assert.equal(cc.action_label, 'Apply to Cohort 2');
  const named = reminderData({ ...base, cohort: { ...c, name: 'Cohort 3' }, decision: { kind: 'lastDay', daysLeft: 0 } });
  assert.equal(named.subject, 'Last day to apply to Cohort 3');
  assert.equal(named.action_label, 'Apply to Cohort 3');
  assert.equal(reminderData({ ...base, first: '', decision: { kind: 'startedWeek', daysLeft: 14 } }).subject, '[Action needed] 2 weeks left to finish your Cohort 2 application');
  const plain = reminderData({ ...base, decision: { kind: 'closingSoon', daysLeft: 7 } });
  assert.equal(plain.subject, plain.title, 'the older kinds keep the title as the subject');
  assert.equal(plain.title, 'Applications close in a week.');
  for (const d of [a, l, cc, named, plain]) {
    assert.equal(d.action_url, 'https://aisafetyindia.org/apply');
    for (const v of Object.values(d)) {
      assert.doesNotMatch(String(v), /[\u2014\u2013]/, 'no em or en dashes');
      assert.doesNotMatch(String(v), /minutes/, 'no time estimates (owner)');
    }
  }
});
