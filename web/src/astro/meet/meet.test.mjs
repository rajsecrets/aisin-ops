// Meet and Calendar pure logic: time zones, poll ranking, booking slots (web/src/astro/meet/time.js, poll.js).
// node --test web/src/astro/meet/meet.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as T from './time.js';
import * as P from './poll.js';

const IN = 'Asia/Kolkata';
const LON = 'Europe/London';
const NY = 'America/New_York';
const at = (zone, date, min) => T.localToUtc(zone, date, min);

test('time zones: India has no clock change; London and New York do', () => {
  assert.equal(T.offsetMin(IN, Date.UTC(2026, 0, 10)), 330);
  assert.equal(T.offsetMin(IN, Date.UTC(2026, 6, 10)), 330);
  assert.equal(T.offsetMin(LON, Date.UTC(2026, 0, 10)), 0);
  assert.equal(T.offsetMin(LON, Date.UTC(2026, 6, 10)), 60);
  assert.equal(T.offsetMin(NY, Date.UTC(2026, 0, 10)), -300);
  assert.equal(T.gmtLabel(330), 'GMT+5:30');
  assert.equal(T.gmtLabel(-300), 'GMT-5');
  assert.equal(T.zoneLine(IN, Date.UTC(2026, 10, 24)), 'India time (GMT+5:30)');
});

test('time zones: wall clock to instant and back, across a day line', () => {
  const t = at(IN, '2026-11-26', 10 * 60); // 10 am India = 4:30 am UTC
  assert.equal(new Date(t).toISOString(), '2026-11-26T04:30:00.000Z');
  assert.deepEqual(T.localParts(IN, t), { date: '2026-11-26', min: 600 });
  assert.deepEqual(T.localParts(LON, t), { date: '2026-11-26', min: 270 });
  assert.deepEqual(T.localParts(NY, t), { date: '2026-11-25', min: 23 * 60 + 30 });
  assert.equal(T.dayWords(IN, t), 'Thu 26 Nov');
  assert.equal(T.timeWords(IN, t), '10:00 am');
});

test('time zones: a time inside the spring gap does not exist; the autumn hour picks the first', () => {
  assert.equal(at(LON, '2027-03-28', 60 + 30), null); // 1:30 am London on the change day
  const first = at(LON, '2026-10-25', 60 + 30);
  assert.equal(new Date(first).toISOString(), '2026-10-25T00:30:00.000Z');
});

test('time zones: day or night for the person', () => {
  assert.equal(T.isDayFor(IN, at(IN, '2026-11-26', 600), 60), true);
  assert.equal(T.isDayFor(LON, at(IN, '2026-11-26', 600), 60), false); // 4:30 am in London
  assert.equal(T.isDayFor(IN, at(IN, '2026-11-26', 21 * 60 + 30), 60), false); // ends after 10 pm
  assert.equal(T.cleanZone('Not a zone'), IN);
  assert.equal(T.cleanZone('Europe/London'), LON);
  assert.equal(T.cleanZone('<script>'), IN);
});

test('words: 12 hour times, "to" ranges, no dashes', () => {
  assert.equal(T.clock(0), '12:00 am');
  assert.equal(T.clock(12 * 60), '12:00 pm');
  assert.equal(T.hourLabel(15 * 60), '3 pm', 'only a grid hour label drops the :00');
  assert.equal(T.clock(15 * 60 + 30), '3:30 pm');
  assert.equal(T.spanWords(15 * 60, 16 * 60), '3:00 to 4:00 pm');
  assert.equal(T.spanWords(11 * 60, 12 * 60 + 30), '11:00 am to 12:30 pm');
  assert.equal(T.spanWords(23 * 60, 1440), '11:00 pm to 12:00 am');
  assert.equal(T.rangeText(['2026-11-26', '2026-11-27', '2026-11-28']), 'Thu 26 to Sat 28 Nov');
  assert.equal(T.rangeText(['2026-11-30', '2026-12-02']), 'Mon 30 Nov to Wed 2 Dec');
  assert.deepEqual(T.coverOf(['2026-11-26', '2026-11-28']), { month: 'NOV', days: '26 to 28' });
  assert.equal(T.pickedText([]), 'Tap the dates that could work.');
  assert.equal(T.pickedText(['2026-11-26']), '1 day: Thu 26');
  for (const s of [T.spanWords(600, 690), T.rangeText(['2026-11-26', '2026-11-27']), T.lenWords(30)]) assert.doesNotMatch(s, /[–—-]/);
});

test('day keys: Monday of a week, month grid, toggles', () => {
  assert.equal(T.mondayOf('2026-11-26'), '2026-11-23');
  assert.equal(T.mondayOf('2026-11-29'), '2026-11-23');
  assert.equal(T.addDays('2026-11-30', 2), '2026-12-02');
  assert.equal(T.daysBetween('2026-11-23', '2026-12-01'), 8);
  const cells = T.monthCells('2026-11');
  assert.equal(cells.length, 42);
  assert.equal(cells[0], '2026-10-26');
  assert.deepEqual(T.toggleDate(['2026-11-27'], '2026-11-26'), ['2026-11-26', '2026-11-27']);
  assert.deepEqual(T.toggleDate(['2026-11-26', '2026-11-27'], '2026-11-26'), ['2026-11-27']);
  assert.equal(T.isKey('2026-02-30'), false);
});

test('the guest grid: columns split at the guest midnight and rectangles select', () => {
  const p = { dates: ['2026-11-26'], startMin: 9 * 60, endMin: 13 * 60, stepMin: 30, lengthMin: 60, zone: IN };
  const L = T.layout(P.pollSlots(p), 30, NY);
  assert.deepEqual(L.cols, ['2026-11-25', '2026-11-26']);
  assert.deepEqual(L.bands[0], [[22 * 60 + 30, 1440]]);
  assert.deepEqual(L.bands[1], [[0, 2 * 60 + 30]]);
  const sel = T.slotsInRect(L.segs, 0, 0, 23 * 60, 1440);
  assert.equal(sel.size, 2);
  assert.deepEqual(T.runsIn(L.segs, 0, sel), [[23 * 60, 1440]]);
});

test('poll ranking: most people free first, then day for everyone, then earlier', () => {
  const p = { dates: ['2026-11-26'], startMin: 9 * 60, endMin: 18 * 60, stepMin: 30, lengthMin: 60, zone: IN };
  const s = (zone, ranges) => {
    const out = new Set();
    for (const [a, b] of ranges) for (let m = a; m < b; m += 30) out.add(at(zone, '2026-11-26', m));
    return out;
  };
  const people = [
    { id: 'owner', name: 'Isha', zone: IN, slots: s(IN, [[9 * 60, 18 * 60]]) },
    { id: 'zoya', name: 'Zoya', zone: IN, slots: s(IN, [[10 * 60, 12 * 60], [15 * 60, 17 * 60]]) },
    // Dev in London: free 4:30 to 6:30 am his time (night) and 9:30 to 11:30 am (day)
    { id: 'dev', name: 'Dev', zone: LON, slots: s(IN, [[10 * 60, 12 * 60], [15 * 60, 17 * 60]]) },
  ];
  const rows = P.rankTimes(P.pollSlots(p), 30, 60, people, 5);
  assert.equal(rows[0].free.length, 3);
  assert.equal(rows[0].dayForAll, true, 'a day time for Dev wins over an earlier night time');
  assert.equal(T.timeWords(IN, rows[0].start), '3:00 pm');
  assert.equal(rows[1].dayForAll, true);
  const night = rows.find((r) => !r.dayForAll);
  assert.deepEqual(night.night, ['dev']);
  const w = P.bestLines(people, rows[0], 'owner');
  assert.equal(w.times, '3:00 pm for you and Zoya, 9:30 am for Dev');
  assert.equal(w.notFree, '');
  assert.equal(P.heatLevel(3, 3), 4);
  assert.equal(P.heatLevel(1, 3), 1);
  assert.equal(P.heatLevel(0, 3), 0);
  assert.equal(P.heatLevel(5, 9), 2);
});

test('poll: a one hour meeting needs two touching slots inside the poll', () => {
  const p = { dates: ['2026-11-26'], startMin: 600, endMin: 660, stepMin: 30, lengthMin: 60, zone: IN };
  const slots = P.pollSlots(p);
  const rows = P.rankTimes(slots, 30, 60, [{ id: 'a', zone: IN, slots: new Set(slots) }]);
  assert.equal(rows.length, 1, 'the 10:30 start would run past the end');
  assert.equal(P.inPoll(p, slots[0]), true);
  assert.equal(P.inPoll(p, slots[1]), false);
});

test('poll: Automatic, Manual changes, paint', () => {
  const p = { dates: ['2026-11-26'], startMin: 600, endMin: 780, stepMin: 30, lengthMin: 30, zone: IN, owner: { name: 'Isha' }, me: { mode: 'auto' }, answers: [], status: 'open' };
  const slots = P.pollSlots(p);
  const busy = [[slots[1], slots[3]]];
  const auto = P.autoOf(p, busy);
  assert.deepEqual(auto, [slots[0], slots[3], slots[4], slots[5]]);
  const painted = P.paintCol(new Set(auto), slots, slots[1], slots[2], true);
  assert.equal(painted.size, 6);
  assert.equal(P.changeCount(slots, auto, [...painted], 30), 1, 'one run of two touching slots is one change');
  const off = P.paintCol(painted, slots, slots[5], slots[5], false);
  assert.equal(P.changeCount(slots, auto, [...off], 30), 2);
  assert.equal(P.statusOf(p, busy).text, 'No answers yet');
});

test('poll: checks on a new poll and on a guest answer', () => {
  const ok = { title: 'Judges sync', dates: ['2026-11-26'], startMin: 600, endMin: 1080, lengthMin: 60 };
  assert.equal(P.pollProblem(ok, '2026-11-25'), '');
  assert.equal(P.pollProblem({ ...ok, title: ' ' }), 'Give the poll a name');
  assert.equal(P.pollProblem({ ...ok, dates: [] }), 'Pick at least one date');
  assert.equal(P.pollProblem({ ...ok, dates: ['2026-11-20'] }, '2026-11-25'), 'Pick dates from today on');
  assert.equal(P.pollProblem({ ...ok, endMin: 630 }), 'The hours must be at least one meeting long');
  assert.equal(P.pollProblem({ ...ok, lengthMin: 45 }), 'Pick 30 minutes or 1 hour');
  const p = { dates: ['2026-11-26'], startMin: 600, endMin: 720, stepMin: 30, lengthMin: 30, zone: IN, status: 'open', answers: [] };
  const slots = P.pollSlots(p);
  const a = P.cleanAnswer(p, { name: ' <b>Dev</b> ', zone: 'Mars/Base', slots: [slots[0], 12345] });
  assert.equal(a.name, 'bDev/b');
  assert.equal(a.zone, IN);
  assert.deepEqual([...a.slots], [slots[0]]);
  assert.equal(P.cleanAnswer(p, { name: '' }).error, 'Write your name');
  assert.equal(P.cleanAnswer({ ...p, status: 'closed' }, { name: 'Dev' }).error, 'This poll is closed');
  assert.equal(P.cleanAnswer({ ...p, answers: Array(60).fill({}) }, { name: 'Dev' }).error, 'This poll has all the answers it can take');
  assert.match(P.newCode(Array.from({ length: 14 }, (_, i) => i * 17)), P.CODE_RE);
});

test('booking slots: windows in the advisor zone, busy blocks, buffer and notice', () => {
  const rule = { zone: IN, windows: { 4: [[14 * 60, 16 * 60]] }, lengthMin: 30, stepMin: 30, bufferMin: 0, noticeMin: 120 }; // Thursdays 2 to 4 pm
  const now = at(IN, '2026-11-24', 9 * 60);
  const all = P.bookingSlots(rule, '2026-11-26', [], now);
  assert.deepEqual(all.map((t) => T.timeWords(IN, t)), ['2:00 pm', '2:30 pm', '3:00 pm', '3:30 pm']);
  const busy = [[at(IN, '2026-11-26', 14 * 60 + 30), at(IN, '2026-11-26', 15 * 60)]];
  assert.deepEqual(P.bookingSlots(rule, '2026-11-26', busy, now).map((t) => T.timeWords(IN, t)), ['2:00 pm', '3:00 pm', '3:30 pm']);
  assert.deepEqual(P.bookingSlots({ ...rule, bufferMin: 15 }, '2026-11-26', busy, now).map((t) => T.timeWords(IN, t)), ['3:30 pm']);
  assert.deepEqual(P.bookingSlots(rule, '2026-11-25', [], now), [], 'no window on Wednesday');
  const late = at(IN, '2026-11-26', 13 * 60 + 30);
  assert.deepEqual(P.bookingSlots(rule, '2026-11-26', [], late).map((t) => T.timeWords(IN, t)), ['3:30 pm'], 'two hours notice');
  assert.deepEqual(P.bookingDays(rule, '2026-11-24', [], now, 2), ['2026-11-26', '2026-12-03']);
  // a guest in London sees the same instants in their own time
  assert.equal(T.timeWords(LON, all[0]), '8:30 am');
});

test('booking: one booking per email per week', () => {
  const t = Date.UTC(2026, 10, 26, 9);
  assert.equal(P.bookedThisWeek([{ email: 'A@x.org', start: t }], 'a@x.org', t + 3 * 864e5), true);
  assert.equal(P.bookedThisWeek([{ email: 'a@x.org', start: t }], 'a@x.org', t + 8 * 864e5), false);
  assert.equal(P.EMAIL_RE.test('name@example.com'), true);
  assert.equal(P.EMAIL_RE.test('name@<x>.com'), false);
});

test('S19: the Meet guest page loads no Admin file, and never reads the voice from the guest\'s own browser', () => {
  const src = readFileSync(new URL('./guest.client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from '\.\.\/admin-v[23]\//);
  assert.doesNotMatch(src, /loadVoice/);
  assert.match(src, /from '\.\.\/ui\/voice\.js'/);
});

test('U76: the answer grid is the whole day, midnight to midnight, and each day head says its month', async () => {
  const V = await import('./guest.view.js');
  const { samplePoll } = await import('./guest.sample.js');
  const p = samplePoll('2026-12-01', Date.UTC(2026, 11, 1, 6));
  const g = { zone: 'Asia/Kolkata', view: 'paint', sel: new Set(), name: '', mine: null, drag: null, open: -1, narrow: false };
  const html = V.gridHtml(p, g, []);
  assert.equal(g.lo, 0, 'from midnight');
  assert.match(html, /class="mt-gbd" style="height:1152px"/, '24 hours at 24 px a half hour');
  assert.match(html, />1 am</);
  assert.match(html, />11 pm</);
  assert.match(html, /<div class="mt-dh"><small>Wed<\/small><b>2<\/b><small>Dec<\/small><\/div>/);
});

test('U77: the booking page fills its rows on a phone, 44 px slots, and the day tiles say the month', async () => {
  const css = readFileSync(new URL('./meet.css', import.meta.url), 'utf8');
  const phone = css.slice(css.indexOf('@media (max-width: 720px)'));
  assert.match(phone, /\.mt-slots \{ grid-template-columns: repeat\(auto-fill, minmax\(96px, 1fr\)\); \}/);
  assert.match(phone, /\.mt-slot \{ height: 44px; \}/);
  const V = await import('./guest.view.js');
  const html = V.bookHtml({ title: 'Advising', host: { uid: 'h', name: 'Meera Shah' }, lengthMin: 30, line: '30 minutes' }, { zone: 'Asia/Kolkata', day: '2026-12-02', slot: null }, ['2026-12-02'], [], { name: 'Maithili', sign: '' });
  assert.match(html, /<small>Wed<\/small><b>2<\/b><small>Dec<\/small><\/button>/);
});
