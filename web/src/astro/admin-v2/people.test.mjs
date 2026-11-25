// Admin People and Attendance (task T30): the rules, the seed generator, the server handlers (on the in-memory store),
// the HTML and the review backend. Offline: no Firebase, no emulator, no network.
//   node --test src/astro/admin-v2/people.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventDoc, groupDoc, memberDoc, sessionDoc } from '../../../../shared/schemas/cohort.js';
import { getSetting } from '../../../../shared/settings.js';
import { DOC_ID, fakeDb, fakeTimeline } from './people.fakedb.js';
import { bestInstance, cellFor, certFor, correctionProblem, eventLine, initials, isEmailQuery, nameVariants, planFor, progressLine, summarize } from './people.logic.js';
import { mockBackend } from './people.mock.js';
import { buildCohortSeed } from './people.seed.js';
import { makePeopleApi } from './people.server.js';
import { cellHtml, renderCorrect, renderHead, renderList, renderPerson, timeRange } from './people.view.js';

// a fixed moment for the tests (fixture only): Tue 1 Dec 2026, 9:40 pm IST, as mockups/cohort-admin/DATA.md
const NOW = Date.parse('2026-12-01T16:10:00Z');
const ZONE = 'Asia/Kolkata';
const HOUR = 3600 * 1000;
const DASHES = /[\u2014\u2013]/;

function world({ participants = 42, facilitators = 7, powers = null, now = NOW, named = true } = {}) {
  const seed = buildCohortSeed({ cohortId: 'c2', cohortName: 'Cohort 2', homeZone: ZONE, now, participants, facilitators, named });
  const db = fakeDb(seed.docs);
  const actorFor = async () => (powers ? { uid: 'op', admin: false, powers } : { uid: 'boss', admin: true, powers: [] });
  const api = makePeopleApi({ db, documentId: () => DOC_ID, actorFor, getSetting, personTimeline: fakeTimeline(db).personTimeline, org: { homeZone: ZONE }, now: () => now });
  return { seed, db, api, auth: { uid: powers ? 'op' : 'boss' } };
}
const uidOf = (seed, name) => seed.docs.find((d) => d.path.startsWith('users/') && d.data.name === name).path.slice(6);

// ---------- rules ----------

test('cellFor: the mark wins; without one the instance and its window decide', () => {
  const s = { startsAt: NOW - HOUR, status: 'Live' };
  assert.equal(cellFor({ mark: { value: 'Attended' }, session: s, now: NOW }), 'attended');
  assert.equal(cellFor({ mark: { value: 'AttendedElsewhere' }, session: null, now: NOW }), 'elsewhere');
  assert.equal(cellFor({ mark: { value: 'Missed', final: true }, session: s, now: NOW }), 'missed');
  assert.equal(cellFor({ mark: { value: 'Missed', final: false }, session: s, now: NOW }), 'missedSoft');
  assert.equal(cellFor({ mark: { value: 'NotHeldForThem' }, session: s, now: NOW }), 'notHeld');
  assert.equal(cellFor({ mark: null, session: s, windowHours: 6, now: NOW }), 'open');
  assert.equal(cellFor({ mark: null, session: { ...s, startsAt: NOW - 7 * HOUR }, windowHours: 6, now: NOW }), 'pending');
  assert.equal(cellFor({ mark: null, session: { ...s, startsAt: NOW + HOUR, status: 'Scheduled' }, now: NOW }), 'notYet');
  assert.equal(cellFor({ mark: null, session: { ...s, status: 'Cancelled' }, now: NOW }), 'notYet');
  assert.equal(cellFor({ mark: null, session: null, now: NOW }), 'none');
  // a stale OpenNow mark is read again from the instance
  assert.equal(cellFor({ mark: { value: 'OpenNow' }, session: { ...s, startsAt: NOW - 7 * HOUR }, windowHours: 6, now: NOW }), 'pending');
  // the window can be stretched (closesAt on the instance)
  assert.equal(cellFor({ mark: null, session: { ...s, startsAt: NOW - 7 * HOUR, closesAt: NOW + HOUR }, now: NOW }), 'open');
});

test('summarize and certFor: final misses against maxMissed, the record state first', () => {
  const sum = summarize(['attended', 'missed', 'open', 'notYet', 'notYet', 'notYet'], { status: 'AtRisk', maxMissed: 1 });
  assert.deepEqual([sum.done, sum.of, sum.misses, sum.left, sum.spare, sum.cert], [1, 6, 1, 4, 0, 'atRisk']);
  assert.match(progressLine(sum), /1 of 6 so far\. Needs every session left: one more miss/);
  assert.equal(summarize(['notHeld', 'attended'], { status: 'OnTrack' }).of, 1); // held for you leaves out Not held
  assert.equal(summarize(['missed', 'missed', 'notYet'], { status: 'OnTrack', maxMissed: 1 }).cert, 'outOfReach');
  assert.equal(summarize(['missedSoft', 'notYet'], { status: 'OnTrack', maxMissed: 1 }).cert, 'onTrack'); // provisional never counts
  assert.equal(certFor('Certified', 3, 1), 'certified');
  assert.equal(certFor('RemovalPending', 0, 1), 'outOfReach');
  assert.equal(certFor('OnTrack', 0, 0), 'onTrack');
  assert.match(progressLine(summarize(['attended', 'missed', 'missed'], { status: 'OutOfReach' })), /out of reach/);
});

test('bestInstance: Held over a later Cancelled, the latest start breaks a tie', () => {
  const a = { id: 'a', status: 'Cancelled', startsAt: 300 };
  const b = { id: 'b', status: 'Held', startsAt: 100 };
  const c = { id: 'c', status: 'Scheduled', startsAt: 200 };
  assert.equal(bestInstance([a, b, c]).id, 'b');
  assert.equal(bestInstance([a, c]).id, 'c');
  assert.equal(bestInstance([{ id: 'x', status: 'NotHeld', startsAt: 1 }, { id: 'y', status: 'Scheduled', startsAt: 2 }]).id, 'y');
  assert.equal(bestInstance([]), null);
});

test('planFor refuses what it does not know; search helpers', () => {
  assert.deepEqual(planFor({ tab: 'facilitators' }), { role: 'facilitator', status: null, trackId: null, field: null });
  assert.deepEqual(planFor({ tab: 'facilitators', filter: 'outOfReach' }).status, ['OutOfReach', 'RemovalPending']);
  assert.throws(() => planFor({ tab: 'admins' }), RangeError);
  assert.throws(() => planFor({ filter: 'everyone' }), RangeError);
  assert.throws(() => planFor({ trackId: 'Bad Track' }), RangeError);
  assert.deepEqual(nameVariants('  ananya   k '), ['ananya k', 'Ananya K']);
  assert.deepEqual(nameVariants('a'), []);
  assert.equal(isEmailQuery('dev.nair@example.com'), true);
  assert.equal(isEmailQuery('dev nair'), false);
  assert.equal(initials('Rohan Mehta'), 'RM');
  assert.equal(initials('Cher'), 'CH');
  assert.equal(initials(''), '?');
});

test('eventLine: plain words, the system is Automatic, free text never comes from before or after', () => {
  const l = eventLine({ type: 'member.statusChanged', actorUid: 'system', before: { status: 'OnTrack' }, after: { status: 'AtRisk', note: 'secret' }, reason: 'a missed session became final', at: 5 });
  assert.deepEqual(l, { at: 5, title: 'Status changed', detail: 'on track to at risk', by: 'Automatic', reason: 'a missed session became final' });
  assert.equal(eventLine({ type: 'attendance.correct', actorUid: 'u1', after: { value: 'Attended', number: 2 } }, { u1: 'Kavya Rao' }).detail, 'Session 2: attended');
  assert.equal(eventLine({ type: 'something.newKind', actorUid: 'zz' }).title, 'Something new kind');
  assert.equal(eventLine({ type: 'x.y', actorUid: 'zz' }).by, 'Someone on the team');
});

test('correctionProblem: a reason of 10 or more characters and a real session', () => {
  assert.match(correctionProblem({ to: 'Attended', reason: 'short', number: 1, sessionCount: 6 }), /10 characters/);
  assert.match(correctionProblem({ to: 'Present', reason: 'a long enough reason', number: 1, sessionCount: 6 }), /count as/);
  assert.match(correctionProblem({ to: 'Attended', reason: 'a long enough reason', number: 7, sessionCount: 6 }), /session/);
  assert.equal(correctionProblem({ to: 'Missed', reason: 'Form failed on her phone', number: 2, sessionCount: 6 }), null);
});

// ---------- the seed ----------

test('seed: the DATA.md sample, valid against the stored shapes, the same twice', () => {
  const { docs, summary } = buildCohortSeed({ cohortId: 'c2', homeZone: ZONE, now: NOW });
  assert.equal(summary.participants, 42);
  assert.equal(summary.facilitators, 7);
  assert.equal(summary.groups, 6);
  assert.equal(summary.sessions, 36);
  const check = (prefix, schema) => {
    for (const d of docs.filter((x) => x.path.startsWith(prefix))) {
      const r = schema.safeParse(d.data);
      assert.ok(r.success, `${d.path}: ${JSON.stringify(r.error?.issues)}`);
    }
  };
  check('members/', memberDoc);
  check('groups/', groupDoc);
  check('sessions/', sessionDoc);
  check('events/', eventDoc);
  const ids = docs.map((d) => d.path);
  assert.equal(new Set(ids).size, ids.length, 'no path twice');
  for (const d of docs) assert.match(d.path, /^[a-zA-Z]+\/[A-Za-z0-9_-]{1,220}$/);
  for (const d of docs.filter((x) => x.path.startsWith('users/'))) assert.match(d.data.email, /@example\.com$/);
  for (const d of docs.filter((x) => x.path.startsWith('answers/'))) assert.deepEqual(d.data.values, {}, 'answers carry no text');
  const again = buildCohortSeed({ cohortId: 'c2', homeZone: ZONE, now: NOW });
  assert.equal(JSON.stringify(again.docs), JSON.stringify(docs));
  assert.notEqual(JSON.stringify(buildCohortSeed({ cohortId: 'c2', homeZone: ZONE, now: NOW, seed: 2 }).docs), JSON.stringify(docs));
  const groups = docs.filter((d) => d.path.startsWith('groups/')).map((d) => d.data);
  assert.deepEqual(groups.map((g) => g.name), ['Group A', 'Group B', 'Group C', 'Group D', 'Group E', 'Group F']);
  for (const g of groups) assert.ok(g.memberUids.length <= g.capacity);
  assert.throws(() => buildCohortSeed({ cohortId: 'c2', now: NOW }), /homeZone/);
  assert.throws(() => buildCohortSeed({ cohortId: 'bad id', homeZone: ZONE }), RangeError);
});

test('seed: 5,000 people in about a second, every group within its size', () => {
  const t = Date.now();
  const { docs, summary } = buildCohortSeed({ cohortId: 'load', homeZone: ZONE, now: NOW, participants: 5000, facilitators: 700, named: false });
  assert.ok(Date.now() - t < 10000, 'fast enough for a load test');
  assert.equal(summary.participants, 5000);
  const members = docs.filter((d) => d.path.startsWith('members/') && d.data.role === 'participant');
  assert.equal(members.length, 5000);
  const placed = members.filter((m) => m.data.groupId).length;
  assert.ok(placed / 5000 > 0.95);
  for (const g of docs.filter((d) => d.path.startsWith('groups/'))) {
    assert.ok(g.data.memberUids.length <= g.data.capacity, g.path);
    assert.ok(g.data.facilitatorUids.length >= 1 && g.data.facilitatorUids.length <= 2, g.path);
  }
});

// ---------- the server ----------

test('listPeople: paged by id, every member once, counts on the first page only', async () => {
  const { api, auth } = world({ participants: 130, facilitators: 20, named: false });
  const seen = [];
  let cursor = null;
  let first = null;
  let pages = 0;
  do {
    const r = await api.listPeople(auth, { cohortId: 'c2', limit: 50, cursor });
    if (!first) first = r;
    else assert.equal(r.counts, null);
    seen.push(...r.items.map((i) => i.uid));
    cursor = r.next;
    pages += 1;
  } while (cursor && pages < 10);
  assert.equal(pages, 3);
  assert.equal(seen.length, 130);
  assert.equal(new Set(seen).size, 130);
  assert.equal(first.counts.participants, 130);
  assert.equal(first.counts.facilitators, 20);
  assert.equal(first.columns, 6);
});

test('listPeople: the sample rows match slides 37 and 38', async () => {
  const { api, auth } = world();
  const r = await api.listPeople(auth, { cohortId: 'c2', view: 'attendance' });
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.deepEqual(by['Rohan Mehta'].cells.slice(0, 3), ['attended', 'missed', 'open']); // Tuesday 8 pm group, window open
  assert.equal(by['Rohan Mehta'].cert, 'atRisk');
  assert.equal(by['Vikram Iyer'].cert, 'outOfReach');
  assert.equal(by['Karan Gill'].cells[1], 'elsewhere');
  assert.equal(by['Karan Gill'].checklist.slack, 'waiting');
  assert.equal(by['Ananya Krishnan'].groupName, 'Group A');
  assert.deepEqual(by['Ananya Krishnan'].cells.slice(0, 2), ['attended', 'attended']);
  assert.ok(by['Ananya Krishnan'].done >= 2);
  assert.equal(by['Ananya Krishnan'].of, 6);
  assert.equal(r.counts.atRisk + r.counts.outOfReach >= 2, true);
});

test('listPeople: filters, tracks, facilitators and search', async () => {
  const { api, auth, seed } = world();
  const risk = await api.listPeople(auth, { cohortId: 'c2', filter: 'atRisk' });
  assert.ok(risk.items.length > 0 && risk.items.every((i) => i.status === 'AtRisk'));
  const slack = await api.listPeople(auth, { cohortId: 'c2', filter: 'notOnSlack' });
  assert.ok(slack.items.some((i) => i.name === 'Karan Gill'));
  assert.ok(slack.items.every((i) => i.checklist.slack === 'waiting'));
  const gov = await api.listPeople(auth, { cohortId: 'c2', trackId: 'governance' });
  assert.ok(gov.items.every((i) => i.trackId === 'governance'));
  assert.equal(gov.counts.participants, gov.items.length);
  const fac = await api.listPeople(auth, { cohortId: 'c2', tab: 'facilitators' });
  const priya = fac.items.find((i) => i.name === 'Priya Sharma');
  assert.deepEqual(priya.groups, ['Group A', 'Group C']);
  assert.equal(fac.items.find((i) => i.name === 'Omar Farooq').pool, true);
  const byName = await api.listPeople(auth, { cohortId: 'c2', q: 'rohan' });
  assert.deepEqual(byName.items.map((i) => i.name), ['Rohan Mehta']);
  assert.equal(byName.counts, null);
  const email = seed.docs.find((d) => d.path === `users/${uidOf(seed, 'Dev Nair')}`).data.email;
  const byEmail = await api.listPeople(auth, { cohortId: 'c2', q: email.toUpperCase() });
  assert.deepEqual(byEmail.items.map((i) => i.name), ['Dev Nair']);
  // a facilitator is not found in the participants tab
  assert.equal((await api.listPeople(auth, { cohortId: 'c2', q: 'Priya' })).items.length, 0);
  assert.equal((await api.listPeople(auth, { cohortId: 'c2', tab: 'facilitators', q: 'Priya' })).items.length, 1);
});

test('listPeople: powers decide who reads and who sees email addresses', async () => {
  const none = world({ powers: ['review'] });
  await assert.rejects(none.api.listPeople(none.auth, { cohortId: 'c2' }), { code: 'permission-denied' });
  const att = world({ powers: ['peopleView', 'attendance'] });
  const r = await att.api.listPeople(att.auth, { cohortId: 'c2' });
  assert.ok(r.items.length && r.items.every((i) => i.email === undefined));
  assert.deepEqual(r.can, { contact: false, correct: true, groups: false });
  const ppl = world({ powers: ['peopleView', 'people'] });
  assert.ok((await ppl.api.listPeople(ppl.auth, { cohortId: 'c2' })).items.every((i) => /@example\.com$/.test(i.email)));
  await assert.rejects(ppl.api.listPeople(null, { cohortId: 'c2' }), { code: 'unauthenticated' });
});

test('owner answer 1: without the peopleView power no operator opens People or a timeline, whatever else they hold', async () => {
  const locked = world({ powers: ['people', 'groups', 'attendance', 'sessions', 'approve'] });
  await assert.rejects(locked.api.listPeople(locked.auth, { cohortId: 'c2' }), { code: 'permission-denied', message: /Ask an admin for People access/ });
  const person = locked.seed.docs.find((d) => d.path.startsWith('members/') && d.data.role === 'participant');
  await assert.rejects(locked.api.personStory(locked.auth, { cohortId: 'c2', uid: person.data.uid }), { code: 'permission-denied' });
  const open = world({ powers: ['peopleView'] });
  assert.ok((await open.api.listPeople(open.auth, { cohortId: 'c2' })).items.length);
  assert.ok((await open.api.personStory(open.auth, { cohortId: 'c2', uid: person.data.uid })).person);
  const be = mockBackend({ as: 'locked', now: NOW });
  await assert.rejects(be.listPeople({ cohortId: 'mock-cohort-2' }), { code: 'permission-denied' });
});

test('listPeople: bad input is refused in plain words', async () => {
  const { api, auth } = world({ participants: 5, facilitators: 1, named: false });
  await assert.rejects(api.listPeople(auth, { cohortId: 'nope' }), { code: 'not-found' });
  await assert.rejects(api.listPeople(auth, { cohortId: '../x' }), { code: 'invalid-argument' });
  await assert.rejects(api.listPeople(auth, { cohortId: 'c2', tab: 'everyone' }), { code: 'invalid-argument' });
  await assert.rejects(api.listPeople(auth, { cohortId: 'c2', view: 'attendance', tab: 'facilitators' }), { code: 'invalid-argument' });
  await assert.rejects(api.listPeople(auth, { cohortId: 'c2', cursor: 'a/b' }), { code: 'invalid-argument' });
  await assert.rejects(api.listPeople(auth, { cohortId: 'c2', q: 'x'.repeat(81) }), { code: 'invalid-argument' });
});

test('listPeople: one page of a 5,000 person cohort reads a page, not the cohort', async () => {
  const { api, auth, db } = world({ participants: 5000, facilitators: 700, named: false });
  db.reads = 0;
  const r = await api.listPeople(auth, { cohortId: 'c2', view: 'attendance' });
  assert.equal(r.items.length, 50);
  assert.equal(r.counts.participants, 5000);
  // 51 members + 50 users + groups + their sessions + 300 marks + 6 counts: well under 1,000 of the ~60,000 documents
  assert.ok(db.reads < 1000, `read ${db.reads}`);
  db.reads = 0;
  await api.listPeople(auth, { cohortId: 'c2', cursor: r.next });
  assert.ok(db.reads < 1000, `read ${db.reads}`);
});

test('personStory: every session with how it counted, onboarding, the timeline, no answer text', async () => {
  const { api, auth, seed } = world();
  const uid = uidOf(seed, 'Rohan Mehta');
  const s = await api.personStory(auth, { cohortId: 'c2', uid });
  assert.equal(s.person.name, 'Rohan Mehta');
  assert.equal(s.group.name, 'Group D');
  assert.deepEqual(s.group.facilitators, ['Sana Khan']);
  assert.deepEqual(s.sessions.map((x) => x.cell), ['attended', 'missed', 'open', 'notYet', 'notYet', 'notYet']);
  assert.ok(Number.isFinite(s.sessions[0].sentAt));
  assert.equal(s.sessions[1].sentAt, null);
  assert.equal(s.summary.cert, 'atRisk');
  assert.ok(s.onboarding.some((o) => o.step === 'confirmed' && Number.isFinite(o.at)));
  assert.ok(s.timeline.items.length >= 4);
  assert.ok(s.timeline.items.every((e, i, a) => i === 0 || a[i - 1].at >= e.at), 'newest first');
  assert.equal(JSON.stringify(s).includes('"values"'), false);
  assert.deepEqual(s.can, { correct: true, move: true, nextCohort: true, contact: true });
  const fac = await api.personStory(auth, { cohortId: 'c2', uid: uidOf(seed, 'Priya Sharma') });
  assert.deepEqual(fac.led.map((l) => l.name), ['Group A', 'Group C']);
  assert.equal(fac.led[0].sessions.length, 6);
  await assert.rejects(api.personStory(auth, { cohortId: 'c2', uid: 'nobody' }), { code: 'not-found' });
  await assert.rejects(api.personStory(auth, { cohortId: 'c2', uid: 'a b' }), { code: 'invalid-argument' });
});

test('personStory: the timeline pages with its cursor, without repeats', async () => {
  const { api, auth, seed, db } = world();
  const uid = uidOf(seed, 'Vikram Iyer');
  for (let i = 0; i < 30; i++) await db.collection('events').doc(`extra${String(i).padStart(3, '0')}`).set({ cohortId: 'c2', type: 'email.sent', actorUid: 'system', objectRef: `members/c2_${uid}`, after: { template: 'nudge' }, at: new Date(NOW - i * HOUR) });
  const a = await api.personStory(auth, { cohortId: 'c2', uid });
  assert.equal(a.timeline.items.length, 25);
  assert.ok(a.timeline.next);
  const b = await api.personStory(auth, { cohortId: 'c2', uid, cursor: a.timeline.next });
  const ids = [...a.timeline.items, ...b.timeline.items].map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

// ---------- the HTML ----------

test('views: names are escaped, times carry the zone, no dashes, labels for every mark', async () => {
  const { api, auth, seed, db } = world();
  const uid = uidOf(seed, 'Dev Nair');
  await db.doc(`users/${uid}`).update({ name: '<img src=x onerror=alert(1)> Nair', city: '"Pune"' });
  const list = await api.listPeople(auth, { cohortId: 'c2' });
  const vm = { ...list, tab: 'participants', filter: null, view: 'checklist', trackId: null, q: '', total: list.counts.participants, waitlistHref: '/admin-v2/waitlist?cohort=c2' };
  const html = renderHead(vm) + renderList(vm);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x'));
  assert.ok(!DASHES.test(html));
  assert.match(html, /Showing 42 of 42/);
  const grid = renderList({ ...vm, view: 'attendance' });
  assert.match(grid, /aria-label="Session 2: Missed"/);
  assert.match(grid, /<caption class="vh">/);
  const story = await api.personStory(auth, { cohortId: 'c2', uid: uidOf(seed, 'Rohan Mehta') });
  const sheet = renderPerson(story, ZONE);
  assert.match(sheet, /Feedback sent \d{1,2}:\d\d (am|pm) IST/);
  assert.match(sheet, /No feedback by 2:00 am IST/); // the 8 pm group's window closes at 2 am (6 hours)
  assert.match(sheet, /Open until 2:00 am IST/);
  assert.match(sheet, /Correct a mark/);
  assert.ok(!DASHES.test(sheet));
  assert.match(renderPerson(story, 'Europe/London'), /GMT/);
  const form = renderCorrect(story, ZONE, 'Write a reason');
  assert.match(form, /role="alert"/);
  assert.match(form, /Session 2, Tue 24 Nov/);
  assert.equal(timeRange(Date.parse('2026-12-01T13:30:00Z'), Date.parse('2026-12-01T15:30:00Z'), ZONE), '7:00 to 9:00 pm IST');
  assert.equal(timeRange(Date.parse('2026-12-05T05:00:00Z'), Date.parse('2026-12-05T07:00:00Z'), ZONE), '10:30 am to 12:30 pm IST');
  assert.match(cellHtml('open', 3), /Session 3: Form open now/);
  const empty = renderList({ ...vm, items: [], q: '<b>x' });
  assert.ok(empty.includes('&lt;b&gt;x'));
});

test('views: an operator without powers to act sees no action buttons', async () => {
  const { api, auth, seed } = world({ powers: ['peopleView', 'people'] });
  const story = await api.personStory(auth, { cohortId: 'c2', uid: uidOf(seed, 'Rohan Mehta') });
  const sheet = renderPerson(story, ZONE);
  assert.ok(!sheet.includes('Correct a mark'));
  assert.ok(!sheet.includes('Move group'));
  assert.match(sheet, /mailto:/);
});

// ---------- the review backend ----------

test('mock: a correction changes the mark and the state, and is logged with its reason', async () => {
  const be = mockBackend({ as: 'owner', now: NOW });
  const list = await be.listPeople({ cohortId: 'mock-cohort-2', filter: 'outOfReach' });
  const vikram = list.items.find((i) => i.name === 'Vikram Iyer');
  assert.ok(vikram);
  await assert.rejects(be.correctMark({ cohortId: 'mock-cohort-2', uid: vikram.uid, number: 1, to: 'Attended', reason: 'too short' }), { code: 'invalid-argument' });
  await assert.rejects(be.correctMark({ cohortId: 'mock-cohort-2', uid: vikram.uid, number: 1, to: 'Attended', reason: 'Form failed on his phone', version: 9 }), { code: 'aborted' });
  await be.correctMark({ cohortId: 'mock-cohort-2', uid: vikram.uid, number: 1, to: 'Attended', reason: 'Form failed on his phone', version: 1 });
  const s = await be.personStory({ cohortId: 'mock-cohort-2', uid: vikram.uid });
  assert.equal(s.sessions[0].cell, 'attended');
  assert.equal(s.person.status, 'AtRisk');
  assert.ok(s.timeline.items.some((e) => e.type === 'attendance.correct' && e.reason === 'Form failed on his phone'));
  const op = mockBackend({ as: 'reviewer', now: NOW });
  await assert.rejects(op.listPeople({ cohortId: 'mock-cohort-2' }), { code: 'permission-denied' });
});

test('fakeDb: missing fields never match ==, explicit null does; in, array-contains-any', async () => {
  const db = fakeDb([
    { path: 'x/a', data: { n: 1, m: { s: null }, l: ['p'] } },
    { path: 'x/b', data: { n: 2, m: {}, l: ['q'] } },
    { path: 'x/c', data: { n: 3 } },
  ]);
  const ids = async (q) => (await q.get()).docs.map((d) => d.id);
  assert.deepEqual(await ids(db.collection('x').where('m.s', '==', null)), ['a']);
  assert.deepEqual(await ids(db.collection('x').where('n', 'in', [1, 3])), ['a', 'c']);
  assert.deepEqual(await ids(db.collection('x').where('l', 'array-contains-any', ['q', 'z'])), ['b']);
  assert.deepEqual(await ids(db.collection('x').orderBy('n', 'desc').limit(2)), ['c', 'b']);
  assert.deepEqual(await ids(db.collection('x').orderBy(DOC_ID).startAfter('a')), ['b', 'c']);
  assert.equal((await db.collection('x').where('n', '>=', 2).count().get()).data().count, 2);
});

test('W7: marks come from T24 marks/{c}_{uid}_{k}; an email search needs the People power (REVIEW-CODE-3 H3, L3)', async () => {
  const w = world();
  const marks = w.seed.docs.filter((d) => d.path.startsWith('marks/') || d.path.startsWith('attendance/'));
  assert.ok(marks.length && marks.every((d) => /^marks\/c2_[^_]+_\d+$/.test(d.path)));
  const att = world({ powers: ['peopleView', 'attendance'] });
  const someone = att.seed.docs.find((d) => d.path.startsWith('users/') && d.data.email);
  await assert.rejects(att.api.listPeople(att.auth, { cohortId: 'c2', q: someone.data.email }), { code: 'permission-denied' });
  const ppl = world({ powers: ['peopleView', 'people'] });
  assert.equal((await ppl.api.listPeople(ppl.auth, { cohortId: 'c2', q: someone.data.email })).items.length, 1);
});

// ---------- the G21 actions (Email selected, Add facilitator) and the keyboard helpers ----------

test('G21: every People and Sessions action calls the real callable with the payload admin-actions.js parses', async () => {
  const { ARGS, CALLABLES, requestId, showHeld } = await import('./people.client.js');
  assert.deepEqual(
    { remind: CALLABLES.remindFeedback, email: CALLABLES.emailSelected, fac: CALLABLES.addFacilitator, skip: CALLABLES.skipWeek, add: CALLABLES.addSession, undo: CALLABLES.cancelUndo },
    { remind: 'remindFeedback', email: 'cohortEmailSelected', fac: 'cohortAddFacilitator', skip: 'cohortSkipWeek', add: 'cohortAddSession', undo: 'cancelUndo' },
  );
  const { parseAdd, parseEmail, parseFacilitator, parseSkip } = await import('../../../../firebase/functions/src/cohort/admin-actions.js');
  const rid = requestId();
  assert.match(rid, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal(parseEmail(ARGS.emailSelected({ cohortId: 'c2', uids: ['u1', 'u2'], subject: 'Hello all', body: 'Session 3 moves to Thursday.', requestId: rid, extra: 1 })).uids.length, 2);
  assert.equal(parseFacilitator(ARGS.addFacilitator({ cohortId: 'c2', name: 'Asha Verma', email: 'Asha@Example.com', trackId: 'technical', confirmSpelling: true })).confirmSpelling, true);
  assert.deepEqual(ARGS.addFacilitator({ cohortId: 'c2', name: 'A', email: 'a@b.co', trackId: 't' }), { cohortId: 'c2', email: 'a@b.co', name: 'A', trackId: 't' });
  const sk = parseSkip(ARGS.skipWeek({ cohortId: 'c2', weekOf: '2026-12-08', trackId: 'technical', reason: 'A holiday', preview: true }));
  assert.deepEqual([sk.weekOf, sk.trackId, sk.groupId, sk.preview], ['2026-12-08', 'technical', null, true]);
  assert.equal(parseAdd(ARGS.addSession({ cohortId: 'c2', groupId: 'g1', number: 7, startsAt: NOW + 7 * 24 * HOUR })).number, 7);
  assert.deepEqual(ARGS.remindFeedback({ cohortId: 'c2', sessionId: 's1', x: 1 }), { cohortId: 'c2', sessionId: 's1' });
  // a held answer shows the shared Undo toast, and its Undo calls cancelUndo with the hold
  const calls = [];
  let shown = null;
  const api = { cancelUndo: async (d) => calls.push(d) };
  assert.equal(await showHeld(api, { state: 'sent' }, 'x'), false);
  assert.equal(await showHeld(api, { state: 'held', holdId: 'h1', seconds: 10 }, 'Sending to 2 people', async () => ({ showUndo: (o) => (shown = o) })), true);
  assert.equal(shown.holdId, 'h1');
  assert.equal(shown.seconds, 10);
  await shown.cancel('h1');
  assert.deepEqual(calls, [{ holdId: 'h1' }]);
});

test('Email selected and Add facilitator: checks, forms with labels and alerts, no placeholder buttons', async () => {
  const { emailProblem, facilitatorProblem, inviteWords } = await import('./people.logic.js');
  const { renderEmailForm, renderFacilitatorForm } = await import('./people.view.js');
  assert.equal(emailProblem({ subject: 'Hi', body: 'Long enough body' }).field, 'subject');
  assert.equal(emailProblem({ subject: 'Hello', body: 'short' }).field, 'body');
  assert.equal(emailProblem({ subject: 'Hello', body: 'Long enough body' }), null);
  const tracks = [{ id: 'technical', name: 'Technical AI Safety' }];
  assert.equal(facilitatorProblem({ name: '', email: 'a@b.co', trackId: 'technical' }, tracks).field, 'name');
  assert.equal(facilitatorProblem({ name: 'A', email: 'nope', trackId: 'technical' }, tracks).field, 'email');
  assert.equal(facilitatorProblem({ name: 'A', email: 'a@b.co', trackId: 'x' }, tracks).field, 'trackId');
  assert.equal(facilitatorProblem({ name: 'A', email: 'a@b.co', trackId: 'technical' }, tracks), null);
  assert.match(inviteWords('waiting'), /approval/);
  const mail = renderEmailForm([{ uid: 'u1', name: '<Asha>' }], 'Write a subject', { subject: 'Hi' }, 'subject');
  assert.match(mail, /<label for="pp-e-s">Subject<\/label>/);
  assert.match(mail, /<label for="pp-e-b">Message<\/label>/);
  assert.match(mail, /id="pp-e-s"[^>]*aria-invalid="true" aria-errormessage="pp-e-err"/);
  assert.match(mail, /role="alert">Write a subject/);
  assert.match(mail, /&lt;Asha&gt;/);
  const fac = renderFacilitatorForm({ tracks, values: { email: 'a@gmial.com' }, suggestion: 'a@gmail.com' });
  assert.match(fac, /data-act="useSuggestion" data-email="a@gmail.com"/);
  assert.match(fac, /data-act="keepSpelling"/);
  for (const html of [mail, fac]) assert.doesNotMatch(html, DASHES);
  const head = renderHead({ tab: 'participants', filter: null, view: 'checklist', tracks: [], counts: {}, q: '', picked: new Map([['u1', 'A']]) });
  assert.doesNotMatch(head, /data-soon/);
  assert.match(head, /data-act="email"[^>]*>Email selected \(1\)/);
  assert.match(head, /data-act="addFacilitator"/);
  assert.match(head, /<h1 tabindex="-1">People<\/h1>/);
});

test('mock: Email selected is held for Undo, Add facilitator asks did you mean, then adds an Invited facilitator', async () => {
  const be = mockBackend({ as: 'owner', now: NOW });
  const r = await be.emailSelected({ cohortId: 'mock-cohort-2', uids: ['x'], subject: 'Hello', body: 'Ten or more characters', requestId: 'abcdefgh1234' });
  assert.equal(r.state, 'held');
  assert.deepEqual(await be.cancelUndo({ holdId: r.holdId }), { ok: true, holdId: r.holdId });
  const c = await be.listPeople({ cohortId: 'mock-cohort-2', tab: 'facilitators' });
  const trackId = c.tracks[0].id;
  assert.equal((await be.addFacilitator({ cohortId: 'mock-cohort-2', name: 'Asha', email: 'asha@gmial.com', trackId })).state, 'checkSpelling');
  assert.equal((await be.addFacilitator({ cohortId: 'mock-cohort-2', name: 'Asha', email: 'asha@gmail.com', trackId })).state, 'added');
  assert.equal((await be.addFacilitator({ cohortId: 'mock-cohort-2', name: 'Asha', email: 'asha@gmail.com', trackId })).state, 'already');
  const after = await be.listPeople({ cohortId: 'mock-cohort-2', tab: 'facilitators' });
  assert.equal(after.counts.facilitators, c.counts.facilitators + 1);
});

test('focus helpers: a key from id, data-key or the data actions; refocus falls back to a usable control', async () => {
  const { focusKey, refocus } = await import('./people.focus.js');
  const el = (attrs) => ({ tagName: 'BUTTON', id: attrs.id || '', dataset: { key: attrs['data-key'] }, hasAttribute: (k) => k in attrs, getAttribute: (k) => attrs[k] });
  const scope = { contains: () => true };
  const doc = (a) => ({ activeElement: a, body: {} });
  assert.equal(focusKey(scope, doc(el({ id: 'pp-q' }))), '#pp-q');
  assert.equal(focusKey(scope, doc(el({ 'data-key': 'prev', 'data-week': '2' }))), 'button[data-key="prev"]');
  assert.equal(focusKey(scope, doc(el({ 'data-set': 'digest.cadence', 'data-value': 'weekly' }))), 'button[data-set="digest.cadence"][data-value="weekly"]');
  assert.equal(focusKey(scope, doc(null)), null);
  const focused = [];
  const ok = { disabled: false, hidden: false, getAttribute: () => null, getClientRects: () => [1], matches: () => true, focus: () => focused.push('ok') };
  const off = { ...ok, disabled: true, focus: () => focused.push('off') };
  const body = {};
  const s2 = { contains: () => false, querySelector: (q) => (q === '#gone' ? null : q === '#off' ? off : ok) };
  refocus(s2, '#gone', ['#off', '#ok'], { activeElement: body, body });
  assert.deepEqual(focused, ['ok']);
});

test('on a phone Filter and Waitlist are in More; the desktop bar still has them', async () => {
  const { renderHead } = await import('./people.view.js');
  const vm = { tab: 'participants', filter: '', trackId: '', tracks: [], counts: { atRisk: 2 }, picked: new Set(), waitlistHref: '/admin-v2/waitlist', view: 'checklist' };
  const html = renderHead(vm);
  assert.match(html, /pp-filter/);
  assert.match(html, /class="pp-wl"/);
  const menu = html.match(/<ul class="cm-menu" role="menu" aria-label="More">[\s\S]*?<\/ul><\/details>/)[0];
  assert.match(menu, /class="pp-ph"[^>]*>\s*<button[^>]*data-filter-clear/);
  assert.match(menu, /data-filter="atRisk"/);
  assert.match(menu, /href="\/admin-v2\/waitlist"/);
  assert.match(menu, /data-tab="facilitators"/);
});

test('?filter= is read on the live host too, and only a known filter name', async () => {
  const { pickFilter, reviewOf } = await import('./people.client.js');
  const live = (search) => reviewOf({ search, hostname: 'apps.aisafetyindia.org' });
  assert.equal(live('?cohort=c2&filter=outOfReach').filter, 'outOfReach');
  assert.equal(live('?filter=atRisk').filter, 'atRisk');
  assert.equal(live('?filter=atRisk').mock, false);
  assert.equal(live('?filter=atRisk&tab=facilitators').q.get('tab'), null); // other review states stay sample only
  for (const bad of ['?filter=nope', '?filter=__proto__', '?filter=constructor', '?filter=', '']) assert.equal(live(bad).filter, null);
  assert.equal(pickFilter('hasOwnProperty'), null);
  assert.equal(pickFilter(null), null);
  assert.equal(reviewOf({ search: '?mock=1&filter=notPlaced', hostname: 'localhost' }).filter, 'notPlaced');
});
