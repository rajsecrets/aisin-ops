// Admin Sessions (task T30) and the emulator seed script: the chips and lines, the two server handlers on the
// in-memory store, the HTML, the review backend's actions, and the script's refusal to touch anything but the emulator.
//   node --test src/astro/admin-v2/sessions.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getSetting } from '../../../../shared/settings.js';
import * as time from '../../../../shared/time.js';
import { fakeDb, fakeTimeline } from './people.fakedb.js';
import { mockBackend } from './people.mock.js';
import { buildCohortSeed } from './people.seed.js';
import { chipFor, groupLetter, lineFor, shortName, weekAt } from './sessions.logic.js';
import { makeSessionsApi } from './sessions.server.js';
import { lineWords, renderCheckInForm, renderMoveForm, renderSession, renderSessionsBody, renderSessionsHead, weekWords } from './sessions.view.js';

const NOW = Date.parse('2026-12-01T16:10:00Z'); // fixture: Tue 1 Dec 2026, 9:40 pm IST (DATA.md)
const ZONE = 'Asia/Kolkata';
const HOUR = 3600 * 1000;
const DASHES = /[\u2014\u2013]/;
const here = dirname(fileURLToPath(import.meta.url));

function world({ powers = null, now = NOW, participants = 42 } = {}) {
  const seed = buildCohortSeed({ cohortId: 'c2', cohortName: 'Cohort 2', homeZone: ZONE, now, participants, facilitators: 7 });
  const db = fakeDb(seed.docs);
  const actorFor = async () => (powers ? { uid: 'op', admin: false, powers } : { uid: 'boss', admin: true, powers: [] });
  const api = makeSessionsApi({ db, time, actorFor, getSetting, sessionTimeline: fakeTimeline(db).sessionTimeline, org: { homeZone: ZONE }, now: () => now });
  return { seed, db, api, auth: { uid: 'u' } };
}

test('chipFor: the stored state, read again against the clock', () => {
  const s = (status, startsAt, extra = {}) => ({ status, startsAt, ...extra });
  const end = (st) => st + 2 * HOUR;
  assert.equal(chipFor({ session: s('Held', NOW - 5 * HOUR), now: NOW, endsAt: end(NOW - 5 * HOUR) }), 'held');
  assert.equal(chipFor({ session: s('Scheduled', NOW + HOUR), now: NOW, endsAt: end(NOW + HOUR) }), 'calendar');
  assert.equal(chipFor({ session: s('Scheduled', NOW + HOUR, { movedFrom: NOW - 99 }), now: NOW, endsAt: end(NOW + HOUR) }), 'moved');
  assert.equal(chipFor({ session: s('Scheduled', NOW - HOUR), now: NOW, endsAt: end(NOW - HOUR) }), 'live'); // the timer is late
  assert.equal(chipFor({ session: s('Ended', NOW - 3 * HOUR), now: NOW, endsAt: end(NOW - 3 * HOUR) }), 'waiting');
  assert.equal(chipFor({ session: s('Ended', NOW - 5 * HOUR), now: NOW, endsAt: end(NOW - 5 * HOUR), reminderAt: NOW - HOUR }), 'reminded');
  assert.equal(chipFor({ session: s('Unconfirmed', NOW - 9 * HOUR), now: NOW, endsAt: 0 }), 'waiting');
  assert.equal(chipFor({ session: s('NotHeld', NOW - 9 * HOUR), now: NOW, endsAt: 0 }), 'notHeld');
  assert.equal(chipFor({ session: s('NotHeld', NOW - 9 * HOUR, { checkIn: { result: 'Moved' } }), now: NOW, endsAt: 0 }), 'moved');
  assert.equal(chipFor({ session: s('Cancelled', NOW), now: NOW, endsAt: 0 }), 'skipped');
  assert.equal(chipFor({ session: s('PresumedHeld', NOW - 40 * HOUR), now: NOW, endsAt: 0 }), 'presumed');
});

test('lineFor, weekAt and the small helpers', () => {
  assert.deepEqual(lineFor({ chip: 'live', startsAt: NOW - HOUR, closesAt: NOW + HOUR, sent: 3, expected: 6 }, NOW), { kind: 'open', closesAt: NOW + HOUR, sent: 3, expected: 6 });
  assert.equal(lineFor({ chip: 'held', startsAt: NOW - 9 * HOUR, closesAt: NOW - 3 * HOUR, sent: 6, expected: 8 }, NOW).kind, 'done');
  assert.equal(lineFor({ chip: 'moved', startsAt: NOW + HOUR, movedFrom: NOW - HOUR }, NOW).kind, 'moved');
  assert.deepEqual(lineFor({ chip: 'calendar', startsAt: NOW + HOUR, expected: 8, meet: true }, NOW), { kind: 'upcoming', expected: 8, meet: true });
  const first = time.atLocalTime('2026-11-16', '00:00', ZONE);
  assert.equal(weekAt(first, NOW, 8, time.cohortWeek, ZONE).n, 3);
  assert.equal(weekAt(first, first - 1, 8, time.cohortWeek, ZONE).n, 1);
  assert.equal(weekAt(first, first + 400 * 24 * HOUR, 8, time.cohortWeek, ZONE).n, 8);
  assert.equal(weekAt(null, NOW, 8, time.cohortWeek, ZONE), null);
  assert.equal(groupLetter('Group D'), 'D');
  assert.equal(shortName('Priya Sharma'), 'Priya S.');
  assert.equal(weekWords(time.atLocalTime('2026-11-30', '00:00', ZONE), time.atLocalTime('2026-12-07', '00:00', ZONE), ZONE), '30 November to 6 December');
});

test('sessionsWeek: week 3 across every group, Tuesday night as on slide 42', async () => {
  const { api, auth } = world();
  const r = await api.sessionsWeek(auth, { cohortId: 'c2' });
  assert.equal(r.week.n, 3);
  assert.equal(r.week.current, true);
  assert.deepEqual(r.items.map((i) => i.groupName), ['Group A', 'Group D', 'Group B', 'Group C', 'Group F', 'Group E']); // E moved to Sunday
  const [a, d, b] = r.items;
  assert.equal(a.line.kind, 'open'); // 7 pm group, window open until 1 am
  assert.ok(['held', 'waiting', 'reminded'].includes(a.chip));
  assert.equal(d.chip, 'live'); // 8 to 10 pm, now 9:40 pm
  assert.equal(b.chip, 'calendar');
  assert.equal(b.line.kind, 'upcoming');
  assert.deepEqual(r.items.find((i) => i.groupName === 'Group C').facilitators, ['Priya S.', 'Nisha V.']);
  assert.ok(r.items.every((i) => i.number === 3));
  const gov = await api.sessionsWeek(auth, { cohortId: 'c2', trackId: 'governance' });
  assert.deepEqual(gov.items.map((i) => i.groupName), ['Group D', 'Group F', 'Group E']);
  const e = r.items.find((i) => i.groupName === 'Group E');
  assert.equal(e.chip, 'moved');
  assert.equal(e.line.kind, 'moved');
  assert.equal(e.version, 2);
  // an hour later the 8 pm group has ended with no check-in: the one row the team acts on
  const later = world({ now: NOW + HOUR });
  const r2 = await later.api.sessionsWeek(later.auth, { cohortId: 'c2' });
  const d2 = r2.items.find((i) => i.groupName === 'Group D');
  assert.equal(d2.chip, 'waiting');
  assert.equal(d2.needsTeam, true);
  assert.equal(d2.line.kind, 'open');
  assert.equal(r2.items.find((i) => i.groupName === 'Group A').chip, 'held');
  assert.match(renderSessionsBody({ ...r2, zone: ZONE, layout: 'list' }), /class="ss-needs"/);
  const w1 = await api.sessionsWeek(auth, { cohortId: 'c2', week: 1 });
  assert.equal(w1.week.current, false);
  assert.ok(w1.items.every((i) => i.number === 1 && i.line.kind === 'done' && i.sent <= i.expected));
  assert.ok(w1.items.some((i) => i.sent > 0));
});

test('sessionsWeek: refusals and an empty cohort', async () => {
  const { api, auth } = world();
  await assert.rejects(api.sessionsWeek(auth, { cohortId: 'c2', week: 0 }), { code: 'invalid-argument' });
  await assert.rejects(api.sessionsWeek(auth, { cohortId: 'c2', trackId: 'cooking' }), { code: 'invalid-argument' });
  await assert.rejects(api.sessionsWeek(null, { cohortId: 'c2' }), { code: 'unauthenticated' });
  const no = world({ powers: ['review', 'docs'] });
  await assert.rejects(no.api.sessionsWeek(no.auth, { cohortId: 'c2' }), { code: 'permission-denied' });
  const empty = world({ participants: 0 });
  const r = await empty.api.sessionsWeek(empty.auth, { cohortId: 'c2' });
  assert.equal(r.items.length, 0);
  assert.match(renderSessionsBody({ ...r, zone: ZONE, layout: 'list' }), /No sessions this week/);
});

test('sessionDetail: the call, who sent and when, final time, history; names need Attendance or Feedback', async () => {
  const { api, auth } = world();
  const week = await api.sessionsWeek(auth, { cohortId: 'c2' });
  const a = week.items[0];
  const d = await api.sessionDetail(auth, { cohortId: 'c2', sessionId: a.id });
  assert.match(d.call.meetLink, /^https:\/\/meet\.google\.com\//);
  assert.equal(d.senders.length, d.counts.expected);
  assert.equal(d.senders.filter((s) => s.sentAt != null).length, d.counts.sent);
  const times = d.senders.filter((s) => s.sentAt != null).map((s) => s.sentAt);
  assert.deepEqual(times, [...times].sort((x, y) => x - y), 'senders first, earliest first');
  assert.equal(d.finalAt === d.session.closesAt || d.finalAt != null, true);
  assert.equal(d.can.remind, true);
  assert.equal(d.can.move, false); // already started
  assert.equal(JSON.stringify(d).includes('"values"'), false);
  const sess = world({ powers: ['sessions'] });
  const d2 = await sess.api.sessionDetail(sess.auth, { cohortId: 'c2', sessionId: a.id });
  assert.equal(d2.senders, null);
  assert.equal(d2.counts.sent, d.counts.sent);
  const later = week.items.find((i) => i.groupName === 'Group B');
  const d3 = await api.sessionDetail(auth, { cohortId: 'c2', sessionId: later.id });
  assert.equal(d3.can.move, true);
  assert.equal(d3.can.checkIn, false);
  assert.equal(d3.counts.sent, 0);
  await assert.rejects(api.sessionDetail(auth, { cohortId: 'c2', sessionId: 'nope' }), { code: 'not-found' });
  await assert.rejects(api.sessionDetail(auth, { cohortId: 'c2', sessionId: '../x' }), { code: 'invalid-argument' });
});

test('views: the week, the list, the calendar and the sheet; escaped, zoned, no dashes', async () => {
  const { api, auth, db } = world();
  const week = await api.sessionsWeek(auth, { cohortId: 'c2' });
  await db.doc(`groups/${week.items[0].groupId}`).update({ name: 'Group <b>A</b>' });
  const r = await api.sessionsWeek(auth, { cohortId: 'c2' });
  const vm = { ...r, zone: ZONE, layout: 'list', trackId: null };
  const html = renderSessionsHead(vm) + renderSessionsBody(vm);
  assert.match(html, /Week 3 · 30 November to 6 December/);
  assert.match(html, /Session 3 · Tue 1 Dec, 7:00 to 9:00 pm IST/);
  assert.match(html, /Feedback open until 1:00 am IST · \d of 8 sent/);
  assert.ok(html.includes('Group &lt;b&gt;A&lt;/b&gt;'));
  assert.ok(!DASHES.test(html));
  const cal = renderSessionsBody({ ...vm, layout: 'calendar' });
  assert.equal((cal.match(/class="ss-day"/g) || []).length, 7);
  assert.match(cal, /Saturday/);
  assert.match(lineWords(r.items[2], 'Europe/London'), /members · Meet link added/);
  const d = await api.sessionDetail(auth, { cohortId: 'c2', sessionId: r.items[0].id });
  const sheet = renderSession(d, ZONE);
  assert.match(sheet, /Attended · feedback sent, \d of 8 so far/);
  assert.match(sheet, /Copy/);
  assert.match(sheet, /Remind the \d left/);
  assert.ok(!DASHES.test(sheet));
  assert.match(renderSession(d, 'Europe/London'), /the group's time is 7:00 pm IST/);
  assert.match(renderMoveForm(d, 'Pick a later time'), /role="alert"/);
  assert.match(renderCheckInForm(d), /name="result" value="NotHeld"/);
});

test('mock: move and check-in check the version and log the change', async () => {
  const be = mockBackend({ as: 'operator', now: NOW });
  const w = await be.sessionsWeek({ cohortId: 'mock-cohort-2' });
  const b = w.items.find((i) => i.groupName === 'Group B');
  await assert.rejects(be.moveSession({ cohortId: 'mock-cohort-2', sessionId: b.id, startsAt: NOW + HOUR, version: b.version }), { code: 'invalid-argument' });
  await assert.rejects(be.moveSession({ cohortId: 'mock-cohort-2', sessionId: b.id, startsAt: NOW + 30 * HOUR, version: 7 }), { code: 'aborted' });
  await be.moveSession({ cohortId: 'mock-cohort-2', sessionId: b.id, startsAt: NOW + 30 * HOUR, reason: 'facilitator travelling', version: b.version });
  const d = await be.sessionDetail({ cohortId: 'mock-cohort-2', sessionId: b.id });
  assert.equal(d.session.chip, 'moved');
  assert.equal(d.session.version, b.version + 1);
  assert.ok(d.timeline.items.some((e) => e.type === 'session.move' && e.reason === 'facilitator travelling'));
  const a = w.items.find((i) => i.groupName === 'Group A');
  await assert.rejects(be.teamCheckIn({ cohortId: 'mock-cohort-2', sessionId: a.id, result: 'NotHeld', note: 'short', version: a.version }), { code: 'invalid-argument' });
  await be.teamCheckIn({ cohortId: 'mock-cohort-2', sessionId: a.id, result: 'NotHeld', note: 'Priya was ill, no session', version: a.version });
  assert.equal((await be.sessionDetail({ cohortId: 'mock-cohort-2', sessionId: a.id })).session.chip, 'notHeld');
});

// ---------- the seed script ----------

const script = join(here, '..', '..', '..', '..', 'firebase', 'scripts', 'seed-cohort-v2.mjs');
const run = (args, env) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env } });

test('seed script: refuses without the emulator, refuses a real project, dry-run writes nothing', () => {
  const a = run([], {});
  assert.equal(a.status, 1);
  assert.match(a.stderr, /FIRESTORE_EMULATOR_HOST is not set/);
  const b = run(['--project', 'aisafetyindia-nov2026'], { FIRESTORE_EMULATOR_HOST: '127.0.0.1:1' });
  assert.equal(b.status, 1);
  assert.match(b.stderr, /not a demo project/);
  const c = run(['--people', 'lots'], { FIRESTORE_EMULATOR_HOST: '127.0.0.1:1' });
  assert.equal(c.status, 1);
  assert.match(c.stderr, /whole number/);
  const d = run(['--dry-run', '--people', '500', '--cohort', 'load-500'], {});
  assert.equal(d.status, 0, d.stderr);
  assert.match(d.stdout, /Would write \d+ documents for cohorts\/load-500/);
  assert.match(d.stdout, /"participants": 500/);
  assert.match(d.stdout, /Not connected/);
  const e = run(['--zone', 'Mars/Base'], { FIRESTORE_EMULATOR_HOST: '127.0.0.1:1' });
  assert.equal(e.status, 1);
  assert.match(e.stderr, /IANA time zone/);
});

test('W7: the first week comes from the cohort.firstWeekStart setting when no top level field is stored; windows/ is read', async () => {
  const w = world();
  const path = 'cohorts/c2';
  const doc = w.seed.docs.find((d) => d.path === path).data;
  const first = doc.firstWeekStart;
  const before = await w.api.sessionsWeek(w.auth, { cohortId: 'c2' });
  assert.ok(before.items.length > 0);
  // the same cohort, its anchor as a setting only (the publishAt chain), as cohort setup writes it
  const plain = { ...doc };
  delete plain.firstWeekStart;
  const publishAt = new Date((first instanceof Date ? first.getTime() : Date.parse(first)) - 3 * 24 * HOUR - 6 * HOUR).toISOString();
  plain.settings = { ...(plain.settings || {}), windows: { ...(plain.settings?.windows || {}), 'cohort.publishAt': publishAt } };
  const db = fakeDb(w.seed.docs.map((d) => (d.path === path ? { path, data: plain } : d)));
  const api = makeSessionsApi({ db, time, actorFor: async () => ({ uid: 'boss', admin: true, powers: [] }), getSetting, sessionTimeline: fakeTimeline(db).sessionTimeline, org: { homeZone: ZONE }, now: () => NOW });
  const after = await api.sessionsWeek({ uid: 'u' }, { cohortId: 'c2' });
  assert.equal(after.week.start, before.week.start);
  assert.equal(after.items.length, before.items.length);
});

// ---------- Skip a week for all and Add session (G21 cohortSkipWeek, cohortAddSession) ----------

test('Skip a week and Add session: weeks to choose, the preview, the add form, and the mock answers', async () => {
  const { renderAddForm, renderSkipForm, renderSkipPreview, skipWeeks } = await import('./sessions.view.js');
  const be = mockBackend({ as: 'owner', now: NOW });
  const wk = await be.sessionsWeek({ cohortId: 'mock-cohort-2' });
  const weeks = skipWeeks(wk.week, ZONE);
  assert.equal(weeks[0].n, wk.week.n);
  assert.equal(weeks.at(-1).n, wk.week.of);
  assert.match(weeks[0].weekOf, /^\d{4}-\d{2}-\d{2}$/);
  const form = renderSkipForm({ weeks, tracks: wk.tracks, groups: [], values: { weekOf: weeks[1].weekOf } });
  assert.match(form, /<label for="ss-s-w">Week<\/label>/);
  assert.match(form, /<label for="ss-s-g">Groups<\/label>/);
  // next week: every group moves, so the preview offers to confirm
  const pv = await be.skipWeek({ cohortId: 'mock-cohort-2', weekOf: weeks[1].weekOf, preview: true });
  assert.equal(pv.state, 'preview');
  assert.ok(pv.groups.length > 0);
  const html = renderSkipPreview(pv, ZONE);
  assert.match(html, /data-act="skipConfirm"/);
  assert.doesNotMatch(html, /[—–]/);
  // this week has started for some groups: no confirm, the reason in an alert
  const now = await be.skipWeek({ cohortId: 'mock-cohort-2', weekOf: weeks[0].weekOf, preview: true });
  assert.ok(now.problems.length > 0);
  const blocked = renderSkipPreview(now, ZONE);
  assert.doesNotMatch(blocked, /data-act="skipConfirm"/);
  assert.match(blocked, /role="alert"/);
  const done = await be.skipWeek({ cohortId: 'mock-cohort-2', weekOf: weeks[1].weekOf });
  assert.ok(done.groups.every((g) => g.state === 'skipped'));
  // Add session: the group list, then the next number for one group, then the add
  const info = await be.sessionsWeek({ cohortId: 'mock-cohort-2', addInfo: true });
  assert.ok(info.groups.length > 0);
  const g = info.groups[0];
  const one = await be.sessionsWeek({ cohortId: 'mock-cohort-2', addInfo: true, groupId: g.id });
  assert.equal(one.next.groupId, g.id);
  assert.ok(one.next.number > 1);
  const add = renderAddForm({ groups: info.groups, next: one.next, values: { groupId: g.id } });
  assert.match(add, new RegExp(`This is session ${one.next.number} of`));
  assert.match(add, /<label for="ss-a-d">Date<\/label>/);
  await assert.rejects(be.addSession({ cohortId: 'mock-cohort-2', groupId: g.id, number: one.next.number + 1, startsAt: one.next.lastStartsAt + 7 * 24 * 3600000 }), { code: 'aborted' });
  const r = await be.addSession({ cohortId: 'mock-cohort-2', groupId: g.id, number: one.next.number, startsAt: one.next.lastStartsAt + 7 * 24 * 3600000 });
  assert.equal(r.state, 'added');
  const head = renderSessionsHead({ week: wk.week, zone: ZONE, tracks: wk.tracks, layout: 'list' });
  assert.doesNotMatch(head, /data-soon/);
  assert.match(head, /data-act="skipWeek"/);
  assert.match(head, /data-key="prev"/);
});
