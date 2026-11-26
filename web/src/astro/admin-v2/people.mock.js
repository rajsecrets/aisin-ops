// Admin People and Sessions (task T30): the ?mock=1 review states. Nothing is read from or sent to Firebase: the 42
// fictional people of mockups/cohort-admin/DATA.md (people.seed.js) sit in an in-memory store (people.fakedb.js), and
// the REAL server handlers (people.server.js, sessions.server.js) answer from it, so the review shows what the live
// callables return. The dates follow "now": Cohort 2 is in week 3 of 6, as in the shell's sample (shell.mock.js).
//
//   mockBackend({ as, state, now })  -> the same interface as the live one in people.client.js:
//     listPeople, personStory, sessionsWeek, sessionDetail   (reads)
//     correctMark, teamCheckIn, moveSession, remindFeedback  (the actions other tasks own; here they change the store
//                                                             and log an event, so the screen can be tried end to end)
// Review states: &as=owner|operator|reviewer|locked, &state=loading|error|empty. The home zone is the sample org's.

import { getSetting } from '../../../../shared/settings.js';
import * as time from '../../../../shared/time.js';
import { DOC_ID, fakeDb, fakeTimeline } from './people.fakedb.js';
import { correctionProblem } from './people.logic.js';
import { buildCohortSeed } from './people.seed.js';
import { registerSampleSeeds } from '../admin-v3/sample.cast.js';
import { makePeopleApi } from './people.server.js';
import { makeSessionsApi } from './sessions.server.js';

const HOME = 'Asia/Kolkata'; // the sample org's home zone (fixture data, like shell.mock.js)
const POWERS = {
  owner: null,
  operator: { 'mock-cohort-2': ['peopleView', 'people', 'groups', 'sessions', 'attendance', 'approve'] },
  reviewer: { 'mock-cohort-3': ['review'] },
  locked: { 'mock-cohort-2': ['people', 'groups', 'sessions', 'attendance'] }, // every power but peopleView: People stays shut
};
const ME = { owner: 'mock-owner', operator: 'mock-operator', reviewer: 'mock-reviewer', locked: 'mock-locked' };

// The sample's "now": the Tuesday of this week at 9:40 pm in the home zone, the one sample moment (admin-v3/sample.today.js
// SAMPLE_NOW), so Classes, People and Today tell the same time
// (Tuesday groups met tonight: A held, D in class until 10:00 pm).
export function mockNow(real = Date.now()) {
  const back = time.WEEKDAYS.indexOf(time.zonedParts(real, HOME).weekday);
  return time.atLocalTime(time.addDaysToDate(time.localDate(real, HOME), 1 - back), '21:40', HOME);
}

export function mockBackend({ as = 'owner', state = null, now = mockNow() } = {}) {
  const c2 = buildCohortSeed({ cohortId: 'mock-cohort-2', cohortName: 'Cohort 2', cohortNumber: 2, homeZone: HOME, now, participants: state === 'empty' ? 0 : 42, facilitators: state === 'empty' ? 0 : 7 });
  const c3 = buildCohortSeed({ cohortId: 'mock-cohort-3', cohortName: 'Cohort 3', cohortNumber: 3, homeZone: HOME, now, participants: 0, facilitators: 0, weeksDone: -12 });
  // one cohort length (audit 25 Nov U60): the sample's Classes shows the six weeks of the course that Today, Library and
  // Feedback show, not six plus the two spare weeks the live setting keeps for moved classes
  for (const d of c2.docs) if (d.path === 'cohorts/mock-cohort-2') d.data.settings = { ...d.data.settings, windows: { ...d.data.settings?.windows, 'schedule.slackWeeks': 0 } };
  // each sample person's face fits their name: the cast seed for the name (admin-v3/sample.cast.js), never the id's own face
  registerSampleSeeds([...c2.docs, ...c3.docs].filter((d) => d.path.startsWith('users/')).map((d) => [d.path.slice(6), d.data.name]).concat([['mock-owner', 'Kavya Rao'], ['mock-operator', 'Tara Menon']]));
  const db = fakeDb([...c2.docs, ...c3.docs, { path: 'users/mock-owner', data: { name: 'Kavya Rao', email: 'kavya.rao@example.com' } }, { path: 'users/mock-operator', data: { name: 'Tara Menon', email: 'tara.menon@example.com' } }]);
  const tl = fakeTimeline(db);
  const who = POWERS[as] === undefined ? 'owner' : as;
  const actorFor = async (_auth, cohortId) => (POWERS[who] === null ? { uid: ME[who], admin: true, powers: [] } : { uid: ME[who], admin: false, powers: POWERS[who][cohortId] || [] });
  const t0 = Date.now();
  const clock = () => now + (Date.now() - t0);
  const base = { db, documentId: () => DOC_ID, actorFor, getSetting, org: { homeZone: HOME }, now: clock };
  const people = makePeopleApi({ ...base, personTimeline: tl.personTimeline });
  const sessions = makeSessionsApi({ ...base, time, sessionTimeline: tl.sessionTimeline });
  const auth = { uid: ME[who] };
  const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
  let ev = 0;
  const log = (e) => db.collection('events').doc(`mock-ui-${String(++ev).padStart(5, '0')}`).set({ actorUid: ME[who], actorRole: who === 'owner' ? 'admin' : 'operator', at: new Date(clock()), ...e });
  const refuse = (msg, code = 'failed-precondition') => {
    throw Object.assign(new Error(msg), { code });
  };
  const need = async (cohortId, power) => {
    const a = await actorFor(auth, cohortId);
    if (!a.admin && !a.powers.includes(power)) refuse('You do not have the power for this in this cohort.', 'permission-denied');
  };
  const read = (fn) => async (data) => {
    if (state === 'loading') return new Promise(() => {});
    await wait();
    if (state === 'error') refuse('Could not reach the server. Check your connection and try again.', 'unavailable');
    return fn(auth, data);
  };

  return {
    mock: true,
    listPeople: read(people.listPeople),
    personStory: read(people.personStory),
    sessionsWeek: read(sessions.sessionsWeek),
    sessionDetail: read(sessions.sessionDetail),

    async correctMark({ cohortId, uid, number, to, reason, version }) {
      await wait();
      await need(cohortId, 'attendance');
      const cohort = (await db.doc(`cohorts/${cohortId}`).get()).data();
      const problem = correctionProblem({ to, reason, number, sessionCount: cohort.sessionCount });
      if (problem) refuse(problem, 'invalid-argument');
      const path = `marks/${cohortId}_${uid}_${number}`;
      const ref = db.doc(path);
      const before = (await ref.get()).data() || null;
      if (before && version != null && (before.version || 1) !== version) refuse('Someone else corrected this mark a moment ago. Open the person again.', 'aborted');
      await ref.set({ cohortId, uid, number, value: to, final: true, source: 'correction', sessionId: before?.sessionId, version: (before?.version || 0) + 1, at: new Date(clock()) });
      await log({ cohortId, type: 'attendance.correct', objectRef: path, before: before ? { value: before.value, number } : null, after: { value: to, number }, reason: reason.trim() });
      // the participant state follows the final misses (LOGIC 2.4); the real engine (T24) does this on the server
      const marks = (await db.getAll(...Array.from({ length: cohort.sessionCount }, (_, i) => db.doc(`marks/${cohortId}_${uid}_${i + 1}`)))).map((s) => (s.exists ? s.data() : null));
      const misses = marks.filter((m) => m?.value === 'Missed' && m.final !== false).length;
      const mref = db.doc(`members/${cohortId}_${uid}`);
      const m = (await mref.get()).data();
      const status = misses > 1 ? 'OutOfReach' : misses === 1 ? 'AtRisk' : 'OnTrack';
      if (m && ['OnTrack', 'AtRisk', 'OutOfReach'].includes(m.status) && m.status !== status) {
        await mref.update({ status });
        await log({ cohortId, type: 'member.statusChanged', objectRef: `members/${cohortId}_${uid}`, actorUid: 'system', actorRole: 'system', before: { status: m.status }, after: { status }, reason: 'a mark was corrected' });
      }
      return { ok: true };
    },

    async teamCheckIn({ cohortId, sessionId, result, note, version }) {
      await wait();
      await need(cohortId, 'sessions');
      const ref = db.doc(`sessions/${sessionId}`);
      const s = (await ref.get()).data();
      if (!s || s.cohortId !== cohortId) refuse('That session is not in this cohort.', 'not-found');
      if ((s.version || 1) !== version) refuse('This session changed a moment ago. Open it again.', 'aborted');
      if (String(note || '').trim().length < 10) refuse('Write a note of at least 10 characters. The facilitator is told.', 'invalid-argument');
      const status = result === 'Held' ? 'Held' : 'NotHeld';
      await ref.update({ status, checkIn: { result, note: note.trim(), by: ME[who], at: new Date(clock()) }, version: (s.version || 1) + 1 });
      await log({ cohortId, type: 'session.checkIn', objectRef: `sessions/${sessionId}`, before: { status: s.status }, after: { result, status }, reason: note.trim() });
      return { ok: true };
    },

    async moveSession({ cohortId, sessionId, startsAt, reason, version }) {
      await wait();
      await need(cohortId, 'sessions');
      const ref = db.doc(`sessions/${sessionId}`);
      const s = (await ref.get()).data();
      if (!s || s.cohortId !== cohortId) refuse('That session is not in this cohort.', 'not-found');
      if ((s.version || 1) !== version) refuse('This session changed a moment ago. Open it again.', 'aborted');
      const old = s.startsAt instanceof Date ? s.startsAt.getTime() : s.startsAt;
      if (clock() >= old) refuse('This session has started. Use the check-in instead.');
      if (!Number.isFinite(startsAt) || startsAt <= clock() + 2 * 3600 * 1000) refuse('Choose a new time at least 2 hours from now.', 'invalid-argument');
      await ref.update({ startsAt: new Date(startsAt), movedFrom: new Date(old), version: (s.version || 1) + 1 });
      await log({ cohortId, type: 'session.move', objectRef: `sessions/${sessionId}`, after: { number: s.number }, reason: String(reason || '').trim() || 'moved by the team' });
      return { ok: true };
    },

    async remindFeedback({ cohortId, sessionId }) {
      await wait();
      await need(cohortId, 'sessions');
      await log({ cohortId, type: 'feedback.remind', objectRef: `sessions/${sessionId}`, reason: 'reminder to everyone who has not sent the form' });
      return { state: 'sent', sent: 3, already: 0, left: 3, expected: 6 };
    },

    // G21 admin-actions.js, answered like the real callables (shapes from INTEGRATION-G21.md section 2)
    async emailSelected({ cohortId, uids, subject, body, requestId }) {
      await wait();
      await need(cohortId, 'people');
      if (!Array.isArray(uids) || !uids.length) refuse('Choose at least one person.', 'invalid-argument');
      if (String(subject || '').length < 3 || String(body || '').length < 10 || !/^[A-Za-z0-9_-]{8,64}$/.test(requestId || '')) refuse('Something in the request is not right.', 'invalid-argument');
      await log({ cohortId, type: 'email.team', objectRef: `teamEmails/${cohortId}_${requestId}`, after: { count: uids.length }, reason: subject });
      // the live server holds it for the Undo toast (T16) when undo is wired; the sample does the same
      return { state: 'held', holdId: `mock-hold-${requestId.slice(0, 12)}`, seconds: 10 };
    },

    async addFacilitator({ cohortId, email, name, trackId, confirmSpelling }) {
      await wait();
      await need(cohortId, 'people');
      const e = String(email || '').trim().toLowerCase();
      const typo = { 'gmial.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gmail.co': 'gmail.com', 'yaho.com': 'yahoo.com', 'outlok.com': 'outlook.com' }[e.split('@')[1]];
      if (typo && !confirmSpelling) return { state: 'checkSpelling', suggestion: `${e.split('@')[0]}@${typo}` };
      const cohort = (await db.doc(`cohorts/${cohortId}`).get()).data();
      if (!(cohort.tracks || []).some((t) => t.id === trackId)) refuse('Choose one of this cohort’s tracks.', 'invalid-argument');
      const uid = `mock-fac-${e.replace(/[^a-z0-9]/g, '').slice(0, 40)}`;
      const ref = db.doc(`members/${cohortId}_${uid}`);
      if ((await ref.get()).exists) return { state: 'already' };
      await db.doc(`users/${uid}`).set({ name: String(name).trim(), email: e });
      await ref.set({ cohortId, uid, role: 'facilitator', trackId, status: 'Invited', groupId: null, onboarding: {}, tz: HOME, availability: [], createdAt: new Date(clock()), updatedAt: new Date(clock()) });
      await log({ cohortId, type: 'member.add', objectRef: `members/${cohortId}_${uid}`, after: { role: 'facilitator', status: 'Invited' }, reason: 'added by the team' });
      return { state: 'added', invite: 'queued' };
    },

    async skipWeek({ cohortId, weekOf, groupId, trackId, reason, preview }) {
      await wait();
      await need(cohortId, 'sessions');
      const start = time.atLocalTime(weekOf, '00:00', HOME);
      const back = time.WEEKDAYS.indexOf(time.zonedParts(start, HOME).weekday);
      const monday = time.atLocalTime(time.addDaysToDate(weekOf, -back), '00:00', HOME);
      const end = time.addDaysInZone(monday, 7, HOME);
      const groups = (await db.collection('groups').where('cohortId', '==', cohortId).get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((g) => (!groupId || g.id === groupId) && (!trackId || g.trackId === trackId));
      const all = (await db.collection('sessions').where('cohortId', '==', cohortId).get()).docs.map((d) => ({ id: d.id, ...d.data(), at: +d.data().startsAt }));
      const plan = { groups: [], problems: [], untouched: [], already: [] };
      for (const g of groups) {
        const gs = all.filter((s) => s.groupId === g.id).sort((a, b) => a.at - b.at);
        const inWeek = gs.filter((s) => s.at >= monday && s.at < end);
        if (!inWeek.length) plan.untouched.push({ groupId: g.id, name: g.name, why: 'noSession' });
        else if (inWeek.some((s) => s.status !== 'Scheduled' || s.at <= clock())) plan.problems.push(...inWeek.map((s) => ({ groupId: g.id, sessionId: s.id, number: s.number, reason: 'started' })));
        else plan.groups.push({ groupId: g.id, name: g.name, groupZone: HOME, sessions: gs.filter((s) => s.status === 'Scheduled' && s.at >= inWeek[0].at).map((s) => ({ sessionId: s.id, number: s.number, from: s.at, to: time.addDaysInZone(s.at, 7, HOME) })) });
      }
      plan.problems = plan.problems.map((p) => ({ ...p, name: groups.find((g) => g.id === p.groupId)?.name }));
      if (preview) return { state: 'preview', week: { monday: time.localDate(monday, HOME), start: monday, end, homeZone: HOME }, ...plan };
      if (plan.problems.length) refuse('That week cannot be skipped. See the list of problems.');
      if (!plan.groups.length) refuse('No group meets in that week.');
      for (const g of plan.groups) {
        for (const s of g.sessions) await db.doc(`sessions/${s.sessionId}`).update({ startsAt: new Date(s.to), movedFrom: new Date(s.from), version: ((all.find((x) => x.id === s.sessionId)?.version) || 1) + 1 });
        await log({ cohortId, type: 'session.skipWeek', objectRef: `groups/${g.groupId}`, reason: reason || 'skip a week' });
      }
      return { state: 'done', groups: plan.groups.map((g) => ({ groupId: g.groupId, name: g.name, state: 'skipped', sessions: g.sessions.length })) };
    },

    async addSession({ cohortId, groupId, number, startsAt, reason }) {
      await wait();
      await need(cohortId, 'sessions');
      const g = (await db.doc(`groups/${groupId}`).get()).data();
      if (!g || g.cohortId !== cohortId) refuse('That group does not exist in this cohort.', 'not-found');
      const nums = (await db.collection('sessions').where('groupId', '==', groupId).get()).docs.map((d) => d.data().number || 0);
      if (number !== Math.max(0, ...nums) + 1) refuse('The session list changed. Reload and try again.', 'aborted');
      if (!(startsAt > clock())) refuse('Choose a start time in the future.', 'invalid-argument');
      const sessionId = `${groupId}-s${number}`;
      await db.doc(`sessions/${sessionId}`).set({ cohortId, groupId, trackId: g.trackId, number, startsAt: new Date(startsAt), durationMin: g.schedule?.durationMin || 120, status: 'Scheduled', version: 1, createdAt: new Date(clock()), updatedAt: new Date(clock()) });
      await log({ cohortId, type: 'session.add', objectRef: `sessions/${sessionId}`, after: { number }, reason: reason || 'session added' });
      return { state: 'added', sessionId, number };
    },

    async cancelUndo({ holdId }) {
      await wait();
      return { ok: true, holdId };
    },
  };
}
