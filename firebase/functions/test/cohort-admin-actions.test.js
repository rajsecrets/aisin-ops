// node --test test/cohort-admin-actions.test.js   Admin People and Sessions actions (src/cohort/admin-actions.js, G21),
// offline: the test kit's in-memory Firestore, the strict writeEvent fake, a fake runner, calendar, attendance and
// undo. No emulator, no network. Needs firebase/functions/shared (node tools/bundle-shared.mjs), as every functions test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from '../src/cohort/testkit/memdb.js';
import { strictEvents } from './cohort-strict-events.js';
import { createJobRunner } from '../src/cohort/jobs.js';
import { getSetting } from '../shared/settings.js';
import {
  createAdminActions,
  weekRange,
  typoSuggestion,
  mailBlocked,
  windowOpenNow,
  clashes,
  facilitatorIdFor,
  parseEmail,
  JOBS,
  UNDO_KINDS,
  AdminActionError,
} from '../src/cohort/admin-actions.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const HOME = 'Asia/Kolkata';
const NOW = Date.UTC(2026, 11, 1, 15, 0); // Tue 1 Dec 2026, 20:30 IST
const C = 'c1';
const at = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h, m));

const ADMIN = { uid: 'admin1', token: { email_verified: true, email: 'owner@aisafetyindia.org' } };
const OP = (powers, extra = {}) => ({ uid: 'op1', token: { email_verified: true, email: 'op@example.org', firebase: { sign_in_second_factor: 'totp' } }, _powers: powers, ...extra });
const NO2STEP = { uid: 'op1', token: { email_verified: true, email: 'op@example.org', firebase: {} } };

function session(id, groupId, number, start, extra = {}) {
  return { cohortId: C, groupId, trackId: 'technical', number, startsAt: start, durationMin: 90, status: 'Scheduled', version: 1, checkInDeadlineAt: new Date(start.getTime() + 30 * HOUR), createdAt: at(1, 0), updatedAt: at(1, 0), ...extra };
}
const member = (uid, extra = {}) => ({ cohortId: C, uid, role: 'participant', trackId: 'technical', status: 'OnTrack', groupId: 'g1', tz: HOME, createdAt: at(1, 0), updatedAt: at(1, 0), ...extra });

function seed(extra = {}) {
  return {
    'settings/org': { homeZone: HOME },
    [`cohorts/${C}`]: { name: 'Cohort 3', tracks: [{ id: 'technical', name: 'Technical AI Safety' }, { id: 'governance', name: 'AI Governance' }], accessEndsAt: at(1, 0).getTime() + 120 * DAY },
    'staff/op1': { role: 'operator', email: 'op@example.org', powers: { [C]: ['sessions', 'emails', 'people'] } },
    'staff/op2': { role: 'operator', email: 'op2@example.org', powers: { [C]: ['attendance'] } },
    'groups/g1': { cohortId: C, trackId: 'technical', name: 'Group A', status: 'Running', facilitatorUids: ['f1'], memberUids: ['p1', 'p2', 'p3', 'p4', 'p5'], capacity: 8, schedule: { weekday: 2, startLocal: '20:00', tz: HOME, durationMin: 90 } },
    'groups/g2': { cohortId: C, trackId: 'technical', name: 'Group B', status: 'Running', facilitatorUids: ['f1'], memberUids: ['p6'], capacity: 8, schedule: { weekday: 3, startLocal: '20:00', tz: HOME, durationMin: 90 } },
    // g1: Tuesdays 14:30 UTC (20:00 IST); session 1 is live now
    'sessions/g1-s1': session('g1-s1', 'g1', 1, at(1, 14, 30), { status: 'Live' }),
    'sessions/g1-s2': session('g1-s2', 'g1', 2, at(8, 14, 30)),
    'sessions/g1-s3': session('g1-s3', 'g1', 3, at(15, 14, 30)),
    'sessions/g1-s4': session('g1-s4', 'g1', 4, at(22, 14, 30)),
    // g2: Wednesdays, same facilitator
    'sessions/g2-s1': session('g2-s1', 'g2', 1, at(2, 14, 30), { trackId: 'technical' }),
    'sessions/g2-s2': session('g2-s2', 'g2', 2, at(9, 14, 30)),
    'sessions/g2-s3': session('g2-s3', 'g2', 3, at(16, 14, 30)),
    ...Object.fromEntries(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((u) => [`members/${C}_${u}`, member(u, u === 'p6' ? { groupId: 'g2' } : {})])),
    [`members/${C}_f1`]: member('f1', { role: 'facilitator', status: 'Assigned' }),
    ...Object.fromEntries(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'f1'].map((u) => [`users/${u}`, { name: u }])),
    ...extra,
  };
}

async function kit({ seedExtra = {}, withUndo = false, cohortPatch = null } = {}) {
  const s = seed(seedExtra);
  if (cohortPatch) s[`cohorts/${C}`] = { ...s[`cohorts/${C}`], ...cohortPatch };
  const db = memDb({ seed: s, now: () => NOW });
  const strict = await strictEvents();
  const calls = { schedule: [], windows: [], moved: [], cal: [], holds: [] };
  const runner = { schedule: async (i) => calls.schedule.push(i) };
  const attendance = { scheduleWindow: async ({ sessionId }) => calls.windows.push(sessionId) };
  const calendar = {
    moveInstance: async (a) => (calls.cal.push(['move', a]), { changed: true }),
    addSession: async (a) => (calls.cal.push(['add', a]), { changed: true }),
  };
  const undo = withUndo ? { hold: async (h) => (calls.holds.push(h), { holdId: 'u1', status: 'held', seconds: 10 }) } : undefined;
  const users = { 'new@gmail.com': { uid: 'nf1', emailVerified: true }, 'op@example.org': { uid: 'op1', emailVerified: true } };
  const authAdmin = { getUserByEmail: async (e) => { if (users[e]) return users[e]; throw Object.assign(new Error('no'), { code: 'auth/user-not-found' }); } };
  const aa = createAdminActions({ db, writeEvent: strict.writeEvent, isAdmin: async (a) => a?.uid === 'admin1', now: () => NOW, runner, attendance, calendar, undo, authAdmin, onSessionMoved: async ({ sessionId }) => calls.moved.push(sessionId), logger: { warn() {} } });
  return { db, aa, strict, calls };
}

const rejects = (p, reason) => assert.rejects(p, (e) => e instanceof AdminActionError && e.reason === reason);
const outbox = (db) => db.paths('outbox').map((p) => db.data(p));

// ---------- pure helpers ----------

test('weekRange gives the home zone Monday to Monday around any date', () => {
  const w = weekRange('2026-12-17', HOME);
  assert.equal(w.monday, '2026-12-14');
  assert.equal(w.start, Date.UTC(2026, 11, 13, 18, 30));
  assert.equal(w.end - w.start, 7 * DAY);
  assert.equal(weekRange('2026-12-14', HOME).monday, '2026-12-14');
  assert.equal(weekRange('2026-12-20', HOME).monday, '2026-12-14');
  assert.equal(weekRange('17 Dec', HOME), null);
});

test('typoSuggestion catches near misses of common domains (G-F1)', () => {
  assert.equal(typoSuggestion('arvind@gmial.com'), 'gmail.com');
  assert.equal(typoSuggestion('arvind@outlok.com'), 'outlook.com');
  assert.equal(typoSuggestion('arvind@example.con'), 'example.com');
  assert.equal(typoSuggestion('arvind@gmail.com'), null);
  assert.equal(typoSuggestion('arvind@iitb.ac.in'), null);
});

test('mailBlocked: the later of the account switch and the unsubscribe link wins; bounces stop mail', () => {
  assert.equal(mailBlocked({}, null), false);
  assert.equal(mailBlocked({ emailOptOut: true }, null), true);
  assert.equal(mailBlocked({}, { optOut: true, at: 5 }), true);
  assert.equal(mailBlocked({ emailOptOut: false, emailOptOutAt: 10 }, { optOut: true, at: 5 }), false);
  assert.equal(mailBlocked({ emailOptOut: false, emailOptOutAt: 1 }, { optOut: true, at: 5 }), true);
  assert.equal(mailBlocked({ emailStatus: 'hardBounce' }, null), true);
});

test('windowOpenNow: the T24 window wins, else start to start + W', () => {
  const s = { status: 'Live', startsAt: new Date(NOW - HOUR) };
  assert.equal(windowOpenNow({ session: s, win: null, windowHours: 6, now: NOW }), true);
  assert.equal(windowOpenNow({ session: s, win: null, windowHours: 6, now: NOW + 6 * HOUR }), false);
  assert.equal(windowOpenNow({ session: s, win: { state: 'Closed', closesAt: NOW + HOUR }, windowHours: 6, now: NOW }), false);
  assert.equal(windowOpenNow({ session: s, win: { state: 'Open', closesAt: NOW - 1, extendedUntil: NOW + HOUR }, windowHours: 6, now: NOW }), true);
  assert.equal(windowOpenNow({ session: { ...s, status: 'Cancelled' }, win: null, windowHours: 6, now: NOW }), false);
  assert.equal(windowOpenNow({ session: { ...s, startsAt: new Date(NOW + HOUR) }, win: null, windowHours: 6, now: NOW }), false);
});

test('clashes finds the same group and a shared facilitator, not strangers', () => {
  const fac = new Map([['a', ['f1']], ['b', ['f1']], ['c', ['f9']]]);
  const others = [{ id: 'b1', groupId: 'b', start: 0, minutes: 60 }, { id: 'c1', groupId: 'c', start: 0, minutes: 60 }, { id: 'a2', groupId: 'a', start: 30 * 60000, minutes: 60 }];
  const found = clashes([{ id: 'a1', groupId: 'a', start: 10 * 60000, minutes: 60 }], others, fac);
  assert.deepEqual(found.map((x) => [x.with, x.why]), [['b1', 'facilitator'], ['a2', 'sameGroup']]);
});

test('parseEmail refuses bad shapes with plain reasons', () => {
  const ok = { cohortId: C, uids: ['p1'], subject: 'Hello all', body: 'A short note to the group.', requestId: 'req_12345678' };
  assert.equal(parseEmail(ok).subject, 'Hello all');
  assert.throws(() => parseEmail({ ...ok, uids: [] }), (e) => e.reason === 'noRecipients');
  assert.throws(() => parseEmail({ ...ok, uids: Array.from({ length: 101 }, (_, i) => `u${i}`) }), (e) => e.reason === 'tooMany');
  assert.throws(() => parseEmail({ ...ok, subject: 'Hi' }), (e) => e.reason === 'badSubject');
  assert.throws(() => parseEmail({ ...ok, body: 'short' }), (e) => e.reason === 'badBody');
  assert.throws(() => parseEmail({ ...ok, requestId: 'x' }), (e) => e.reason === 'badRequest');
});

// ---------- who may ----------

test('powers: signed in, verified, 2-step, the power in this cohort, access not ended', async () => {
  const { aa } = await kit();
  const d = { cohortId: C, sessionId: 'g1-s1' };
  await rejects(aa.remindFeedback(null, d), 'signIn');
  await rejects(aa.remindFeedback({ uid: 'x', token: { email_verified: false } }, d), 'unverified');
  await rejects(aa.remindFeedback({ uid: 'stranger', token: { email_verified: true } }, d), 'notTeam');
  await rejects(aa.remindFeedback(NO2STEP, d), 'twoStep');
  // op2 holds attendance only: enough for a reminder, not for an email
  const op2 = { uid: 'op2', token: { email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
  assert.equal((await aa.remindFeedback(op2, d)).state, 'sent');
  await rejects(aa.emailSelected(op2, { cohortId: C, uids: ['p1'], subject: 'Hello all', body: 'A short note to the group.', requestId: 'req_12345678' }), 'noPower');
  const ended = await kit({ cohortPatch: { accessEndsAt: NOW - 1 } });
  await rejects(ended.aa.remindFeedback(OP(), d), 'accessEnded');
});

// ---------- remindFeedback ----------

test('remindFeedback reminds only expected senders who have not sent, once per version', async () => {
  const { aa, db, strict } = await kit({
    seedExtra: {
      [`answers/g1-s1_p1`]: { uid: 'p1', sessionId: 'g1-s1', receivedAt: at(1, 15), void: false },
      [`answers/g1-s1_p2`]: { uid: 'p2', sessionId: 'g1-s1', receivedAt: at(1, 15), void: true }, // void: still owes it
      [`visits/g1-s1_p3`]: { hostSessionId: 'g9-s1', state: 'Booked' }, // away visiting
      [`members/${C}_p4`]: member('p4', { status: 'Removed' }),
      [`members/${C}_p5`]: member('p5', { notHeldForThem: [1], tz: 'Europe/London' }),
    },
  });
  const r = await aa.remindFeedback(ADMIN, { cohortId: C, sessionId: 'g1-s1' });
  assert.equal(r.state, 'sent');
  assert.equal(r.sent, 1);
  const rows = outbox(db);
  assert.deepEqual(rows.map((x) => x.toPersonId), ['p2']);
  assert.equal(rows[0].templateKey, 'feedbackReminder');
  assert.equal(rows[0].testMode, true, 'test mode is on when the cohort never set it');
  assert.equal(rows[0].zoneUsed, HOME);
  assert.match(rows[0].data.formPath, /^\/account\/feedback\?session=g1-s1$/);
  assert.equal(strict.seen.at(-1).type, 'session.feedbackRemind');
  assert.equal(strict.seen.at(-1).cohortId, C);
  const again = await aa.remindFeedback(ADMIN, { cohortId: C, sessionId: 'g1-s1' });
  assert.equal(again.state, 'already');
  assert.equal(outbox(db).length, 1);
});

test('remindFeedback refuses when the window is not open, or the session is in another cohort', async () => {
  const { aa } = await kit({ seedExtra: { 'windows/g1-s1': { state: 'Closed', closesAt: at(1, 20) } } });
  await rejects(aa.remindFeedback(ADMIN, { cohortId: C, sessionId: 'g1-s1' }), 'windowClosed');
  await rejects(aa.remindFeedback(ADMIN, { cohortId: C, sessionId: 'g1-s2' }), 'windowClosed');
  await rejects(aa.remindFeedback(ADMIN, { cohortId: C, sessionId: 'nope' }), 'noSession');
});

test('remindFeedback goes through the undo hold when T16 is wired, and the executor sends', async () => {
  const { aa, db, calls } = await kit({ withUndo: true });
  const r = await aa.remindFeedback(OP(), { cohortId: C, sessionId: 'g1-s1' });
  assert.equal(r.state, 'held');
  assert.equal(outbox(db).length, 0);
  const h = calls.holds[0];
  assert.equal(h.kind, UNDO_KINDS.remind);
  const out = await aa.executors[h.kind]({ payload: h.payload, actor: h.actor });
  assert.equal(out.state, 'sent');
  assert.equal(outbox(db).length, 5);
});

// ---------- emailSelected ----------

const mail = (extra = {}) => ({ cohortId: C, uids: ['p1', 'p2'], subject: 'Reading for this week', body: 'Please read chapter 2 before Tuesday.', requestId: 'req_abcdefgh', ...extra });

test('emailSelected sends to chosen cohort people, skips opt-outs, and is idempotent by requestId', async () => {
  const { aa, db, strict } = await kit({ seedExtra: { 'optouts/p2': { optOut: true, at: at(1, 0) } } });
  const r = await aa.emailSelected(OP(), mail());
  assert.deepEqual([r.state, r.sent, r.skipped], ['sent', 1, 1]);
  const rows = outbox(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].templateKey, 'teamNote');
  assert.equal(rows[0].data.subject, 'Reading for this week');
  assert.equal(rows[0].testMode, true);
  const ev = strict.seen.at(-1);
  assert.deepEqual([ev.type, ev.cohortId, ev.actor.power], ['email.teamSent', C, 'emails']);
  assert.equal((await aa.emailSelected(OP(), mail())).state, 'already');
  assert.equal(outbox(db).length, 1);
});

test('emailSelected refuses anyone outside the cohort and honours test mode off', async () => {
  const { aa, db } = await kit({ cohortPatch: { testMode: false } });
  await assert.rejects(aa.emailSelected(OP(), mail({ uids: ['p1', 'outsider'] })), (e) => e.reason === 'notInCohort' && e.problems[0].uid === 'outsider');
  assert.equal(outbox(db).length, 0);
  await aa.emailSelected(OP(), mail({ uids: ['p1'] }));
  assert.equal(outbox(db)[0].testMode, false);
});

// ---------- addFacilitator ----------

const fac = (extra = {}) => ({ cohortId: C, email: 'Arvind@Gmial.com', name: 'Arvind Rao', trackId: 'technical', ...extra });

test('addFacilitator checks the spelling first and writes nothing until confirmed', async () => {
  const { aa, db } = await kit();
  const r = await aa.addFacilitator(OP(), fac());
  assert.deepEqual(r, { state: 'checkSpelling', suggestion: 'arvind@gmail.com' });
  assert.equal(db.paths('facilitators').length, 0);
  const ok = await aa.addFacilitator(OP(), fac({ confirmSpelling: true }));
  assert.equal(ok.state, 'added');
  assert.equal(ok.account, false);
  const rec = db.data(`facilitators/${facilitatorIdFor(C, null, 'arvind@gmial.com')}`);
  assert.deepEqual([rec.state, rec.invitedEmail, rec.personId], ['Invited', 'arvind@gmial.com', null]);
  const row = outbox(db)[0];
  assert.deepEqual([row.templateKey, row.toEmail, row.testMode], ['facilitatorInvite', 'arvind@gmial.com', true]);
  assert.equal((await aa.addFacilitator(OP(), fac({ confirmSpelling: true }))).state, 'already');
  assert.equal(outbox(db).length, 1);
});

test('addFacilitator binds a verified account, makes the member record, and refuses participants and self', async () => {
  const { aa, db } = await kit({ seedExtra: { 'users/nf1': { name: 'New' } } });
  const r = await aa.addFacilitator(ADMIN, fac({ email: 'new@gmail.com' }));
  assert.equal(r.account, true);
  assert.equal(db.data(`members/${C}_nf1`).status, 'Invited');
  assert.equal(db.data(`facilitators/${C}_nf1`).personId, 'nf1');
  await rejects(aa.addFacilitator(OP(), fac({ email: 'op@example.org' })), 'self');
  const k2 = await kit({ seedExtra: { [`members/${C}_nf1`]: member('nf1') } });
  await rejects(k2.aa.addFacilitator(ADMIN, fac({ email: 'new@gmail.com' })), 'participantHere');
  await rejects(k2.aa.addFacilitator(ADMIN, fac({ email: 'new@gmail.com', trackId: 'nope' })), 'noTrack');
});

test('addFacilitator follows auto.facilitatorDetails: Ask me first waits, Off sends nothing', async () => {
  const ask = await kit({ cohortPatch: { settings: { automations: { 'auto.facilitatorDetails': 'AskFirst' } } } });
  const r = await ask.aa.addFacilitator(ADMIN, fac({ email: 'x@example.org' }));
  assert.equal(r.invite, 'waiting');
  assert.equal(outbox(ask.db).length, 0);
  const a = ask.db.data(`approvals/facilitatorInvite_${r.facilitatorId}`);
  assert.deepEqual([a.state, a.powerNeeded], ['Waiting', 'people']);
  const off = await kit({ cohortPatch: { settings: { automations: { 'auto.facilitatorDetails': 'Off' } } } });
  const o = await off.aa.addFacilitator(ADMIN, fac({ email: 'x@example.org' }));
  assert.equal(o.invite, 'off');
  assert.equal(outbox(off.db).length, 0);
  assert.equal(off.db.paths('approvals').length, 0);
});

// ---------- skipWeek ----------

test('skipWeek preview shows what moves and changes nothing', async () => {
  const { aa, db } = await kit();
  const p = await aa.skipWeek(ADMIN, { cohortId: C, weekOf: '2026-12-16', groupId: 'g1', preview: true });
  assert.equal(p.state, 'preview');
  assert.deepEqual(p.groups[0].sessions.map((s) => s.sessionId), ['g1-s3', 'g1-s4']);
  assert.equal(p.groups[0].sessions[0].to - p.groups[0].sessions[0].from, 7 * DAY);
  assert.equal(db.data('sessions/g1-s3').version, 1);
});

test('skipWeek for all moves every group from that week on by one week, with windows, job and events', async () => {
  const { aa, db, strict, calls } = await kit();
  const r = await aa.skipWeek(OP(), { cohortId: C, weekOf: '2026-12-14', reason: 'Holiday week' });
  assert.equal(r.state, 'done');
  assert.deepEqual(r.groups.map((g) => [g.groupId, g.sessions]), [['g1', 2], ['g2', 1]]);
  const s3 = db.data('sessions/g1-s3');
  assert.equal(s3.startsAt.getTime(), at(22, 14, 30).getTime());
  assert.equal(s3.version, 2);
  assert.equal(s3.movedFrom.getTime(), at(15, 14, 30).getTime());
  assert.equal(db.data('sessions/g1-s4').startsAt.getTime(), at(29, 14, 30).getTime());
  assert.equal(db.data('sessions/g1-s2').version, 1, 'the week before is left alone');
  assert.deepEqual(calls.windows.sort(), ['g1-s3', 'g1-s4', 'g2-s3']);
  assert.deepEqual(calls.moved.sort(), ['g1-s3', 'g1-s4', 'g2-s3']);
  assert.deepEqual(calls.schedule.map((j) => [j.job, j.objectRef, j.version]), [[JOBS.skip, `sessionSkips/${C}_g1_2026-12-14`, 0], [JOBS.skip, `sessionSkips/${C}_g2_2026-12-14`, 0]]);
  const evs = strict.seen.filter((e) => e.type === 'session.skipWeek');
  assert.equal(evs.length, 3);
  assert.ok(evs.every((e) => e.cohortId === C && e.reason === 'Holiday week'));
  // the same request again changes nothing
  const again = await aa.skipWeek(OP(), { cohortId: C, weekOf: '2026-12-16' });
  assert.deepEqual(again.groups.map((g) => g.state), ['already', 'already']);
  assert.equal(db.data('sessions/g1-s3').version, 2);
});

test('skipWeek refuses a week that has started, and one group clashing with its facilitator’s other group', async () => {
  const { aa } = await kit();
  await assert.rejects(aa.skipWeek(ADMIN, { cohortId: C, weekOf: '2026-12-01' }), (e) => e.reason === 'cannotSkip' && e.problems.some((p) => p.reason === 'started'));
  // g2 Wednesday moved onto g1's Tuesday a week later: f1 leads both
  const k = await kit({ seedExtra: { 'sessions/g2-s3': session('g2-s3', 'g2', 3, at(15, 15)) } });
  await assert.rejects(k.aa.skipWeek(ADMIN, { cohortId: C, weekOf: '2026-12-08', groupId: 'g2' }), (e) => e.reason === 'cannotSkip' && e.problems.some((p) => p.reason === 'facilitatorClash'));
  await rejects(k.aa.skipWeek(ADMIN, { cohortId: C, weekOf: '2027-03-01' }), 'nothingToSkip');
});

test('the skip follow-up job moves calendar instances and queues one notice per person, in test mode', async () => {
  const { aa, db, calls } = await kit();
  await aa.skipWeek(ADMIN, { cohortId: C, weekOf: '2026-12-14', groupId: 'g1' });
  const job = calls.schedule[0];
  const ctx = { objectRef: job.objectRef, testMode: true, teamEmails: ['owner@aisafetyindia.org'], dryRun: false, actor: 'system' };
  const r = await aa.jobs[JOBS.skip].run(ctx);
  assert.deepEqual(r, { moved: 2, noCalendar: 0, notices: 6 });
  assert.deepEqual(calls.cal.map(([op, a]) => [op, a.sessionId, a.version, a.ctx.testMode]), [['move', 'g1-s3', 2, true], ['move', 'g1-s4', 2, true]]);
  const rows = outbox(db);
  assert.ok(rows.every((x) => x.templateKey === 'sessionSkipped' && x.testMode === true && x.data.kind === 'skipped'));
  assert.equal((await aa.jobs[JOBS.skip].run(ctx)).notices, 0, 'a retried run sends nothing twice');
});

test('the job specs register with the T04 runner (plain names, known automation)', () => {
  const { aa } = { aa: createAdminActions({ db: memDb(), isAdmin: async () => false }) };
  const runner = createJobRunner({ db: memDb(), queue: { enqueue: async () => {} }, writeEvent: () => {}, getSetting });
  for (const [name, spec] of Object.entries(aa.jobs)) runner.register(name, spec);
  assert.deepEqual(Object.keys(aa.jobs).sort(), ['adminAddFollowUp', 'adminSkipFollowUp']);
});

// ---------- addSession ----------

test('addSession adds session k + 1 with its window and calendar job, once', async () => {
  const { aa, db, strict, calls } = await kit();
  const startsAt = at(29, 14, 30).getTime();
  const r = await aa.addSession(OP(), { cohortId: C, groupId: 'g1', number: 5, startsAt, reason: 'Extra session' });
  assert.equal(r.state, 'added');
  const s = db.data('sessions/g1-s5');
  assert.deepEqual([s.number, s.status, s.version, s.durationMin, s.startsAt.getTime()], [5, 'Scheduled', 1, 90, startsAt]);
  assert.equal(strict.seen.at(-1).type, 'session.add');
  assert.deepEqual(calls.windows, ['g1-s5']);
  assert.deepEqual(calls.schedule.map((j) => [j.job, j.objectRef, j.version]), [[JOBS.add, 'sessions/g1-s5', 1]]);
  assert.equal((await aa.addSession(OP(), { cohortId: C, groupId: 'g1', number: 5, startsAt })).state, 'already');
  const job = await aa.jobs[JOBS.add].run({ objectRef: 'sessions/g1-s5', testMode: true, teamEmails: [] });
  assert.equal(job.calendar, 'added');
  assert.equal(calls.cal[0][1].sessionId, 'g1-s5');
});

test('addSession refuses a stale number, a past time and a facilitator clash', async () => {
  const { aa } = await kit();
  await rejects(aa.addSession(ADMIN, { cohortId: C, groupId: 'g1', number: 7, startsAt: at(29, 14).getTime() }), 'badNumber');
  await rejects(aa.addSession(ADMIN, { cohortId: C, groupId: 'g1', number: 5, startsAt: NOW - HOUR }), 'badStart');
  // g2 session 3 is Wed 16 Dec 14:30 UTC, and f1 leads both groups
  await rejects(aa.addSession(ADMIN, { cohortId: C, groupId: 'g1', number: 5, startsAt: at(16, 15).getTime() }), 'clash');
  await rejects(aa.addSession(ADMIN, { cohortId: C, groupId: 'nope', number: 1, startsAt: at(29, 14).getTime() }), 'noGroup');
});

test('the callables pass req.auth and req.data through', async () => {
  const { aa } = await kit();
  assert.deepEqual(Object.keys(aa.callables).sort(), ['cohortAddFacilitator', 'cohortAddSession', 'cohortEmailSelected', 'cohortSkipWeek', 'remindFeedback']);
  const r = await aa.callables.remindFeedback({ auth: ADMIN, data: { cohortId: C, sessionId: 'g1-s1' } });
  assert.equal(r.state, 'sent');
});

// ---------- privacy: no email or name in undo holds or Needs you items ----------

test('a held facilitator add keeps only ids; the email waits in the server only invite record and is read at run time', async () => {
  const { aa, db, calls } = await kit({ withUndo: true });
  const r = await aa.addFacilitator(ADMIN, fac({ email: 'x@example.org' }));
  assert.equal(r.state, 'held');
  const h = calls.holds[0];
  const stored = JSON.stringify(h);
  assert.ok(!stored.includes('x@example.org') && !stored.includes('Arvind') && !stored.includes('@example.org'), stored);
  const inv = db.data(`facilitatorInvites/${h.payload.inviteId}`);
  assert.deepEqual([inv.email, inv.name], ['x@example.org', 'Arvind Rao']);
  const out = await aa.executors[h.kind]({ payload: h.payload, actor: h.actor });
  assert.equal(out.state, 'added');
  assert.equal(db.data(`facilitators/${out.facilitatorId}`).invitedEmail, 'x@example.org');
  // the email hold keeps no actor email either
  await aa.emailSelected(OP(), { cohortId: C, uids: ['p1'], subject: 'Hello there', body: 'A short note for the group.', requestId: 'req12345' }).catch(() => {});
  assert.ok(calls.holds.every((x) => !JSON.stringify(x.payload.actor || {}).includes('@')));
});

test('a facilitatorInvite item keeps no email or name; Approve reads them from the facilitator record and sends', async () => {
  const ask = await kit({ cohortPatch: { settings: { automations: { 'auto.facilitatorDetails': 'AskFirst' } } } });
  const r = await ask.aa.addFacilitator(ADMIN, fac({ email: 'x@example.org' }));
  const a = ask.db.data(`approvals/facilitatorInvite_${r.facilitatorId}`);
  const text = JSON.stringify(a);
  assert.ok(!text.includes('x@example.org') && !text.includes('Arvind'), text);
  const sent = await ask.aa.approvalHandlers.facilitatorInvite.approve({ approval: a });
  assert.equal(sent.state, 'sent');
  const row = outbox(ask.db)[0];
  assert.deepEqual([row.toEmail, row.data.firstName], ['x@example.org', 'Arvind']);
});
