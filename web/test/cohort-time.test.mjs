// shared/time.js (LOGIC 5): instants in UTC, times shown in a person's zone with its short name, the free hours grid
// across clock changes, and every window, deadline and reminder of 5.3. Zones: Asia/Kolkata (no daylight saving),
// Asia/Karachi, Europe/London (clocks back Sun 25 Oct 2026, forward Sun 28 Mar 2027) and America/New_York (back
// Sun 1 Nov 2026, forward Sun 14 Mar 2027).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../shared/time.js';

const IN = 'Asia/Kolkata';
const PK = 'Asia/Karachi';
const UK = 'Europe/London';
const NY = 'America/New_York';
const H = 3600000;
const D = 24 * H;
const iso = (s) => Date.parse(s);

test('instants: numbers, Dates and ISO strings with a zone; never a string without one', () => {
  assert.equal(T.toInstant('2026-12-01T13:30:00Z'), iso('2026-12-01T13:30:00Z'));
  assert.equal(T.toInstant('2026-12-01T19:00:00+05:30'), iso('2026-12-01T13:30:00Z'));
  assert.equal(T.toInstant(new Date(0)), 0);
  assert.throws(() => T.toInstant('2026-12-01T13:30:00'), TypeError);
  assert.throws(() => T.toInstant('soon'), TypeError);
  assert.equal(T.toIso(iso('2026-12-01T13:30:00+00:00')), '2026-12-01T13:30:00.000Z');
  assert.ok(T.isZone(IN) && !T.isZone('Mars/Olympus') && !T.isZone(''));
  assert.throws(() => T.formatTime(0, 'Mars/Olympus'), RangeError);
});

test('one session, four zones, winter: "7:00 pm IST", "6:30 pm PKT", "1:30 pm GMT", "8:30 am EST"', () => {
  const s = iso('2026-12-01T13:30:00Z');
  assert.equal(T.formatTime(s, IN), '7:00 pm IST');
  assert.equal(T.formatTime(s, PK), '6:30 pm PKT');
  assert.equal(T.formatTime(s, UK), '1:30 pm GMT');
  assert.equal(T.formatTime(s, NY), '8:30 am EST');
  assert.equal(T.formatDateTime(s, IN), 'Tue 1 Dec, 7:00 pm IST');
  assert.equal(T.formatForPerson(s, UK, IN), "1:30 pm GMT (7:00 pm IST, your group's time)");
  assert.equal(T.formatForPerson(s, IN, IN), '7:00 pm IST');
});

test('summer: an IST group is 2:30 pm BST and 9:30 am EDT; midnight and noon read as 12', () => {
  const s = iso('2027-06-01T13:30:00Z');
  assert.equal(T.formatTime(s, IN), '7:00 pm IST');
  assert.equal(T.formatTime(s, UK), '2:30 pm BST');
  assert.equal(T.formatTime(s, NY), '9:30 am EDT');
  assert.equal(T.formatTime(iso('2026-12-01T18:30:00Z'), IN), '12:00 am IST');
  assert.equal(T.formatTime(iso('2026-12-01T12:00:00Z'), UK), '12:00 pm GMT');
  assert.equal(T.zoneAbbr(s, 'UTC'), 'UTC');
  assert.match(T.zoneAbbr(s, 'Asia/Tokyo'), /^(JST|GMT\+9)$/);
});

test('London across the late October change: BST until 01:00 UTC on 25 Oct 2026, then GMT', () => {
  assert.equal(T.zoneAbbr(iso('2026-10-25T00:59:00Z'), UK), 'BST');
  assert.equal(T.zoneAbbr(iso('2026-10-25T01:00:00Z'), UK), 'GMT');
  assert.equal(T.offsetMinutes(iso('2026-10-24T12:00:00Z'), UK), 60);
  assert.equal(T.offsetMinutes(iso('2026-10-26T12:00:00Z'), UK), 0);
  // 01:30 happens twice: the first one (BST) is used
  assert.equal(T.toIso(T.zonedToInstant({ year: 2026, month: 10, day: 25, hour: 1, minute: 30 }, UK)), '2026-10-25T00:30:00.000Z');
});

test('London across the late March change: 01:30 does not exist on 28 Mar 2027 and moves to 02:00 BST', () => {
  const t = T.zonedToInstant({ year: 2027, month: 3, day: 28, hour: 1, minute: 30 }, UK);
  assert.equal(T.toIso(t), '2027-03-28T01:00:00.000Z');
  assert.equal(T.formatTime(t, UK), '2:00 am BST');
  assert.equal(T.toIso(T.zonedToInstant({ year: 2027, month: 3, day: 28, hour: 0, minute: 30 }, UK)), '2027-03-28T00:30:00.000Z');
  assert.equal(T.toIso(T.zonedToInstant({ year: 2027, month: 3, day: 28, hour: 2, minute: 0 }, UK)), '2027-03-28T01:00:00.000Z');
});

test('New York: 02:30 on 14 Mar 2027 moves to 03:00 EDT; 01:30 on 1 Nov 2026 is the EDT one', () => {
  assert.equal(T.toIso(T.zonedToInstant({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, NY)), '2027-03-14T07:00:00.000Z');
  assert.equal(T.toIso(T.zonedToInstant({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, NY)), '2026-11-01T05:30:00.000Z');
});

test('days gaps keep the wall clock in the zone; hours gaps are exact', () => {
  // 7 days from Sat 24 Oct 2026 19:00 BST is Sat 31 Oct 19:00 GMT: 7 days and 1 hour of elapsed time
  const a = iso('2026-10-24T18:00:00Z');
  const b = T.addDaysInZone(a, 7, UK);
  assert.equal(T.formatTime(b, UK), '7:00 pm GMT');
  assert.equal(b - a, 7 * D + H);
  // in India a day is always 24 hours
  assert.equal(T.addDaysInZone(a, 7, IN) - a, 7 * D);
  // a 6 hour window across the London change is still 6 hours
  const w = T.feedbackWindow(iso('2026-10-24T22:00:00Z'), 6);
  assert.equal(w.closesAt - w.opensAt, 6 * H);
  assert.equal(T.addDaysToDate('2026-12-31', 1), '2027-01-01');
  assert.equal(T.localDate(iso('2026-12-01T19:00:00Z'), IN), '2026-12-02');
});

test('5.3: window, feedback reminder (G-T3), check-in reminder, no check-in flag and check-in deadline', () => {
  const s = iso('2026-12-01T13:30:00Z');
  const base = { startAt: s, sessionMinutes: 120, windowHours: 6 };
  assert.deepEqual(T.feedbackWindow(s, 6), { opensAt: s, closesAt: s + 6 * H });
  assert.equal(T.sessionEnd(s, 120), s + 2 * H);
  assert.equal(T.feedbackReminderAt({ ...base, reminderHours: 2 }), s + 4 * H);
  assert.equal(T.feedbackReminderAt({ ...base, reminderHours: 3 }), s + 5 * H);
  // a 4 hour window with a 3 hour session: every choice lands at or after the close (clash X9)
  for (const h of [1, 2, 3]) assert.equal(T.feedbackReminderAt({ startAt: s, sessionMinutes: 180, windowHours: 4, reminderHours: h }), null);
  assert.equal(T.feedbackReminderAt({ ...base, reminderHours: 'off' }), null);
  assert.equal(T.checkinReminderAt({ ...base, reminderHours: 2 }), s + 4 * H);
  assert.equal(T.noCheckinFlagAt(base), s + 6 * H);
  assert.equal(T.checkinDeadlineAt({ ...base, deadlineHours: 24 }), s + 30 * H);
  assert.equal(T.sessionReminderAt(s, 60), s - H);
  assert.equal(T.windowFits({ windowHours: 6, sessionMinutes: 120 }), true);
  assert.equal(T.windowFits({ windowHours: 4, sessionMinutes: 180 }), true);
  assert.equal(T.windowFits({ windowHours: 4, sessionMinutes: 181 }), false, 'G-T1');
  assert.equal(T.windowFits({ windowHours: 24, sessionMinutes: 120, shortestGapMinutes: 12 * 60 }), false, 'G-T2');
  assert.throws(() => T.feedbackWindow(s, -1), RangeError);
});

test('offers: one UTC instant, shown in each person\'s zone; waitlist expiry and reminders', () => {
  const deadline = T.confirmDeadlineAt({ decisionDate: '2026-12-04', days: 4, homeZone: IN });
  assert.equal(T.toIso(deadline), '2026-12-08T18:29:00.000Z');
  assert.equal(T.deadlineFor(deadline, IN).text, 'Tue 8 Dec, 11:59 pm IST');
  assert.equal(T.deadlineFor(deadline, PK).text, 'Tue 8 Dec, 11:29 pm PKT');
  assert.equal(T.deadlineFor(deadline, UK).text, 'Tue 8 Dec, 6:29 pm GMT');
  assert.equal(T.deadlineFor(deadline, NY).text, 'Tue 8 Dec, 1:29 pm EST');
  assert.equal(T.deadlineFor(deadline, NY).at, deadline);
  assert.equal(T.offerExpiresAt({ kind: 'decision', confirmDeadlineAt: deadline }), deadline);
  assert.equal(T.offerExpiresAt({ kind: 'rollover', confirmDeadlineAt: deadline }), deadline);
  const sent = iso('2026-12-15T04:00:00Z');
  const exp = T.offerExpiresAt({ kind: 'waitlist', sentAt: sent, replyHours: 48 });
  assert.equal(exp, sent + 48 * H);
  assert.deepEqual(T.waitlistReminders({ sentAt: sent, expiresAt: exp, count: 2 }), [sent + 24 * H, exp - 6 * H]);
  assert.deepEqual(T.waitlistReminders({ sentAt: sent, expiresAt: exp, count: 1 }), [sent + 24 * H]);
  assert.deepEqual(T.waitlistReminders({ sentAt: sent, expiresAt: exp, count: 0 }), []);
  assert.throws(() => T.offerExpiresAt({ kind: 'other' }), RangeError);
});

test('nudges, weekly email, reflection and the night rule are wall clock times in the person\'s zone', () => {
  const deadline = iso('2026-12-08T18:29:00Z');
  assert.equal(T.formatDateTime(T.nudgeAt({ deadline, days: 2, zone: UK }), UK), 'Sun 6 Dec, 9:00 am GMT');
  // last call: 09:00 their zone on their local deadline date, or deadline minus 6 hours if earlier (New York: 7:29 am)
  assert.equal(T.formatTime(T.nudgeAt({ deadline, days: 0, zone: NY }), NY), '7:29 am EST');
  assert.equal(T.formatTime(T.nudgeAt({ deadline, days: 0, zone: IN }), IN), '9:00 am IST');
  // weekly email: 18:00 their zone two days before the session's date in their zone
  const s = iso('2026-12-01T13:30:00Z');
  assert.equal(T.formatDateTime(T.weeklyEmailAt({ startAt: s, zone: IN }), IN), 'Sun 29 Nov, 6:00 pm IST');
  assert.equal(T.formatDateTime(T.weeklyEmailAt({ startAt: s, zone: NY }), NY), 'Sun 29 Nov, 6:00 pm EST');
  // reflection opened Sat 17 Oct 2026 8 pm BST closes Sat 31 Oct 8 pm GMT; reopen email Sun 1 Nov 9 am GMT
  const r = T.reflectionTimes({ openedAt: iso('2026-10-17T19:00:00Z'), zone: UK, openDays: 14, reopenDays: 7 });
  assert.equal(T.formatDateTime(r.closesAt, UK), 'Sat 31 Oct, 8:00 pm GMT');
  assert.equal(T.formatDateTime(r.reopenEmailAt, UK), 'Sun 1 Nov, 9:00 am GMT');
  assert.equal(T.formatDateTime(r.reopenedUntil, UK), 'Sun 8 Nov, 9:00 am GMT');
  // night rule: 23:00 IST waits to 09:00 IST the next day; 03:00 waits to 09:00 the same day; urgent never waits
  const late = iso('2026-12-01T17:30:00Z');
  assert.equal(T.formatDateTime(T.nightRule({ sendAt: late, zone: IN }), IN), 'Wed 2 Dec, 9:00 am IST');
  assert.equal(T.formatDateTime(T.nightRule({ sendAt: iso('2026-12-01T21:30:00Z'), zone: IN }), IN), 'Wed 2 Dec, 9:00 am IST');
  assert.equal(T.nightRule({ sendAt: late, zone: IN, urgent: true }), late);
  assert.equal(T.nightRule({ sendAt: late, zone: UK }), late, '5:30 pm in London is not night');
});

test('cohort weeks are Monday 00:00 to Monday 00:00 home', () => {
  const first = T.atLocalTime('2026-12-14', '00:00', IN);
  const w2 = T.cohortWeek(first, 2, IN);
  assert.equal(T.formatDateTime(w2.start, IN), 'Mon 21 Dec, 12:00 am IST');
  assert.equal(w2.end - w2.start, 7 * D);
  // a London home zone across the March change: that week is one hour short
  const uk = T.cohortWeek(T.atLocalTime('2027-03-22', '00:00', UK), 1, UK);
  assert.equal(uk.end - uk.start, 7 * D - H);
});

test('slot ids are local weekday and clock, and survive daylight saving', () => {
  assert.equal(T.slotId('mon', '19:00'), 'mon-19:00');
  assert.throws(() => T.slotId('mon', '19:15'), RangeError);
  assert.throws(() => T.slotId('xyz', '19:00'), RangeError);
  assert.throws(() => T.parseSlotId('mon-25:00'), TypeError);
  assert.equal(T.parseSlotId('sun-23:30').index, 335);
  assert.equal(T.allSlots().length, 336);
  assert.equal(new Set(T.allSlots()).size, 336);
  // the same slot is the same wall clock in BST and GMT, and the same slot id comes back
  const summer = T.freeBlocks(['sat-19:00'], UK, '2026-10-19')[0];
  const winter = T.freeBlocks(['sat-19:00'], UK, '2026-10-26')[0];
  assert.equal(T.formatTime(summer.start, UK), '7:00 pm BST');
  assert.equal(T.formatTime(winter.start, UK), '7:00 pm GMT');
  assert.equal(winter.start - summer.start, 7 * D + H);
  assert.equal(T.slotAt(summer.start, UK), 'sat-19:00');
  assert.equal(T.slotAt(winter.start, UK), 'sat-19:00');
  assert.equal(T.slotAt(iso('2026-12-01T13:45:00Z'), IN), 'tue-19:00');
  assert.equal(T.slotAt(iso('2026-12-01T13:45:00Z'), PK), 'tue-18:30');
  assert.throws(() => T.freeBlocks([], UK, '2026-10-20'), /Monday/);
});

test('free blocks: joined on the wall clock, then made UTC, so a block across a change keeps its real length', () => {
  const night = ['sat-23:00', 'sat-23:30', 'sun-00:00', 'sun-00:30', 'sun-01:00', 'sun-01:30', 'sun-02:00', 'sun-02:30'];
  // clocks back: 23:00 BST to 03:00 GMT is 5 hours
  const back = T.freeBlocks(night, UK, '2026-10-19');
  assert.equal(back.length, 1);
  assert.equal(back[0].end - back[0].start, 5 * H);
  // clocks forward: 23:00 GMT to 03:00 BST is 3 hours
  const fwd = T.freeBlocks(night, UK, '2027-03-22');
  assert.equal(fwd.length, 1);
  assert.equal(fwd[0].end - fwd[0].start, 3 * H);
  // India: always 4 hours
  assert.equal(T.freeBlocks(night, IN, '2027-03-22')[0].end - T.freeBlocks(night, IN, '2027-03-22')[0].start, 4 * H);
  // a gap breaks the block; Sunday night runs into next Monday when two weeks are asked for
  assert.equal(T.freeBlocks(['mon-18:00', 'mon-19:00'], IN, '2026-12-14').length, 2);
  const wrap = T.freeBlocks(['sun-23:30', 'mon-00:00'], IN, '2026-12-14', 2);
  assert.deepEqual(wrap.map((b) => (b.end - b.start) / H), [0.5, 1, 0.5]);
  // duplicates and order do not matter
  assert.deepEqual(T.freeBlocks(['mon-19:30', 'mon-19:00', 'mon-19:00'], IN, '2026-12-14'), T.freeBlocks(['mon-19:00', 'mon-19:30'], IN, '2026-12-14'));
});

test('session length: usable and too short blocks, starts on the half hour, fit checks', () => {
  const slots = ['tue-18:00', 'tue-18:30', 'tue-19:00', 'tue-19:30', 'tue-20:00', 'thu-19:00', 'thu-19:30'];
  const blocks = T.freeBlocks(slots, IN, '2026-11-30');
  const { usable, tooShort } = T.splitBlocks(blocks, 120);
  assert.equal(usable.length, 1);
  assert.equal(tooShort.length, 1);
  const starts = T.sessionStarts(usable, 120).map((t) => T.formatTime(t, IN));
  assert.deepEqual(starts, ['6:00 pm IST', '6:30 pm IST']);
  assert.ok(T.fitsBlocks(blocks, T.atLocalTime('2026-12-01', '18:30', IN), 120));
  assert.equal(T.fitsBlocks(blocks, T.atLocalTime('2026-12-01', '19:00', IN), 120), false);
  // Karachi person marks 18:30 to 20:30 PKT: the same block as 19:00 to 21:00 IST
  const pk = T.freeBlocks(['tue-18:30', 'tue-19:00', 'tue-19:30', 'tue-20:00'], PK, '2026-11-30');
  assert.ok(T.fitsBlocks(pk, T.atLocalTime('2026-12-01', '19:00', IN), 120));
  // the night before London's spring change: 4 slots of wall clock are only 3 hours, too short for a 4 hour session
  const night = T.freeBlocks(['sun-00:00', 'sun-00:30', 'sun-01:00', 'sun-01:30', 'sun-02:00', 'sun-02:30', 'sun-03:00', 'sun-03:30'], UK, '2027-03-22');
  assert.equal(T.splitBlocks(night, 240).usable.length, 0);
  assert.equal(T.splitBlocks(night, 180).usable.length, 1);
});
