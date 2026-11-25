// src/cohort/calendar.js against fake Google Calendar and Meet clients and the in-memory Firestore: no network,
// no emulator. Times are made-up instants; the group zone is Asia/Kolkata (no summer time, so the fake's UTC weekly
// expansion matches Google's).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCalendarService, seriesEvent, eventIdFor, instanceIdFor, withBackoff, classifyFailure, filterGuests,
  findTeamEdits, GoogleError, httpCalendarClient, httpMeetClient,
} from '../src/cohort/calendar.js';
import { fakeDb } from './fake.js';
import { fakeGoogle } from './cohort-calendar-fake.js';
import '../src/cohort/testkit/shared-hook.js';

// every audit entry goes through events.js buildEvent and is called with { db } (G19, H3)
const { strictEvents } = await import('./cohort-strict-events.js');
const strict = await strictEvents();

const WEEK = 7 * 24 * 3600 * 1000;
const MIN = 60000;
const T0 = Date.parse('2030-01-07T13:30:00Z'); // a made-up first session
const ZONE = 'Asia/Kolkata';
const CAL = 'team-calendar@group.calendar.google.com';
const group = { id: 'g-a', cohortId: 'c-x', name: 'Group A', schedule: { tz: ZONE, durationMin: 90 } };
const sessions = Array.from({ length: 6 }, (_, i) => ({ sessionId: `g-a-s${i + 1}`, startAt: T0 + i * WEEK }));
const fac = { uid: 'f1', email: 'Priya@aisafetyindia.org', name: 'Priya' };
const outsideFac = { uid: 'f2', email: 'nisha@gmail.com', name: 'Nisha' };
const members = [1, 2, 3].map((n) => ({ uid: `m${n}`, email: `m${n}@example.com`, name: `M${n}` }));

function setup({ now = T0 - WEEK, ...more } = {}) {
  const g = fakeGoogle();
  const db = fakeDb();
  const events = [];
  const slept = [];
  let clock = now;
  const svc = createCalendarService({
    db, calendar: g.calendar, meet: g.meet, calendarId: CAL,
    writeEvent: async (tx, e, o) => { assert.ok(tx && typeof tx.set === 'function', 'event written inside the transaction'); strict.writeEvent(tx, e, o); events.push(e); },
    now: () => clock, sleep: async (ms) => slept.push(ms), random: () => 0.5, ...more,
  });
  return { g, db, svc, events, slept, setNow: (t) => (clock = t), state: () => db.data(`cohortCalendar/${group.id}`) };
}
const publish = (svc, extra = {}) => svc.publishSeries({ group, sessions, members, facilitators: [fac], ...extra, ctx: { testMode: false, ...(extra.ctx || {}) } });

// ---------- pure parts ----------

test('series event: weekly COUNT in the group zone, Meet asked for, guest list hidden, Google reminders off', () => {
  const ev = seriesEvent({ eventId: 'abc12', summary: 'G', timeZone: ZONE, firstStartAt: T0, durationMin: 90, count: 6, members, facilitators: [fac] });
  assert.deepEqual(ev.recurrence, ['RRULE:FREQ=WEEKLY;COUNT=6']);
  assert.deepEqual(ev.start, { dateTime: new Date(T0).toISOString(), timeZone: ZONE });
  assert.equal(Date.parse(ev.end.dateTime) - T0, 90 * MIN);
  assert.equal(ev.guestsCanSeeOtherGuests, false);
  assert.equal(ev.guestsCanInviteOthers, false);
  assert.equal(ev.guestsCanModify, false);
  assert.deepEqual(ev.reminders, { useDefault: false, overrides: [] });
  assert.equal(ev.conferenceData.createRequest.conferenceSolutionKey.type, 'hangoutsMeet');
  assert.equal(ev.attendees[0].email, 'priya@aisafetyindia.org');
  assert.equal(ev.attendees[0].displayName, 'Priya (Facilitator)');
  assert.equal(ev.attendees.length, 4);
  assert.throws(() => seriesEvent({ eventId: 'x', timeZone: 'Mars/Base', firstStartAt: T0, durationMin: 90, count: 6 }), /time zone/);
  assert.throws(() => seriesEvent({ eventId: 'x', timeZone: ZONE, firstStartAt: '2030-01-07T13:30', durationMin: 90, count: 6 }), /instant/);
});

test('ids: event id is stable base32hex, instance id is Google\'s <event>_<UTC basic>', () => {
  const a = eventIdFor('c-x', 'g-a');
  assert.equal(a, eventIdFor('c-x', 'g-a'));
  assert.notEqual(a, eventIdFor('c-x', 'g-b'));
  assert.match(a, /^[0-9a-v]{5,1024}$/);
  assert.equal(instanceIdFor('ev1', '2030-01-07T13:30:00.000Z'), 'ev1_20300107T133000Z');
});

test('backoff: quota and 5xx retried with growing waits and Retry-After; sign-in and refusals are not', async () => {
  const waits = [];
  let n = 0;
  const out = await withBackoff(async () => {
    n++;
    if (n === 1) throw new GoogleError('slow down', { status: 429, retryAfterMs: 5000 });
    if (n === 2) throw new GoogleError('quota', { status: 403, reason: 'rateLimitExceeded' });
    if (n === 3) throw new GoogleError('oops', { status: 503 });
    return 'ok';
  }, { sleep: async (ms) => waits.push(ms), random: () => 0.99, baseMs: 100 });
  assert.equal(out, 'ok');
  assert.equal(waits[0], 5000); // Retry-After wins over the jitter
  assert.ok(waits[1] < waits[2] + 1 && waits[2] <= 400);

  let tries = 0;
  await assert.rejects(withBackoff(async () => { tries++; throw new GoogleError('bad token', { status: 401 }); }, { sleep: async () => {} }), (e) => e.retryable === false);
  assert.equal(tries, 1);
  tries = 0;
  await assert.rejects(withBackoff(async () => { tries++; throw new GoogleError('quota', { status: 429 }); }, { attempts: 3, sleep: async () => {} }), (e) => e.retryable === true);
  assert.equal(tries, 3);
  assert.equal(classifyFailure(new GoogleError('x', { status: 401 })), 'googleSignIn');
  assert.equal(classifyFailure(new GoogleError('x', { reason: 'invalid_grant', status: 400 })), 'googleSignIn');
  assert.equal(classifyFailure(new GoogleError('x', { status: 429 })), 'retry');
  assert.equal(classifyFailure(new GoogleError('x', { status: 400, reason: 'invalid' })), 'calendarFailed');
});

test('test mode keeps only team addresses as guests', () => {
  const r = filterGuests([fac, ...members], { testMode: true, teamEmails: ['priya@AISAFETYINDIA.org'] });
  assert.deepEqual(r.keep.map((g) => g.uid), ['f1']);
  assert.deepEqual(r.skipped, ['m1', 'm2', 'm3']);
  assert.equal(filterGuests(members, { testMode: false }).keep.length, 3);
  // a missing testMode is test mode ON
  assert.equal(filterGuests(members, { teamEmails: [] }).keep.length, 0);
});

// ---------- publish (E21) ----------

test('publish writes one series with a Meet link, maps every session to its instance, makes an inside facilitator co-host', async () => {
  const { g, svc, events, state } = setup();
  const out = await publish(svc);
  assert.equal(g.events.size, 1);
  assert.equal(out.meetLink, 'https://meet.google.com/abc-defg-hij');
  assert.equal(out.cohost, 'added');
  assert.equal(out.eventId, eventIdFor('c-x', 'g-a'));
  assert.deepEqual(Object.keys(out.instances), sessions.map((s) => s.sessionId));
  assert.equal(out.instances['g-a-s3'].id, instanceIdFor(out.eventId, T0 + 2 * WEEK));
  const sp = [...g.spaces.values()][0];
  assert.deepEqual([...sp.members.values()].map((m) => [m.email, m.role]), [['priya@aisafetyindia.org', 'COHOST']]);
  assert.equal(sp.config.accessType, 'RESTRICTED'); // no fallback needed
  assert.equal(g.mail.filter((m) => m.kind === 'invite').length, 4);
  const s = state();
  assert.equal(s.timeZone, ZONE);
  assert.equal(s.count, 6);
  assert.equal(/example.com|priya@/i.test(JSON.stringify(s)), false, 'no guest email in our state');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'calendar.write');
  assert.deepEqual(events[0].after.guests, ['f1', 'm1', 'm2', 'm3']);
  assert.equal(JSON.stringify(events).includes('@'), false, 'no email in the event log');
});

test('publish twice (a retry) never makes a second series or a second invite', async () => {
  const { g, svc } = setup();
  await publish(svc);
  const mails = g.mail.length;
  const again = await publish(svc);
  assert.equal(g.events.size, 1);
  assert.equal(g.mail.length, mails);
  assert.equal(again.cohost, 'added');
  assert.equal(g.calls.filter(([m]) => m === 'createMember').length, 1);
});

test('publish after a lost answer: insert gave 409, the series is read back', async () => {
  const { g, svc } = setup();
  await publish(svc);
  const db2 = fakeDb();
  const svc2 = createCalendarService({ db: db2, calendar: g.calendar, meet: g.meet, calendarId: CAL, writeEvent: async () => {}, sleep: async () => {} });
  const out = await publish(svc2);
  assert.equal(out.meetLink, 'https://meet.google.com/abc-defg-hij');
  assert.equal(g.events.size, 1);
});

test('co-host refused for an outside account: TRUSTED access, guest with Facilitator note, cohost fallback', async () => {
  const { g, svc, state } = setup();
  const out = await svc.publishSeries({ group, sessions, members, facilitators: [fac, outsideFac], ctx: { testMode: false } });
  assert.equal(out.cohost, 'fallback');
  const sp = [...g.spaces.values()][0];
  assert.equal(sp.config.accessType, 'TRUSTED');
  const master = g.events.get(out.eventId);
  assert.ok(master.attendees.some((a) => a.email === 'nisha@gmail.com' && a.displayName === 'Nisha (Facilitator)'));
  assert.equal(state().cohosts.f2.status, 'fallback');
  assert.equal(state().cohosts.f1.status, 'added');
});

test('quota during publish is waited out; a dead Google sign-in is not retried', async () => {
  const { g, svc, slept } = setup();
  g.failNext('insertEvent', new GoogleError('quota', { status: 403, reason: 'userRateLimitExceeded' }));
  g.failNext('insertEvent', new GoogleError('quota', { status: 429 }));
  const out = await publish(svc);
  assert.ok(out.eventId);
  assert.equal(slept.length, 2);

  const b = setup();
  b.g.failNext('insertEvent', new GoogleError('expired', { status: 401, reason: 'authError' }));
  await assert.rejects(publish(b.svc), (e) => classifyFailure(e) === 'googleSignIn');
  assert.equal(b.g.events.size, 0);
  assert.equal(b.state(), undefined);
});

test('test mode: only the team is invited; dry run sends nothing and writes nothing', async () => {
  const { g, svc } = setup();
  const out = await publish(svc, { ctx: { testMode: true, teamEmails: ['priya@aisafetyindia.org'] } });
  assert.deepEqual(g.mail.map((m) => m.to), ['priya@aisafetyindia.org']);
  assert.deepEqual(out.skipped, ['m1', 'm2', 'm3']);

  const d = setup();
  const dry = await publish(d.svc, { ctx: { dryRun: true } });
  assert.equal(d.g.calls.length, 0);
  assert.equal(d.g.mail.length, 0);
  assert.equal(d.state(), undefined);
  assert.equal(d.events.length, 0);
  assert.ok(dry.plan.some((p) => p.call === 'calendar.insertEvent' && p.guests === 4));
});

// ---------- one instance ----------

test('move one instance: only that instance changes, guests get an update, versions are idempotent', async () => {
  const { g, svc, state, events } = setup();
  const out = await publish(svc);
  const newStart = T0 + 2 * WEEK + 24 * 60 * MIN;
  const r = await svc.moveInstance({ groupId: 'g-a', sessionId: 'g-a-s3', version: 2, startAt: newStart });
  assert.equal(r.changed, true);
  const inst = g.instances(out.eventId);
  assert.equal(Date.parse(inst[2].start.dateTime), newStart);
  assert.equal(Date.parse(inst[2].end.dateTime), newStart + 90 * MIN);
  assert.equal(inst[2].start.timeZone, ZONE);
  assert.equal(Date.parse(inst[3].start.dateTime), T0 + 3 * WEEK);
  assert.equal(g.mail.filter((m) => m.kind === 'update').length, 4);
  assert.equal(state().instances['g-a-s3'].version, 2);
  assert.equal(events.at(-1).after.op, 'move');

  const calls = g.calls.length;
  assert.deepEqual(await svc.moveInstance({ groupId: 'g-a', sessionId: 'g-a-s3', version: 2, startAt: newStart }), { changed: false, reason: 'stale', version: 2 });
  assert.equal((await svc.moveInstance({ groupId: 'g-a', sessionId: 'g-a-s3', version: 1, startAt: T0 })).changed, false);
  assert.equal(g.calls.length, calls, 'a repeat or stale version calls Google not at all');
});

test('a started instance never moves', async () => {
  const { svc, setNow } = setup();
  await publish(svc);
  setNow(T0 + 5 * MIN);
  const r = await svc.moveInstance({ groupId: 'g-a', sessionId: 'g-a-s1', version: 2, startAt: T0 + 60 * MIN });
  assert.deepEqual(r, { changed: false, reason: 'started', version: 1 });
});

test('skip a week: that instance cancelled, the series one week longer, session count kept', async () => {
  const { g, svc, state } = setup();
  const out = await publish(svc);
  await svc.cancelInstance({ groupId: 'g-a', sessionId: 'g-a-s4' });
  assert.equal(g.instances(out.eventId)[3].status, 'cancelled');
  assert.equal(g.mail.filter((m) => m.kind === 'cancelled').length, 4);
  const ext = await svc.extendSeries({ groupId: 'g-a', sessionId: 'g-a-s4b' });
  assert.equal(ext.instance.startAt, T0 + 6 * WEEK);
  assert.equal(g.instances(out.eventId).length, 7);
  assert.equal(state().count, 7);
  assert.equal(state().instances['g-a-s4'].cancelled, true);
  assert.equal((await svc.cancelInstance({ groupId: 'g-a', sessionId: 'g-a-s4' })).changed, false);
  assert.equal((await svc.extendSeries({ groupId: 'g-a', sessionId: 'g-a-s4b' })).changed, false);
});

test('add a session: one more event with the same guests and the same Meet link', async () => {
  const { g, svc, state } = setup();
  const out = await publish(svc);
  const at = T0 + 6 * WEEK + 2 * 24 * 60 * MIN;
  const r = await svc.addSession({ groupId: 'g-a', sessionId: 'g-a-s7', startAt: at });
  const ev = g.events.get(r.instance.id);
  assert.equal(ev.hangoutLink, out.meetLink);
  assert.equal(ev.attendees.length, 4);
  assert.equal(ev.guestsCanSeeOtherGuests, false);
  assert.equal(Date.parse(ev.start.dateTime), at);
  assert.equal(state().instances['g-a-s7'].startAt, at);
  assert.equal((await svc.addSession({ groupId: 'g-a', sessionId: 'g-a-s7', startAt: at })).changed, false);
});

// ---------- guests ----------

test('one-week visitor: added to the host instance only, removed from their own instance only', async () => {
  const { g, svc } = setup();
  const out = await publish(svc);
  const visitor = { uid: 'v1', email: 'v1@example.com' };
  await svc.addInstanceGuest({ ctx: { testMode: false }, groupId: 'g-a', sessionId: 'g-a-s2', guest: visitor, role: 'visitor' });
  const inst = g.instances(out.eventId);
  assert.ok(inst[1].attendees.some((a) => a.email === 'v1@example.com'));
  assert.ok(!inst[2].attendees.some((a) => a.email === 'v1@example.com'));
  assert.ok(!g.events.get(out.eventId).attendees.some((a) => a.email === 'v1@example.com'));
  assert.deepEqual(g.mail.filter((m) => m.to === 'v1@example.com').map((m) => m.kind), ['invite']);
  assert.equal((await svc.addInstanceGuest({ ctx: { testMode: false }, groupId: 'g-a', sessionId: 'g-a-s2', guest: visitor })).changed, false);

  await svc.removeInstanceGuest({ ctx: { testMode: false }, groupId: 'g-a', sessionId: 'g-a-s2', guest: members[0] });
  const after = g.instances(out.eventId);
  assert.ok(!after[1].attendees.some((a) => a.email === 'm1@example.com'));
  assert.ok(after[2].attendees.some((a) => a.email === 'm1@example.com'));
});

test('substitute: guest and co-host for the covered instances, co-host kept until the last one, then removed', async () => {
  const { g, svc, state } = setup();
  const out = await publish(svc);
  const sub = { uid: 's1', email: 'omar@aisafetyindia.org', name: 'Omar' };
  const a = await svc.addInstanceGuest({ ctx: { testMode: false }, groupId: 'g-a', sessionId: 'g-a-s4', guest: sub, role: 'facilitator' });
  await svc.addInstanceGuest({ ctx: { testMode: false }, groupId: 'g-a', sessionId: 'g-a-s5', guest: sub, role: 'facilitator' });
  assert.equal(a.cohost, 'added');
  assert.deepEqual(state().cohosts.s1.sessions, ['g-a-s4', 'g-a-s5']);
  assert.equal(state().cohost, 'added', 'a substitute does not change the group status');
  const sp = [...g.spaces.values()][0];
  assert.equal(sp.members.size, 2);
  assert.ok(g.instances(out.eventId)[3].attendees.some((x) => x.displayName === 'Omar (Facilitator)'));

  await svc.removeInstanceGuest({ ctx: { testMode: false }, groupId: 'g-a', sessionId: 'g-a-s4', guest: sub });
  assert.equal(sp.members.size, 2, 'still covers session 5');
  await svc.removeInstanceGuest({ ctx: { testMode: false }, groupId: 'g-a', sessionId: 'g-a-s5', guest: sub });
  assert.equal(sp.members.size, 1);
  assert.equal(state().cohosts.s1, undefined);
  assert.equal(state().cohosts.f1.status, 'added', 'the regular facilitator keeps co-host');
});

test('series guest before anything started: one change on the series, one invite', async () => {
  const { g, svc } = setup();
  const out = await publish(svc);
  const late = { uid: 'm9', email: 'm9@example.com' };
  const r = await svc.addSeriesGuest({ ctx: { testMode: false }, groupId: 'g-a', guest: late, fromAt: T0 - 1 });
  assert.equal(r.changed, 1);
  assert.ok(g.instances(out.eventId).every((i) => i.attendees.some((a) => a.email === 'm9@example.com')));
  assert.equal(g.mail.filter((m) => m.to === 'm9@example.com').length, 1);
});

test('series guest after the course started: past instances untouched, the rest changed one by one', async () => {
  const { g, svc, setNow } = setup();
  const out = await publish(svc);
  setNow(T0 + 2 * WEEK + 3 * 60 * MIN); // sessions 1 to 3 have started
  const r = await svc.removeSeriesGuest({ ctx: { testMode: false }, groupId: 'g-a', guest: members[1] });
  assert.equal(r.changed, 3);
  const inst = g.instances(out.eventId);
  const has = (i) => i.attendees.some((a) => a.email === 'm2@example.com');
  assert.deepEqual(inst.map(has), [true, true, true, false, false, false]);
  assert.equal(g.mail.filter((m) => m.to === 'm2@example.com' && m.kind === 'cancelled').length, 3);
  assert.equal((await svc.removeSeriesGuest({ ctx: { testMode: false }, groupId: 'g-a', guest: members[1] })).changed, 0, 'idempotent');

  const late = { uid: 'm9', email: 'm9@example.com' };
  await svc.addSeriesGuest({ ctx: { testMode: false }, groupId: 'g-a', guest: late, fromAt: T0 + 3 * WEEK });
  assert.deepEqual(g.instances(out.eventId).map((i) => i.attendees.some((a) => a.email === 'm9@example.com')), [false, false, false, true, true, true]);
});

test('a facilitator ended mid-course loses guest and co-host on the rest', async () => {
  const { g, svc, setNow, state } = setup();
  await publish(svc);
  setNow(T0 + WEEK + MIN);
  await svc.removeSeriesGuest({ ctx: { testMode: false }, groupId: 'g-a', guest: fac });
  assert.equal([...g.spaces.values()][0].members.size, 0);
  assert.equal(state().cohosts.f1, undefined);
  assert.equal(state().cohost, 'pending');
});

test('addCohost alone, and a quota error on Meet is retried, not treated as a refusal', async () => {
  const { g, svc, state } = setup();
  await svc.publishSeries({ group, sessions, members, facilitators: [], ctx: { testMode: false } });
  assert.equal(state().cohost, 'pending');
  g.failNext('createMember', new GoogleError('quota', { status: 429 }));
  const r = await svc.addCohost({ ctx: { testMode: false }, groupId: 'g-a', guest: fac });
  assert.equal(r.status, 'added');
  assert.equal(r.cohost, 'added');
  const r2 = await svc.addCohost({ ctx: { testMode: false }, groupId: 'g-a', guest: outsideFac });
  assert.equal(r2.status, 'fallback');
  assert.equal(state().cohost, 'fallback');
  assert.equal([...g.spaces.values()][0].config.accessType, 'TRUSTED');
  await svc.removeCohost({ groupId: 'g-a', guest: outsideFac });
  assert.equal(state().cohost, 'added');
});

test('calls before a series exists fail clearly', async () => {
  const { svc } = setup();
  await assert.rejects(svc.moveInstance({ groupId: 'nope', sessionId: 'x', version: 2, startAt: T0 }), (e) => e.reason === 'noSeries');
});

// ---------- calendar sync read side (E36) ----------

test('team edits on the AISIN calendar are found: moved, deleted, restored', async () => {
  const { g, svc } = setup();
  const out = await publish(svc);
  await svc.cancelInstance({ groupId: 'g-a', sessionId: 'g-a-s6' });
  const id2 = out.instances['g-a-s2'].id, id4 = out.instances['g-a-s4'].id, id6 = out.instances['g-a-s6'].id;
  const moved = T0 + WEEK + 30 * MIN;
  g.teamEdit(id2, { start: { dateTime: new Date(moved).toISOString(), timeZone: ZONE } });
  g.teamEdit(id4, { status: 'cancelled' });
  g.teamEdit(id6, { status: 'confirmed' });
  const ours = sessions.map((s) => ({ sessionId: s.sessionId, startAt: s.startAt, cancelled: s.sessionId === 'g-a-s6' }));
  const edits = await svc.teamEdits({ groupId: 'g-a', ours, editors: { [id2]: 'neha@aisafetyindia.org' } });
  assert.deepEqual(edits.map((e) => [e.sessionId, e.kind]), [['g-a-s2', 'moved'], ['g-a-s4', 'deleted'], ['g-a-s6', 'restored']]);
  assert.equal(edits[0].startAt, moved);
  assert.equal(edits[0].editor, 'neha@aisafetyindia.org');
  assert.deepEqual(findTeamEdits([], [], {}), []);
});

// ---------- real clients, with a fake fetch ----------

test('http clients: right URLs, bearer token, errors carry status, reason and Retry-After', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([init.method, url, init.headers.Authorization, init.body && JSON.parse(init.body)]);
    if (url.includes('/instances')) return { ok: false, status: 403, text: async () => JSON.stringify({ error: { message: 'Rate', errors: [{ reason: 'rateLimitExceeded' }] } }), headers: { get: () => '7' } };
    return { ok: true, status: 200, text: async () => '{"id":"e1"}', headers: { get: () => null } };
  };
  const cal = httpCalendarClient({ getAccessToken: async () => 'tok', fetchImpl });
  await cal.insertEvent({ calendarId: CAL, event: { id: 'e1' } });
  assert.equal(seen[0][0], 'POST');
  assert.equal(seen[0][1], `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CAL)}/events?conferenceDataVersion=1&sendUpdates=all`);
  assert.equal(seen[0][2], 'Bearer tok');
  await assert.rejects(cal.listInstances({ calendarId: CAL, eventId: 'e1' }), (e) => e.status === 403 && e.reason === 'rateLimitExceeded' && e.retryAfterMs === 7000);
  const meet = httpMeetClient({ getAccessToken: async () => 'tok', fetchImpl });
  await meet.createMember({ space: 'spaces/x1', email: 'a@b.org', role: 'COHOST' });
  assert.deepEqual(seen.at(-1).slice(0, 2), ['POST', 'https://meet.googleapis.com/v2beta/spaces/x1/members']);
  assert.deepEqual(seen.at(-1)[3], { email: 'a@b.org', role: 'COHOST' });
  await meet.patchSpace({ name: 'spaces/x1', config: { accessType: 'TRUSTED' }, updateMask: 'config.accessType' });
  assert.equal(seen.at(-1)[1], 'https://meet.googleapis.com/v2/spaces/x1?updateMask=config.accessType');
  const broken = httpCalendarClient({ getAccessToken: async () => { throw new Error('invalid_grant'); }, fetchImpl });
  await assert.rejects(broken.getEvent({ calendarId: CAL, eventId: 'e1' }), (e) => classifyFailure(e) === 'googleSignIn');
});

test('no em or en dashes in the calendar files', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['../src/cohort/calendar.js', './cohort-calendar-fake.js', './cohort-calendar.test.js']) {
    const text = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.equal(new RegExp(String.fromCharCode(0x5b, 0x2014, 0x2013, 0x5d)).test(text), false, f);
  }
});

// ---------- G19 fixes ----------

test('G19 H3: every calendar audit entry has the cohort, a top level object and a known actor', async () => {
  const { svc, events, state } = setup();
  await publish(svc);
  await svc.moveInstance({ groupId: 'g-a', sessionId: 'g-a-s3', version: 2, startAt: T0 + 2 * WEEK + 60 * MIN });
  await svc.cancelInstance({ groupId: 'g-a', sessionId: 'g-a-s4' });
  assert.ok(state().instances, 'the state was written: the commit did not abort');
  assert.ok(events.length >= 3);
  assert.ok(events.every((e) => e.cohortId === 'c-x' && /^(groups|sessions)\/[A-Za-z0-9_-]+$/.test(e.object)));
  assert.equal(events[0].actor, 'system');
  assert.equal(events.at(-1).after.groupId, 'g-a');
});

test('G19 M2: two moves at once never leave the older version stored, and Google ends on the newer time', async () => {
  const { g, svc, state } = setup();
  const out = await publish(svc);
  const v2 = T0 + 2 * WEEK + 60 * MIN;
  const v3 = T0 + 2 * WEEK + 120 * MIN;
  const real = g.calendar.patchEvent.bind(g.calendar);
  let release;
  const gate = new Promise((r) => (release = r));
  g.calendar.patchEvent = async (a) => {
    const r = await real(a);
    // the v2 PATCH reaches Google first but its commit waits until v3 is stored
    if (Date.parse(a.patch?.start?.dateTime) === v2) await gate;
    return r;
  };
  const p2 = svc.moveInstance({ groupId: 'g-a', sessionId: 'g-a-s3', version: 2, startAt: v2 });
  await new Promise((r) => setImmediate(r));
  const r3 = await svc.moveInstance({ groupId: 'g-a', sessionId: 'g-a-s3', version: 3, startAt: v3 });
  release();
  const r2 = await p2;
  assert.equal(r3.changed, true);
  assert.equal(r2.changed, false);
  assert.equal(state().instances['g-a-s3'].version, 3);
  assert.equal(state().instances['g-a-s3'].startAt, v3);
  assert.equal(Date.parse(g.instances(out.eventId)[2].start.dateTime), v3);
});
