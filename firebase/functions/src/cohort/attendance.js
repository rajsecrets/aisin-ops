// The attendance engine of the cohort system v2 (task T24; LOGIC.md 2.4, 2.7, 2.8, 2.9 attendanceClaim, 5.3, 5.5,
// 6 cases 2, 3, 7, 9, 11, 25, 26, 31, 32, 33, 44, invariants I17, I18, I20 to I23; events E46, E46f, E47, E49, E49a,
// E50; DECISIONS-v3 R2, R3, R7, R10, R15).
//
// Attendance has one source (I20): a feedback answer accepted inside its window (T23 checks G-A1 to G-A3 and saves
// it), a claim the facilitator confirmed ("I was on the call"), or a correction by the team with a reason. A miss is
// judged once the window is closed and the session is Held (or PresumedHeld) and the form share check G-A4 passed. It
// stays provisional until markFinalAt: the latest close of a same track, same session number session in the make-up
// period (the cohort week, Monday to Sunday in the home zone; intensive: the same home zone date). Only final misses
// move the participant record (OnTrack, AtRisk, OutOfReach, RemovalPending) and only they open the removal item.
//
//   const att = createAttendance({ db, writeEvent, scheduler, ... })
//   att.scheduleWindow({ sessionId })          after an instance is created, moved or cancelled (T18, T20, T25, T26):
//                                               window Pending (times follow the start), its three timers queued
//   att.handlers[job]({ key, data })           the timers (T04 runner): window open, window close, judge, mark
//                                               final, claim escalation. A key of an old version does nothing.
//   att.onAnswer({ sessionId, uid })           T23, after it saved an accepted answer (E49): the credit
//   att.onCheckin({ sessionId })               T25, after any check-in change (Held, Moved, NotHeld, PresumedHeld,
//                                               a team change): judge, or void and undo (case 7)
//   att.judge({ sessionId })                   E46: the misses of one instance (also the judge timer)
//   att.correct({ auth, memberId, number, to, reason })            E50: the team (power attendance)
//   att.claim({ auth, sessionId })                                 E49a: "I was on the call"
//   att.answerClaim({ auth, claimId, confirm })                    the facilitator's one tap
//   att.decideClaim({ auth, claimId, confirm, reason })            the team, for an escalated claim
//   att.stretchWindow / reopenWindow({ auth, sessionId, until, reason })   2.8, team with attendance
//   att.confirmFormShare({ auth, sessionId, reason })               G-A4: the team says it was held after all
//   att.callables                              bodies for index.js to wrap in onCall (req.auth, req.data)
//   att.markOf(tx, { cohortId, uid, number })  T26 and the dashboards: the mark of one session number, or null
//   att.jobSpecs                               the same timers as T04 specs { [job]: { run(ctx) } } (one shape)
//
// Who may act for the team (LOGIC 4.2 has()): resolveActor, the same rule as team.js livePowers. An operator's
// powers count only with 2-step in this sign-in and before the cohort's accessEndsAt; admins always (team.js).
// A team member may not correct a mark of their own or of a group they lead (4.3 "not conflict"); an admin may,
// with the reason the correction already needs.
//
// Records (stage 1 shapes in shared/schemas/cohort.js, plus four server only collections listed in INTEGRATION-T24.md):
//   sessions/{id}              read only here: the instance (number, startsAt, durationMin, status, version, checkIn,
//                              checkInDeadlineAt, visitorUids, substituteUids, excusedUids: people an approved move
//                              excused, T26; they get NotHeldForThem unless they send the form, LOGIC 2.9)
//   groups/{id}, members/{cohortId}_{uid}, cohorts/{id}   read; members status changes through shared/logic participant
//   windows/{sessionId}        the feedback window (2.8): cohortId, groupId, sessionId, state, opensAt, closesAt,
//                              extendedUntil, originalClosesAt, reopened, teamConfirmed, version (= the instance
//                              version it was set for). Final to Void through the G11 row (state 'Void')
//   answers/{sessionId}_{uid}  T23's answers, read only: { uid, sessionId, receivedAt, void? }
//   marks/{cohortId}_{uid}_{k} one per participant record per session number (I17): value, final, sessionId (the
//                              instance that decided it), source, missJudgedAt, markFinalAt, missedEmailAt, version
//   corrections/{id}           LOGIC 1.1 object 26: markId, from, to, reason, by, at, notified
//   requests/claim_{sessionId}_{uid}   kind attendanceClaim (Submitted, Confirmed, Declined, Escalated)
//   approvals/{kind}_{subject} removal_{memberId}, lowFormShare_{sessionId}, attendanceClaim_{claimId}, missedEmail_{markId}
//   outbox/{dedupeKey}         the emails, created once; templates are T22's (TEMPLATES below)
//   events/{id}                one entry per change, through T02's writeEvent, in the same transaction (I28)
//
// Automations (LOGIC 3.1): auto.attendanceMark is Locked (marks are always made); auto.missedEmail (Automatic, All):
// Ask me first holds each email as a Needs you item, Off sends nothing (case 44: marks and removal still work);
// auto.removeOutOfReach (Ask me first): the removal item waits for the team; Automatic also asks the undo service to
// hold the removal for 10 seconds (hooks.holdRemoval, T16); Off leaves the person Out of reach with no item.
// Test mode is the cohort's (T04 testModeOn): the outbox row carries it and the sender writes only to the team.
//
// Times: every time a person reads goes through shared/time.js in their zone (member tz, else the org's home zone),
// with the zone's name. No date, zone or cohort id is written in this file (I40).

// shared/ is copied into firebase/functions/shared/ by tools/bundle-shared.mjs (never edit the copy)
import { attendanceClaim, check, feedbackWindow, participant } from '../../shared/logic/index.js';
import { getSetting as defaultGetSetting } from '../../shared/settings.js';
import { addDaysToDate, atLocalTime, formatDateTime, isZone, localDate, nightRule, WEEKDAYS, zonedParts } from '../../shared/time.js';
import { testModeOn } from './jobs.js';
import { firstNameOfRecord } from './names.js';
import { dedupeKey, isCurrent, jobKey, nextVersion } from './keys.js';
import { powersIn } from '../../shared/schemas/cohort.js';
import { cohortOpen, defaultTwoStep, livePowers } from './team.js';

// ---------- names ----------

export const MARK = Object.freeze({
  ATTENDED: 'Attended',
  ELSEWHERE: 'AttendedElsewhere',
  MISSED: 'Missed',
  NOT_HELD: 'NotHeldForThem',
  OPEN: 'OpenNow',
  PENDING: 'PendingCheckin',
  NOT_YET: 'NotYet',
});
const CREDIT = Object.freeze([MARK.ATTENDED, MARK.ELSEWHERE]);
// the values a team correction may set (the others are made by the engine)
export const CORRECT_TO = Object.freeze([MARK.ATTENDED, MARK.MISSED, MARK.NOT_HELD]);
export const HELD = Object.freeze(['Held', 'PresumedHeld']);
// instances whose window can still give a make-up (LOGIC 5.5 makeUpCloseAt)
export const MAKE_UP_STATES = Object.freeze(['Scheduled', 'Live', 'Ended']);
// a correction reason is at least 10 characters (LOGIC 1.1 object 26)
export const REASON_MIN = 10;
// the facilitator has 48 hours to answer a claim, then the team (2.9, shared/logic request.js noAnswer48)
export const CLAIM_ANSWER_HOURS = 48;
export const CLAIM_CONFIRM_REASON = 'On the call, confirmed by facilitator';
export const CLAIM_KIND = 'attendanceClaim';

export const JOBS = Object.freeze({
  open: 'attendanceWindowOpen',
  close: 'attendanceWindowClose',
  judge: 'attendanceJudge',
  final: 'attendanceMarkFinal',
  claimEscalate: 'attendanceClaimEscalate',
  removal: 'attendanceRemoval', // the Automatic removal after its undo hold (hooks.holdRemoval key), E48
});
export const TEMPLATES = Object.freeze({
  missed: 'missedSession', // E46: the count, the make-ups in their zone, "I was on the call"
  corrected: 'markCorrected', // E50 and R10: one short notice
  ignoreMissed: 'missedSessionCorrection', // case 7: "please ignore our missed session email"
  claimAsk: 'attendanceClaimAsk', // E49a: to the facilitators of the instance, one tap
  claimDeclined: 'attendanceClaimDeclined', // R10: a request declined
  removed: 'removed', // E48: the removal email (T22 cohort-removed)
});
// where a removed person can apply again
export const REAPPLY_PATH = '/apply';
// the jobs a removal hands on (wire.js registers them on T21 slackLeave and T20 removeSeriesGuest)
export const REMOVAL_JOBS = Object.freeze({ slack: 'slackLeave', calendar: 'calendarRemoveSeriesGuest' });
// where the participant sees their marks and taps "I was on the call" (T27 Course page; listed in INTEGRATION-T24.md)
export const CLAIM_PATH = '/account/course';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const IN_MAX = 30;

export class AttendanceError extends Error {
  // code: an HttpsError code for index.js; reason: a short word the page turns into words
  constructor(code, reason, message = reason) {
    super(message);
    this.name = 'AttendanceError';
    this.code = code;
    this.reason = reason;
  }
}
const fail = (code, reason, message) => {
  throw new AttendanceError(code, reason, message);
};

// ---------- pure helpers ----------

// milliseconds from a number, a Date, a Firestore Timestamp, { seconds } or an ISO string with a zone; else NaN
export function ms(v) {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  if (v && typeof v.seconds === 'number') return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
  if (typeof v === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(v)) return Date.parse(v);
  return Number.NaN;
}
const fin = (x) => Number.isFinite(x);

export const markIdFor = (cohortId, uid, number) => `${cohortId}_${uid}_${number}`;
export const memberIdOf = (cohortId, uid) => `${cohortId}_${uid}`;
export const claimIdFor = (sessionId, uid) => `claim_${sessionId}_${uid}`;
export const approvalIdFor = (kind, subject) => `${kind}_${subject}`;

// The three modes, whichever way they are stored
export function normMode(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'automatic') return 'automatic';
  if (s === 'askfirst' || s === 'ask') return 'ask';
  if (s === 'off') return 'off';
  return null;
}

// The zone a person reads times in: their member record's zone, else the org's home zone (LOGIC 5.1)
export const zoneFor = (member, homeZone) => (isZone(member?.tz) ? member.tz : homeZone);

// The make-up period of an instance (LOGIC 5.5, clash X14): the cohort week, Monday 00:00 to the next Monday 00:00 in
// the home zone, that holds its start; intensive format (R15): the same home zone date.
export function makeUpPeriod(startAt, { homeZone, format = 'weekly' }) {
  if (!isZone(homeZone)) throw new AttendanceError('failed-precondition', 'no-home-zone');
  const s = ms(startAt);
  const date = localDate(s, homeZone);
  if (format === 'intensive') return { start: atLocalTime(date, '00:00', homeZone), end: atLocalTime(addDaysToDate(date, 1), '00:00', homeZone) };
  const monday = addDaysToDate(date, -WEEKDAYS.indexOf(zonedParts(s, homeZone).weekday));
  return { start: atLocalTime(monday, '00:00', homeZone), end: atLocalTime(addDaysToDate(monday, 7), '00:00', homeZone) };
}

// The window of an instance from its start and the setting W (2.8): opens s, closes s + W hours
export function windowTimes(session, cohort, getSetting = defaultGetSetting) {
  const W = getSetting(cohort, session.trackId ?? null, 'feedback.windowHours');
  const opensAt = ms(session.startsAt);
  return { opensAt, closesAt: opensAt + W * HOUR };
}

// The close that applies now: a stretch or a reopen sets extendedUntil
export function effectiveClose(win) {
  const ext = ms(win?.extendedUntil);
  return fin(ext) ? ext : ms(win?.closesAt);
}

// Expected senders of an instance (5.5): members of the group at its start who are not away visiting and whose first
// membership started at or before this session number (R2), plus its booked visitors.
export function expectedSenders({ session, group, awayUids = [], fromNumber = {} }) {
  const away = new Set([...awayUids, ...(session?.excusedUids || [])]);
  const visitors = [...new Set(session?.visitorUids || [])];
  const members = (group?.memberUids || []).filter((u) => !away.has(u) && !visitors.includes(u) && (fromNumber[u] ?? 1) <= session.number);
  const later = (group?.memberUids || []).filter((u) => !away.has(u) && (fromNumber[u] ?? 1) > session.number);
  const excused = [...new Set(session?.excusedUids || [])].filter((u) => (group?.memberUids || []).includes(u) && !visitors.includes(u));
  return { members, visitors, all: [...members, ...visitors], later, excused };
}

// G-A4: answers >= minFormShare percent of expected senders (no expected sender: nothing to judge, so it passes)
export function formShareOk({ expected, answered, minShare }) {
  if (!expected) return true;
  return answered * 100 >= minShare * expected;
}

// makeUpCloseAt (5.5): the latest close among Scheduled, Live or Ended instances of session k in the track whose start
// lies in the make-up period. windows maps a session id to its window (for a stretch); W gives the rest.
export function makeUpCloseAt({ sessions, trackId, number, period, windows = {}, windowHours }) {
  let latest = null;
  for (const s of sessions) {
    if (s.number !== number || (trackId && s.trackId && s.trackId !== trackId) || !MAKE_UP_STATES.includes(s.status)) continue;
    const start = ms(s.startsAt);
    if (!(start >= period.start && start < period.end)) continue;
    const w = windows[s.id];
    const close = w ? effectiveClose(w) : start + windowHours * HOUR;
    if (fin(close) && (latest == null || close > latest)) latest = close;
  }
  return latest;
}

// markFinalAt (5.5): the later of missJudgedAt and makeUpCloseAt
export const markFinalAt = ({ missJudgedAt, makeUpCloseAt: m }) => (fin(m) && m > missJudgedAt ? m : missJudgedAt);

export const finalMisses = (marks) => marks.filter((m) => m && m.value === MARK.MISSED && m.final === true).length;
export const provisionalMisses = (marks) => marks.filter((m) => m && m.value === MARK.MISSED && m.final !== true).length;

// Where a participant record should be for its final misses (2.4). Returns { to, event } or null (stay). Statuses
// outside the running set (Eligible, NotCompleted ...) are the eligibility check's (E54b), never moved here.
const LEVEL = { OnTrack: 0, AtRisk: 1, OutOfReach: 2, RemovalPending: 2 };
export function settleTarget({ status, finalMisses: misses, maxMissed, sessionsToCome }) {
  if (!(status in LEVEL) || !fin(misses) || !fin(maxMissed)) return null;
  const want = misses > maxMissed ? 2 : misses === maxMissed && misses > 0 ? 1 : 0;
  const have = LEVEL[status];
  if (want === have) return null;
  if (want > have) {
    if (want === 2) return sessionsToCome > 0 ? { to: 'OutOfReach', event: 'missFinal' } : have === 0 && maxMissed > 0 ? { to: 'AtRisk', event: 'missFinal' } : null;
    return { to: 'AtRisk', event: 'missFinal' };
  }
  return { to: want === 0 ? 'OnTrack' : 'AtRisk', event: 'correction' };
}

const SYSTEM = Object.freeze({ system: true });
// the actor a logic table reads
function tableActor(a) {
  if (!a || a.system) return { system: true };
  return { admin: a.admin === true, powers: a.powers || [], facilitator: a.facilitator === true, self: a.self === true };
}
function eventActor(a) {
  if (!a || a.system) return 'system';
  const out = { uid: a.uid };
  if (a.role) out.role = a.role;
  if (a.power) out.power = a.power;
  return out;
}
const teamHas = (actor, power) => !!actor && (actor.admin === true || (actor.powers || []).includes(power));

// ---------- default hooks ----------

// The outbox row of LOGIC 1.1 object 36, created once (LOGIC 3.3 rule 4)
export function defaultQueueMail(tx, { db, dedupeKey: key, template, cohortId, toUid, zone, testMode, at, data }) {
  tx.create(db.collection('outbox').doc(key), {
    templateKey: template,
    cohortId,
    toPersonId: toUid,
    zoneUsed: zone,
    dedupeKey: key,
    scheduledAt: at,
    status: 'Queued',
    testMode: testMode !== false,
    data,
  });
}

// Who is calling, for one cohort (LOGIC 4.2 has()): admins, and operators with their powers there (and '*'), the
// powers counting only with 2-step in this sign-in and before the cohort's accessEndsAt. team.js livePowers is the
// one rule; checkin.js, requests.js and digest.js use this same helper. twoStep and open say why powers are empty.
export async function resolveActor(db, auth, cohortId, { now = Date.now(), twoStep = defaultTwoStep } = {}) {
  if (!auth?.uid) return null;
  // RULES-ATTACK C1: the team acts only with a verified email (as groups.js and admin-api.js ask)
  if (auth.token?.email_verified !== true) return null;
  // db.doc(path) (checkin.js, digest.js fakes) or db.collection(name).doc(id) (the Admin SDK has both)
  const read = async (col, id) => {
    const snap = await (typeof db.doc === 'function' ? db.doc(`${col}/${id}`) : db.collection(col).doc(id)).get();
    return snap && snap.exists !== false ? snap.data?.() || null : null;
  };
  const staff = await read('staff', auth.uid);
  if (auth.token?.admin === true || staff?.role === 'admin') return { uid: auth.uid, admin: true, powers: [], held: [], role: 'admin', twoStep: true, open: true };
  if (staff?.role !== 'operator') return null;
  const cohort = cohortId ? await read('cohorts', cohortId) : null;
  const t = typeof now === 'function' ? now() : now;
  const powers = livePowers({ staff, auth, cohort, cohortId, now: t, twoStep });
  return { uid: auth.uid, admin: false, powers, held: powersIn(staff, cohortId), role: 'operator', twoStep: twoStep(auth) === true, open: cohortOpen(cohort, t) };
}
export const defaultActorFor = (db, auth, cohortId, opts) => resolveActor(db, auth, cohortId, opts);

// ---------- the service ----------

export function createAttendance({
  db,
  writeEvent, // T02: writeEvent(tx, { cohortId, type, actor, object, before, after, reason }, { db })
  scheduler, // T04: { enqueue({ key, runAt, data }) }
  getSetting = defaultGetSetting,
  now = () => Date.now(),
  stamp = (t) => new Date(t), // what a time is stored as (firebase-admin turns a Date into a Timestamp)
  homeZoneOf = async (cohort) => cohort?.homeZone ?? null, // the org's home zone (LOGIC 1.1 Org.homeZone)
  twoStep = defaultTwoStep, // team.js (T10)
  actorFor = (d, auth, cohortId) => resolveActor(d, auth, cohortId, { now: now(), twoStep }),
  queueMail = defaultQueueMail,
  // the first session number of a member's group membership (R2): late joiners and switches. Default: the Not placed
  // request's fromSessionNumber (T19), else 1.
  fromSessionNumberOf = null,
  hooks = {}, // { holdRemoval({ cohortId, memberId, key }) (T16), rerunEligibility({ cohortId, memberId }) (E54b),
  //            windowFinal({ cohortId, sessionId }) (G12 scheduleDigest, INTEGRATION-ALL C22 c) }
  log = console,
} = {}) {
  if (!db || typeof writeEvent !== 'function' || !scheduler || typeof scheduler.enqueue !== 'function') {
    throw new TypeError('createAttendance needs db, writeEvent and scheduler');
  }
  const ref = {
    cohort: (id) => db.collection('cohorts').doc(id),
    member: (id) => db.collection('members').doc(id),
    group: (id) => db.collection('groups').doc(id),
    session: (id) => db.collection('sessions').doc(id),
    window: (id) => db.collection('windows').doc(id),
    answer: (sessionId, uid) => db.collection('answers').doc(`${sessionId}_${uid}`),
    mark: (id) => db.collection('marks').doc(id),
    request: (id) => db.collection('requests').doc(id),
    approval: (id) => db.collection('approvals').doc(id),
  };
  const data = (snap) => (snap?.exists ? { id: snap.id, ...snap.data() } : null);
  // the settings of one cohort and track, read per operation (never shared between calls)
  const settingsFor = (cohort, trackId) => (key) => getSetting(cohort ?? null, trackId ?? null, key);
  const ev = (tx, cohortId, type, actor, object, before, after, reason) =>
    writeEvent(tx, { cohortId, type, actor: eventActor(actor), object, before, after, reason }, { db });

  // ----- reads (a transaction reads before it writes) -----

  async function need(tx, r, reason) {
    const d = data(await tx.get(r));
    if (!d) fail('not-found', reason);
    return d;
  }
  // every instance of session number k in the cohort (the make-up hosts, the visits away)
  async function sameNumber(tx, session) {
    const q = db.collection('sessions').where('cohortId', '==', session.cohortId).where('number', '==', session.number);
    return (await tx.get(q)).docs.map(data).filter((s) => !session.trackId || !s.trackId || s.trackId === session.trackId);
  }
  async function windowsOf(tx, sessions) {
    const out = {};
    for (const s of sessions) {
      const w = data(await tx.get(ref.window(s.id)));
      if (w) out[s.id] = w;
    }
    return out;
  }
  async function marksOf(tx, cohortId, uid) {
    const q = db.collection('marks').where('cohortId', '==', cohortId).where('uid', '==', uid);
    return (await tx.get(q)).docs.map(data);
  }
  async function groupSessions(tx, groupId) {
    if (!groupId) return [];
    return (await tx.get(db.collection('sessions').where('groupId', '==', groupId))).docs.map(data);
  }
  async function fromNumbers(tx, cohortId, uids) {
    const out = {};
    for (const uid of uids) {
      const id = memberIdOf(cohortId, uid);
      if (fromSessionNumberOf) {
        out[uid] = await fromSessionNumberOf(tx, id);
        continue;
      }
      const r = data(await tx.get(ref.request(`notPlaced_${id}`)));
      const n = r?.payload?.fromSessionNumber;
      out[uid] = Number.isInteger(n) ? n : 1;
    }
    return out;
  }

  // Everything about one instance: its window, group, cohort, the expected senders and their marks and answers.
  async function readInstance(tx, sessionId, { answers = true, siblings = true } = {}) {
    const session = await need(tx, ref.session(sessionId), 'no-session');
    const cohort = await need(tx, ref.cohort(session.cohortId), 'no-cohort');
    const group = await need(tx, ref.group(session.groupId), 'no-group');
    const trackId = session.trackId ?? group.trackId ?? null;
    if (!session.trackId) session.trackId = trackId;
    const win = data(await tx.get(ref.window(sessionId)));
    const all = siblings ? await sameNumber(tx, session) : [];
    const others = all.filter((s) => s.id !== session.id);
    const awayUids = others.flatMap((s) => s.visitorUids || []);
    const fromNumber = await fromNumbers(tx, session.cohortId, group.memberUids || []);
    const exp = expectedSenders({ session, group, awayUids, fromNumber });
    const uids = [...exp.all, ...exp.later];
    const marks = {};
    const members = {};
    const ans = {};
    for (const uid of uids) {
      marks[uid] = data(await tx.get(ref.mark(markIdFor(session.cohortId, uid, session.number))));
      members[uid] = data(await tx.get(ref.member(memberIdOf(session.cohortId, uid))));
      if (answers) {
        let a = data(await tx.get(ref.answer(sessionId, uid)));
        // a Moved check-in made this instance: a form sent for the scheduled one counts here (LOGIC 5.8 rule 6)
        if ((!a || a.void === true) && typeof session.movedFromSessionId === 'string' && session.movedFromSessionId) a = data(await tx.get(ref.answer(session.movedFromSessionId, uid)));
        if (a && a.void !== true) ans[uid] = a;
      }
    }
    const homeZone = await homeZoneOf(cohort);
    return { session, cohort, group, trackId, win, siblings: all, exp, marks, members, answers: ans, homeZone };
  }

  // What settling a participant needs: all their marks, their group's sessions, their removal item
  async function readPerson(tx, cohortId, uid) {
    const member = data(await tx.get(ref.member(memberIdOf(cohortId, uid))));
    const marks = await marksOf(tx, cohortId, uid);
    const sessions = await groupSessions(tx, member?.groupId);
    const removal = data(await tx.get(ref.approval(approvalIdFor('removal', memberIdOf(cohortId, uid)))));
    return { member, marks, sessions, removal };
  }

  // ----- writes -----

  function markDoc(prev, { cohortId, uid, number, at }, patch) {
    const base = prev ?? { cohortId, uid, memberId: memberIdOf(cohortId, uid), number, value: MARK.NOT_YET, final: false, version: 0, createdAt: stamp(at) };
    const { id: _id, ...rest } = base;
    return { ...rest, ...patch, version: nextVersion(base.version), updatedAt: stamp(at) };
  }
  function writeMark(tx, ctx, prev, patch, { type, actor = SYSTEM, reason } = {}) {
    const { cohortId, uid, number } = ctx;
    const id = markIdFor(cohortId, uid, number);
    const next = markDoc(prev, ctx, patch);
    tx.set(ref.mark(id), next);
    ev(tx, cohortId, type, actor, `members/${memberIdOf(cohortId, uid)}`, { mark: number, value: prev?.value ?? null, final: prev?.final ?? false }, { mark: number, value: next.value, final: next.final }, reason);
    return { id, ...next };
  }
  function mail(tx, cohort, { template, objectId, version, uid, zone, at, data: d }) {
    const key = dedupeKey(template, objectId, version, uid);
    queueMail(tx, { db, dedupeKey: key, template, cohortId: cohort.id, toUid: uid, zone, testMode: testModeOn(cohort, null), at: stamp(at), data: d });
    return key;
  }
  const quietAt = (S, at, zone) =>
    nightRule({ sendAt: at, zone, quietStart: S('email.quietStart'), quietEnd: S('email.quietEnd'), sendAtTime: S('email.quietSendAt') });

  // Move a participant record to where its final misses put it, through the shared table, and open (or close) the
  // removal item. Returns what runs after the commit (the removal hold).
  function settle(tx, { cohort, member, marks, sessions, removal, at, actor = SYSTEM }) {
    const after = [];
    if (!member || member.role !== 'participant') return after;
    const misses = finalMisses(marks);
    const maxMissed = getSetting(cohort, member.trackId ?? null, 'maxMissed');
    const toCome = new Set(sessions.filter((s) => s.status === 'Scheduled' && ms(s.startsAt) > at).map((s) => s.number)).size;
    const target = settleTarget({ status: member.status, finalMisses: misses, maxMissed, sessionsToCome: toCome });
    const memberRef = ref.member(member.id);
    let status = member.status;
    const move = (to, event) => {
      const ok = check(participant, status, to, { actor: SYSTEM, now: at, event, finalMisses: misses, maxMissed, sessionsToCome: toCome });
      if (!ok.ok) {
        log.warn?.('attendance: participant move refused', member.id, status, to, ok.reason);
        return false;
      }
      tx.update(memberRef, { status: to, updatedAt: stamp(at) });
      ev(tx, cohort.id, 'member.statusChanged', actor, `members/${member.id}`, { status }, { status: to }, `${misses} final missed of ${maxMissed} allowed`);
      status = to;
      return true;
    };
    if (target) move(target.to, target.event);
    const removalId = approvalIdFor('removal', member.id);
    const waiting = removal && (removal.state === 'Waiting' || removal.state === 'NotNow');
    if (status === 'OutOfReach' && !waiting) {
      const mode = normMode(getSetting(cohort, member.trackId ?? null, 'auto.removeOutOfReach')) ?? 'ask';
      if (mode !== 'off') {
        const version = nextVersion(removal?.version);
        tx.set(ref.approval(removalId), {
          cohortId: cohort.id,
          kind: 'removal',
          subject: { memberId: member.id, uid: member.uid, trackId: member.trackId ?? null },
          payload: { finalMisses: misses, maxMissed, sessionsToCome: toCome },
          state: 'Waiting',
          powerNeeded: 'people',
          mode,
          askAgainAt: null,
          version,
          lockedBy: null,
          lockedAt: null,
          createdAt: removal?.createdAt ?? stamp(at),
          updatedAt: stamp(at),
        });
        ev(tx, cohort.id, 'needsYou.add', SYSTEM, `approvals/${removalId}`, null, { kind: 'removal', state: 'Waiting' }, 'E47 out of reach');
        move('RemovalPending', 'approvalWaiting');
        if (mode === 'automatic' && hooks.holdRemoval) after.push(() => hooks.holdRemoval({ cohortId: cohort.id, memberId: member.id, key: jobKey(member.id, 'removal', version) }));
      }
    }
    // a correction brought the misses back within the rule: the removal item is no longer needed
    if (waiting && (status === 'OnTrack' || status === 'AtRisk')) {
      tx.set(ref.approval(removalId), { state: 'Expired', outcome: 'noLongerNeeded', updatedAt: stamp(at) }, { merge: true });
      ev(tx, cohort.id, 'needsYou.close', SYSTEM, `approvals/${removalId}`, { state: removal.state }, { state: 'Expired' }, 'misses back within the rule');
    }
    if (!(member.status in LEVEL) && hooks.rerunEligibility) after.push(() => hooks.rerunEligibility({ cohortId: cohort.id, memberId: member.id }));
    return after;
  }

  async function runAfter(fns) {
    for (const fn of fns) {
      try {
        await fn();
      } catch (e) {
        log.error?.('attendance: after commit step failed', e?.message || e);
      }
    }
  }
  async function enqueueAll(jobs) {
    for (const j of jobs) await scheduler.enqueue(j);
  }

  // ----- the window: schedule, open, close (2.8, E51) -----

  async function scheduleWindow({ sessionId }) {
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const session = await need(tx, ref.session(sessionId), 'no-session');
      const cohort = await need(tx, ref.cohort(session.cohortId), 'no-cohort');
      const win = data(await tx.get(ref.window(sessionId)));
      const t = windowTimes(session, cohort, getSetting);
      const base = { cohortId: session.cohortId, sessionId, groupId: session.groupId, trackId: session.trackId ?? null, number: session.number };
      const ctx = { actor: SYSTEM, now: at, instanceState: session.status };
      if (session.status === 'Cancelled') {
        if (win && check(feedbackWindow, win.state, 'Cancelled', { ...ctx, event: 'instanceCancelled' }).ok) {
          tx.set(ref.window(sessionId), { state: 'Cancelled', version: session.version, updatedAt: stamp(at) }, { merge: true });
          ev(tx, session.cohortId, 'window.cancel', SYSTEM, `sessions/${sessionId}`, { window: win.state }, { window: 'Cancelled' });
        }
        return { state: win?.state === 'Pending' ? 'Cancelled' : win?.state ?? null, jobs: [] };
      }
      let state;
      if (!win) {
        if (!check(feedbackWindow, null, 'Pending', { ...ctx, event: 'instanceCreated' }).ok) fail('failed-precondition', 'window-refused');
        state = 'Pending';
      } else if (win.state === 'Pending') {
        if (win.version === session.version) return { state: 'Pending', jobs: jobsFor(session, t), unchanged: true };
        state = 'Pending'; // instanceMoved: the times follow, the old timers are void by version
      } else {
        return { state: win.state, jobs: [], unchanged: true }; // after the start, a move is a check-in Moved (5.8 rule 6)
      }
      tx.set(ref.window(sessionId), {
        ...base,
        state,
        opensAt: stamp(t.opensAt),
        closesAt: stamp(t.closesAt),
        originalClosesAt: stamp(t.closesAt),
        extendedUntil: null,
        reopened: false,
        teamConfirmed: false,
        closeSeq: 0,
        version: session.version,
        createdAt: win?.createdAt ?? stamp(at),
        updatedAt: stamp(at),
      });
      ev(tx, session.cohortId, win ? 'window.follow' : 'window.create', SYSTEM, `sessions/${sessionId}`, win ? { opensAt: win.opensAt, version: win.version } : null, { window: state, opensAt: stamp(t.opensAt), version: session.version });
      return { state, jobs: jobsFor(session, t) };
    });
    await enqueueAll(out.jobs);
    return { state: out.state, timers: out.jobs.map((j) => j.key) };
  }

  function jobsFor(session, t, seq = 0, closeAt = t.closesAt) {
    const d = (job) => ({ job, sessionId: session.id, cohortId: session.cohortId, trackId: session.trackId ?? null });
    return [
      { key: jobKey(session.id, 'windowOpen', session.version), runAt: t.opensAt, data: d(JOBS.open) },
      ...closeJobs(session, seq, closeAt),
    ];
  }
  // the close and the judge for one close time; a stretch or a reopen makes a new pair (closeSeq + 1)
  function closeJobs(session, seq, closeAt) {
    const d = (job) => ({ job, sessionId: session.id, cohortId: session.cohortId, trackId: session.trackId ?? null, closeSeq: seq });
    const id = seq ? `${session.id}-c${seq}` : session.id;
    return [
      { key: jobKey(id, 'windowClose', session.version), runAt: closeAt, data: d(JOBS.close) },
      { key: jobKey(id, 'judge', session.version), runAt: closeAt, data: d(JOBS.judge) },
    ];
  }

  async function onWindowOpen({ key, data: d }) {
    const at = now();
    return db.runTransaction(async (tx) => {
      const r = await readInstance(tx, d.sessionId, { answers: false, siblings: true });
      const { session, cohort, win, exp, marks, members } = r;
      if (!isCurrent(key, session.version)) return { skipped: 'stale' };
      if (!win || win.state !== 'Pending') return { skipped: `window ${win?.state ?? 'missing'}` };
      const ok = check(feedbackWindow, 'Pending', 'Open', { actor: SYSTEM, now: at, event: 'opensAt', opensAt: ms(win.opensAt), instanceState: session.status });
      if (!ok.ok) return { skipped: ok.reason };
      // reads for settling the members who start now (Placed -> OnTrack)
      const starting = exp.members.filter((u) => members[u]?.status === 'Placed');
      tx.update(ref.window(session.id), { state: 'Open', openedAt: stamp(at), updatedAt: stamp(at) });
      ev(tx, session.cohortId, 'window.open', SYSTEM, `sessions/${session.id}`, { window: 'Pending' }, { window: 'Open' });
      const base = { cohortId: session.cohortId, number: session.number, at };
      for (const uid of exp.all) {
        const m = marks[uid];
        if (m && (CREDIT.includes(m.value) || m.value === MARK.MISSED)) continue; // credit or a miss elsewhere stays (I18)
        if (m && m.value === MARK.OPEN && m.sessionId === session.id) continue;
        writeMark(tx, { ...base, uid }, m, { value: MARK.OPEN, final: false, sessionId: session.id, source: 'rule' }, { type: 'mark.open' });
      }
      // R2: a session that started before their first membership counts for no one of them
      for (const uid of exp.later) {
        const m = marks[uid];
        if (m && (CREDIT.includes(m.value) || m.value === MARK.NOT_HELD)) continue;
        writeMark(tx, { ...base, uid }, m, { value: MARK.NOT_HELD, final: true, sessionId: session.id, source: 'rule:beforeJoin' }, { type: 'mark.notHeldForThem', reason: 'started before their membership (R2)' });
      }
      for (const uid of starting) {
        const ok2 = check(participant, 'Placed', 'OnTrack', { actor: SYSTEM, now: at, event: 'firstInstance' });
        if (!ok2.ok) continue;
        tx.update(ref.member(members[uid].id), { status: 'OnTrack', updatedAt: stamp(at) });
        ev(tx, session.cohortId, 'member.statusChanged', SYSTEM, `members/${members[uid].id}`, { status: 'Placed' }, { status: 'OnTrack' }, 'first own session started');
      }
      return { opened: true, expected: exp.all.length };
    });
  }

  async function onWindowClose({ key, data: d }) {
    const at = now();
    return db.runTransaction(async (tx) => {
      const r = await readInstance(tx, d.sessionId, { answers: false, siblings: false });
      const { session, cohort, win, exp, marks } = r;
      if (!isCurrent(key, session.version)) return { skipped: 'stale' };
      if (!win || win.state !== 'Open') return { skipped: `window ${win?.state ?? 'missing'}` };
      if ((d.closeSeq ?? 0) !== (win.closeSeq ?? 0)) return { skipped: 'stretched' };
      const ok = check(feedbackWindow, 'Open', 'Closed', { actor: SYSTEM, now: at, event: 'closesAt', closesAt: ms(win.closesAt), extendedUntil: fin(ms(win.extendedUntil)) ? ms(win.extendedUntil) : undefined });
      if (!ok.ok) return { skipped: ok.reason };
      tx.update(ref.window(session.id), { state: 'Closed', closedAt: stamp(at), updatedAt: stamp(at) });
      ev(tx, session.cohortId, 'window.close', SYSTEM, `sessions/${session.id}`, { window: 'Open' }, { window: 'Closed' });
      // nothing sent and no check-in yet: Pending check-in (5.5). Held already: the judge right after decides.
      if (!HELD.includes(session.status)) {
        for (const uid of exp.all) {
          const m = marks[uid];
          if (m && m.value === MARK.OPEN && m.sessionId === session.id) {
            writeMark(tx, { cohortId: session.cohortId, uid, number: session.number, at }, m, { value: MARK.PENDING }, { type: 'mark.pending' });
          }
        }
      }
      return { closed: true };
    });
  }

  // ----- the judgement (E46) -----

  async function judge({ sessionId, key = null, closeSeq = null }) {
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const r = await readInstance(tx, sessionId, { answers: true, siblings: true });
      const { session, cohort, win, exp, marks, members, answers, homeZone, siblings } = r;
      const S = settingsFor(cohort, r.trackId);
      if (key && !isCurrent(key, session.version)) return { skipped: 'stale' };
      if (key && closeSeq != null && win && closeSeq !== (win.closeSeq ?? 0)) return { skipped: 'stretched' };
      if (!win) return { waiting: 'window' };
      if (!HELD.includes(session.status)) return { waiting: 'checkin', status: session.status };
      if (win.state === 'Open' || win.state === 'Pending' || at < effectiveClose(win)) return { waiting: 'window' };
      if (!['Closed', 'Final', 'Void'].includes(win.state)) return { skipped: `window ${win.state}` };
      const answered = exp.all.filter((u) => answers[u]).length;
      const minShare = S('attendance.minFormShare');
      const shareOk = formShareOk({ expected: exp.all.length, answered, minShare });
      // reads for settling people whose mark may change (all reads before the first write)
      const people = {};
      if (win.state !== 'Final') {
        // G-A4
        const lowId = approvalIdFor('lowFormShare', session.id);
        const low = data(await tx.get(ref.approval(lowId)));
        if (!shareOk && win.teamConfirmed !== true) {
          if (!low || low.state !== 'Waiting') {
            tx.set(ref.approval(lowId), {
              cohortId: session.cohortId,
              kind: 'lowFormShare',
              subject: { sessionId: session.id, groupId: session.groupId, number: session.number },
              payload: { expected: exp.all.length, answered, minShare },
              state: 'Waiting',
              powerNeeded: 'attendance',
              askAgainAt: null,
              version: nextVersion(low?.version),
              lockedBy: null,
              lockedAt: null,
              createdAt: low?.createdAt ?? stamp(at),
              updatedAt: stamp(at),
            });
            ev(tx, session.cohortId, 'needsYou.add', SYSTEM, `approvals/${lowId}`, null, { kind: 'lowFormShare', state: 'Waiting' }, `${answered} of ${exp.all.length} sent the form`);
          }
          return { waiting: 'formShare', answered, expected: exp.all.length };
        }
      }
      const finalCtx = { actor: SYSTEM, now: at, instanceState: session.status, formShareOk: shareOk, teamConfirmed: win.teamConfirmed === true };
      let toFinal = null;
      if (win.state === 'Closed') toFinal = check(feedbackWindow, 'Closed', 'Final', { ...finalCtx, event: 'held' });
      else if (win.state === 'Void') toFinal = check(feedbackWindow, 'Void', 'Final', { ...finalCtx, event: 'heldAgain', instanceState: 'Held', reason: 'check-in changed to Held' });
      if (toFinal && !toFinal.ok) return { skipped: toFinal.reason };

      const period = makeUpPeriod(session.startsAt, { homeZone, format: cohort.format });
      const winMap = await windowsOf(tx, siblings.filter((s) => s.id !== session.id && MAKE_UP_STATES.includes(s.status)));
      const W = S('feedback.windowHours');
      const upClose = makeUpCloseAt({ sessions: siblings, trackId: r.trackId, number: session.number, period, windows: winMap, windowHours: W });
      const finalAt = markFinalAt({ missJudgedAt: at, makeUpCloseAt: upClose });
      const toMiss = exp.all.filter((u) => !answers[u] && !(marks[u] && (CREDIT.includes(marks[u].value) || (marks[u].value === MARK.MISSED && marks[u].sessionId === session.id)) ));
      const toCredit = exp.all.filter((u) => answers[u] && !(marks[u] && CREDIT.includes(marks[u].value) && marks[u].sessionId !== session.id) && !(marks[u] && CREDIT.includes(marks[u].value) && marks[u].final === true));
      for (const uid of [...toMiss, ...toCredit]) {
        if (marks[uid]?.value === MARK.MISSED && marks[uid].final === true) people[uid] = await readPerson(tx, session.cohortId, uid);
      }
      for (const uid of toMiss) if (!people[uid]) people[uid] = { removal: data(await tx.get(ref.approval(approvalIdFor('removal', memberIdOf(session.cohortId, uid))))) };
      // the facts of the missed email (T22 cohort-missed): earlier misses, sessions for them, the make-ups by name
      const missesBefore = {};
      for (const uid of toMiss) {
        const all = people[uid].marks || (await marksOf(tx, session.cohortId, uid));
        missesBefore[uid] = all.filter((m) => m.value === MARK.MISSED && m.number !== session.number).length;
      }
      const own = toMiss.length ? await groupSessions(tx, session.groupId) : [];
      const sessionsForThem = new Set(own.filter((s) => s.status !== 'Cancelled').map((s) => s.number)).size;
      const makeUps = siblings.filter((s) => s.id !== session.id && s.groupId !== session.groupId && s.status === 'Scheduled' && ms(s.startsAt) > at && ms(s.startsAt) < period.end && ms(s.startsAt) >= period.start).slice(0, 6);
      const hostGroups = {};
      if (toMiss.length) for (const s of makeUps) if (!(s.groupId in hostGroups)) hostGroups[s.groupId] = data(await tx.get(ref.group(s.groupId)));
      // H3: people an approved move excused (T26 excusedUids) get NotHeldForThem, final, unless they sent the form
      const excusedAnswered = {};
      for (const uid of exp.excused || []) {
        if (!(uid in marks)) marks[uid] = data(await tx.get(ref.mark(markIdFor(session.cohortId, uid, session.number))));
        const a = data(await tx.get(ref.answer(session.id, uid)));
        excusedAnswered[uid] = !!a && a.void !== true;
      }
      const toExcuse = (exp.excused || []).filter((u) => !excusedAnswered[u] && !(marks[u] && (CREDIT.includes(marks[u].value) || marks[u].value === MARK.NOT_HELD)));

      // ---- writes ----
      if (toFinal) {
        tx.update(ref.window(session.id), { state: 'Final', finalAt: stamp(at), updatedAt: stamp(at) });
        ev(tx, session.cohortId, 'window.final', SYSTEM, `sessions/${session.id}`, { window: win.state }, { window: 'Final' }, `${answered} of ${exp.all.length} sent the form`);
        const lowId = approvalIdFor('lowFormShare', session.id);
        if (win.teamConfirmed === true) tx.set(ref.approval(lowId), { state: 'Done', updatedAt: stamp(at) }, { merge: true });
      }
      const after = [];
      if (toFinal && typeof hooks.windowFinal === 'function') after.push(() => hooks.windowFinal({ cohortId: session.cohortId, sessionId: session.id }));
      const jobs = [];
      const base = { cohortId: session.cohortId, number: session.number, at };
      for (const uid of toCredit) {
        const visitor = exp.visitors.includes(uid);
        const prev = marks[uid];
        const m = writeMark(tx, { ...base, uid }, prev, { value: visitor ? MARK.ELSEWHERE : MARK.ATTENDED, final: true, sessionId: session.id, creditedSessionId: session.id, source: `answer:${session.id}_${uid}`, markFinalAt: null }, { type: 'mark.credit' });
        if (prev?.value === MARK.MISSED && prev.final === true) {
          const p = people[uid];
          after.push(...settle(tx, { cohort, member: p.member, marks: p.marks.map((x) => (x.id === m.id ? m : x)), sessions: p.sessions, removal: p.removal, at }));
        }
      }
      for (const uid of toExcuse) {
        writeMark(tx, { ...base, uid }, marks[uid], { value: MARK.NOT_HELD, final: true, sessionId: session.id, creditedSessionId: null, source: 'rule:excusedByMove', markFinalAt: null }, { type: 'mark.notHeldForThem', reason: 'excused by an approved move (LOGIC 2.9)' });
      }
      const missedEmail = normMode(S('auto.missedEmail')) ?? 'automatic';
      const track = (cohort.tracks || []).find((t) => t?.id === r.trackId) || null;
      for (const uid of toMiss) {
        const prev = marks[uid];
        const mk = writeMark(tx, { ...base, uid }, prev, { value: MARK.MISSED, final: false, sessionId: session.id, creditedSessionId: null, source: 'rule', missJudgedAt: stamp(at), markFinalAt: stamp(finalAt), missedEmailAt: null }, { type: 'mark.missJudged' });
        jobs.push({ key: jobKey(mk.id, 'markFinal', mk.version), runAt: finalAt, data: { job: JOBS.final, markId: mk.id, cohortId: session.cohortId } });
        // R7: no missed session email while a removal waits (or was put off with Not now)
        const member = members[uid];
        const removal = people[uid]?.removal;
        const quiet = member?.status === 'RemovalPending' || (removal && (removal.state === 'Waiting' || removal.state === 'NotNow'));
        if (quiet || missedEmail === 'off' || !member) continue;
        const zone = zoneFor(member, homeZone);
        const email = {
          template: TEMPLATES.missed,
          objectId: mk.id,
          version: mk.version,
          uid,
          zone,
          at: quietAt(S, at, zone),
          // facts, not text: T22 build() writes every time in the person's zone (G3, INTEGRATION-ALL C16)
          data: {
            cohortName: cohort.name || '',
            trackName: track?.name || '',
            number: session.number,
            startAt: ms(session.startsAt),
            ...(Number.isInteger(session.durationMin) ? { sessionMinutes: session.durationMin } : {}),
            misses: missesBefore[uid] + 1,
            maxMissed: getSetting(cohort, r.trackId, 'maxMissed'),
            sessionsForThem: Math.max(sessionsForThem, session.number),
            provisional: finalAt > at,
            ...(finalAt > at ? { markFinalAt: finalAt } : {}),
            makeups: makeUps
              .filter((s) => hostGroups[s.groupId])
              .map((s) => ({ name: hostGroups[s.groupId].name || '', startAt: ms(s.startsAt), sessionMinutes: Number.isInteger(s.durationMin) ? s.durationMin : 0, path: `${CLAIM_PATH}?makeUp=${encodeURIComponent(s.id)}` })),
            claimUntil: effectiveClose(win) + S('attendance.claimHours') * HOUR,
            claimPath: CLAIM_PATH,
          },
        };
        if (missedEmail === 'ask') {
          const id = approvalIdFor('missedEmail', mk.id);
          tx.set(ref.approval(id), { cohortId: session.cohortId, kind: 'missedEmail', subject: { markId: mk.id, uid }, payload: email, state: 'Waiting', powerNeeded: 'attendance', version: mk.version, askAgainAt: null, lockedBy: null, lockedAt: null, createdAt: stamp(at), updatedAt: stamp(at) });
          ev(tx, session.cohortId, 'needsYou.add', SYSTEM, `approvals/${id}`, null, { kind: 'missedEmail', state: 'Waiting' });
          continue;
        }
        mail(tx, cohort, email);
        tx.update(ref.mark(mk.id), { missedEmailAt: stamp(at) });
      }
      return { judged: true, missed: toMiss.length, credited: toCredit.length, markFinalAt: finalAt, jobs, after };
    });
    if (out.jobs) await enqueueAll(out.jobs);
    if (out.after) await runAfter(out.after);
    const { jobs: _j, after: _a, ...rest } = out;
    return rest;
  }

  // ----- a miss becomes final (E46f), then the participant record (2.4) and the removal item (E47) -----

  async function onMarkFinal({ key, data: d }) {
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const mark = data(await tx.get(ref.mark(d.markId)));
      if (!mark) return { skipped: 'no-mark' };
      if (!isCurrent(key, mark.version)) return { skipped: 'stale' };
      if (mark.value !== MARK.MISSED || mark.final === true) return { skipped: `mark ${mark.value}` };
      const cohort = await need(tx, ref.cohort(mark.cohortId), 'no-cohort');
      const session = data(await tx.get(ref.session(mark.sessionId)));
      const p = await readPerson(tx, mark.cohortId, mark.uid);
      const trackOf = p.member?.trackId ?? session?.trackId ?? null;
      const S = settingsFor(cohort, trackOf);
      // the make-ups may have moved since: compute markFinalAt again
      let due = ms(mark.markFinalAt);
      if (session) {
        const homeZone = await homeZoneOf(cohort);
        const siblings = await sameNumber(tx, { ...session, trackId: trackOf });
        const winMap = await windowsOf(tx, siblings.filter((s) => s.id !== session.id && MAKE_UP_STATES.includes(s.status)));
        const period = makeUpPeriod(session.startsAt, { homeZone, format: cohort.format });
        const upClose = makeUpCloseAt({ sessions: siblings, trackId: trackOf, number: mark.number, period, windows: winMap, windowHours: S('feedback.windowHours') });
        due = markFinalAt({ missJudgedAt: ms(mark.missJudgedAt), makeUpCloseAt: upClose });
      }
      if (due > at) {
        const next = markDoc(mark, { cohortId: mark.cohortId, uid: mark.uid, number: mark.number, at }, { markFinalAt: stamp(due) });
        tx.set(ref.mark(d.markId), next);
        ev(tx, mark.cohortId, 'mark.finalMoved', SYSTEM, `members/${mark.memberId}`, { mark: mark.number, markFinalAt: mark.markFinalAt }, { mark: mark.number, markFinalAt: stamp(due) });
        return { later: due, jobs: [{ key: jobKey(d.markId, 'markFinal', next.version), runAt: due, data: { job: JOBS.final, markId: d.markId, cohortId: mark.cohortId } }] };
      }
      const m = writeMark(tx, { cohortId: mark.cohortId, uid: mark.uid, number: mark.number, at }, mark, { final: true, finalAt: stamp(at) }, { type: 'mark.final' });
      const marks = p.marks.map((x) => (x.id === m.id ? m : x));
      const after = settle(tx, { cohort, member: p.member, marks, sessions: p.sessions, removal: p.removal, at });
      return { final: true, finalMisses: finalMisses(marks), after };
    });
    if (out.jobs) await enqueueAll(out.jobs);
    if (out.after) await runAfter(out.after);
    const { jobs: _j, after: _a, ...rest } = out;
    return rest;
  }

  // ----- an answer arrived (E49) -----

  // The instance a Moved check-in made from this one (checkin.js movedInstance), or null
  async function movedInstanceOf(sessionId) {
    const q = await db.collection('sessions').where('movedFromSessionId', '==', sessionId).get();
    const live = q.docs.map(data).filter((s) => HELD.includes(s.status));
    return live[0] ?? null;
  }

  async function onAnswer({ sessionId: answeredFor, uid }) {
    const at = now();
    // a form for a scheduled instance that was checked in Moved counts for the moved instance
    const first = data(await ref.session(answeredFor).get());
    const moved = first?.status === 'NotHeld' ? await movedInstanceOf(answeredFor) : null;
    const sessionId = moved ? moved.id : answeredFor;
    const out = await db.runTransaction(async (tx) => {
      const session = await need(tx, ref.session(sessionId), 'no-session');
      const cohort = await need(tx, ref.cohort(session.cohortId), 'no-cohort');
      const S = settingsFor(cohort, session.trackId ?? null);
      const win = data(await tx.get(ref.window(sessionId)));
      const answer = data(await tx.get(ref.answer(answeredFor, uid)));
      if (!answer || answer.void === true) fail('failed-precondition', 'no-answer');
      // I21: an answer to a Not held instance (or a void window) is feedback only
      if (session.status === 'NotHeld' || session.status === 'Cancelled' || !win || ['Void', 'Cancelled', 'Pending'].includes(win.state)) return { credited: false, why: 'notHeld' };
      const markId = markIdFor(session.cohortId, uid, session.number);
      const mark = data(await tx.get(ref.mark(markId)));
      // I18: one credit per session number; a second answer for k is feedback only
      if (mark && CREDIT.includes(mark.value) && mark.sessionId !== sessionId) return { credited: false, why: 'alreadyCredited' };
      if (mark && CREDIT.includes(mark.value) && mark.sessionId === sessionId) return { credited: true, unchanged: true };
      // a credit over a final miss (a make-up visit, or a G-A3 queued answer) settles the record again
      const p = mark?.value === MARK.MISSED && mark.final === true ? await readPerson(tx, session.cohortId, uid) : null;
      const visitor = (session.visitorUids || []).includes(uid);
      const m = writeMark(tx, { cohortId: session.cohortId, uid, number: session.number, at }, mark, {
        value: visitor ? MARK.ELSEWHERE : MARK.ATTENDED,
        final: win.state === 'Final',
        sessionId,
        creditedSessionId: sessionId,
        source: `answer:${answer.id}`,
        markFinalAt: null,
      }, { type: 'mark.credit' });
      const after = p ? settle(tx, { cohort, member: p.member, marks: p.marks.map((x) => (x.id === m.id ? m : x)), sessions: p.sessions, removal: p.removal, at }) : [];
      return { credited: true, value: m.value, final: m.final, after };
    });
    if (out.after) await runAfter(out.after);
    const { after: _a, ...rest } = out;
    return rest;
  }

  // ----- a check-in changed (E30, case 2, case 7, case 8) -----

  async function onCheckin({ sessionId }) {
    const at = now();
    const session0 = data(await ref.session(sessionId).get());
    if (!session0) fail('not-found', 'no-session');
    if (HELD.includes(session0.status)) return { judged: await judge({ sessionId }) };
    if (session0.status !== 'NotHeld') return { waiting: session0.status };
    const out = await db.runTransaction(async (tx) => {
      const session = await need(tx, ref.session(sessionId), 'no-session');
      const cohort = await need(tx, ref.cohort(session.cohortId), 'no-cohort');
      const S = settingsFor(cohort, session.trackId ?? null);
      const win = data(await tx.get(ref.window(sessionId)));
      const homeZone = await homeZoneOf(cohort);
      const decided = (await tx.get(db.collection('marks').where('sessionId', '==', sessionId))).docs.map(data).filter((m) => m.cohortId === session.cohortId);
      const people = {};
      for (const m of decided) {
        people[m.uid] = await readPerson(tx, session.cohortId, m.uid);
      }
      let voided = false;
      if (win && ['Open', 'Closed'].includes(win.state)) {
        if (check(feedbackWindow, win.state, 'Void', { actor: SYSTEM, now: at, event: 'notHeld', instanceState: 'NotHeld' }).ok) {
          tx.update(ref.window(sessionId), { state: 'Void', updatedAt: stamp(at) });
          ev(tx, session.cohortId, 'window.void', SYSTEM, `sessions/${sessionId}`, { window: win.state }, { window: 'Void' }, 'session not held');
          voided = true;
        }
      } else if (win && win.state === 'Final') {
        // G11 row Final -> Void (event notHeld, guard instanceNotHeld): the window says Void, T23 and T28 read state
        if (check(feedbackWindow, 'Final', 'Void', { actor: SYSTEM, now: at, event: 'notHeld', instanceState: 'NotHeld' }).ok) {
          tx.update(ref.window(sessionId), { state: 'Void', updatedAt: stamp(at) });
          ev(tx, session.cohortId, 'window.void', SYSTEM, `sessions/${sessionId}`, { window: 'Final' }, { window: 'Void' }, 'session changed to not held');
          voided = true;
        }
      }
      // case 7: the session counts for no one; every mark this instance decided goes back to Not yet (a new date or a
      // drop follows); anyone already told they missed it gets "please ignore"
      const after = [];
      for (const m of decided) {
        if (m.value === MARK.NOT_YET) continue;
        const wasFinalMiss = m.value === MARK.MISSED && m.final === true;
        const next = writeMark(tx, { cohortId: m.cohortId, uid: m.uid, number: m.number, at }, m, { value: MARK.NOT_YET, final: false, sessionId: null, creditedSessionId: null, source: 'rule:notHeld', markFinalAt: null }, { type: 'mark.reset', reason: 'session not held' });
        const p = people[m.uid];
        if (m.value === MARK.MISSED && m.missedEmailAt && p.member) {
          const zone = zoneFor(p.member, homeZone);
          mail(tx, cohort, { template: TEMPLATES.ignoreMissed, objectId: next.id, version: next.version, uid: m.uid, zone, at: quietAt(S, at, zone), data: { cohortName: cohort.name || '', number: m.number, startAt: ms(session.startsAt), coursePath: CLAIM_PATH } });
        }
        if (wasFinalMiss) after.push(...settle(tx, { cohort, member: p.member, marks: p.marks.map((x) => (x.id === next.id ? next : x)), sessions: p.sessions, removal: p.removal, at }));
      }
      return { voided, reset: decided.filter((m) => m.value !== MARK.NOT_YET).length, after };
    });
    await runAfter(out.after);
    const { after: _a, ...rest } = out;
    return rest;
  }

  // ----- the removal itself (E48): the approved Needs you item, or the Automatic hold when it runs out -----

  // RemovalPending -> Removed through the shared table (team: people + approve with the preview shown; system: the
  // Automatic mode), out of the group, the item Done, the removal email; Slack and calendar after the commit (jobs).
  async function runRemoval({ memberId, actor = SYSTEM, previewShown = false, key = null }) {
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const member = data(await tx.get(ref.member(memberId)));
      if (!member) return { done: false, why: 'no-member' };
      const removalId = approvalIdFor('removal', memberId);
      const removal = data(await tx.get(ref.approval(removalId)));
      if (key && removal && !isCurrent(key, removal.version)) return { done: false, why: 'stale' };
      if (member.status !== 'RemovalPending') return { done: false, why: `member ${member.status}` };
      const cohort = await need(tx, ref.cohort(member.cohortId), 'no-cohort');
      const group = member.groupId ? data(await tx.get(ref.group(member.groupId))) : null;
      const marks = await marksOf(tx, member.cohortId, member.uid);
      const sessions = await groupSessions(tx, member.groupId);
      const homeZone = await homeZoneOf(cohort);
      const mode = normMode(getSetting(cohort, member.trackId ?? null, 'auto.removeOutOfReach')) ?? 'ask';
      const c = actor.system ? { actor: SYSTEM, now: at, event: 'approve', mode } : { actor: tableActor(actor), now: at, event: 'approve', previewShown: previewShown === true };
      const ok = check(participant, 'RemovalPending', 'Removed', c);
      if (!ok.ok) return { done: false, why: ok.reason };
      tx.update(ref.member(memberId), { status: 'Removed', removedAt: stamp(at), updatedAt: stamp(at) });
      ev(tx, member.cohortId, 'member.statusChanged', actor, `members/${memberId}`, { status: 'RemovalPending' }, { status: 'Removed' }, 'removed: out of reach (E48)');
      if (group) tx.update(ref.group(group.id), { memberUids: (group.memberUids || []).filter((u) => u !== member.uid), updatedAt: stamp(at) });
      if (removal) {
        tx.set(ref.approval(removalId), { state: 'Done', outcome: 'removed', updatedAt: stamp(at), lockedBy: null, lockedAt: null }, { merge: true });
        ev(tx, member.cohortId, 'needsYou.decide', actor, `approvals/${removalId}`, { state: removal.state }, { state: 'Done' });
      }
      const zone = zoneFor(member, homeZone);
      const S = settingsFor(cohort, member.trackId ?? null);
      mail(tx, cohort, {
        template: TEMPLATES.removed,
        objectId: memberId,
        version: nextVersion(removal?.version),
        uid: member.uid,
        zone,
        at: quietAt(S, at, zone),
        data: { cohortName: cohort.name || '', misses: finalMisses(marks), sessionsForThem: new Set(sessions.filter((s) => s.status !== 'Cancelled').map((s) => s.number)).size, reapplyPath: REAPPLY_PATH },
      });
      const version = nextVersion(removal?.version);
      const objectRef = `members/${memberId}`;
      return {
        done: true,
        jobs: [
          { key: jobKey(memberId, 'removalSlack', version), runAt: at, data: { job: REMOVAL_JOBS.slack, objectRef, cohortId: member.cohortId, groupId: member.groupId ?? null } },
          { key: jobKey(memberId, 'removalCalendar', version), runAt: at, data: { job: REMOVAL_JOBS.calendar, objectRef, cohortId: member.cohortId, groupId: member.groupId ?? null, uid: member.uid, fromAt: at } },
        ],
      };
    });
    if (out.jobs) await enqueueAll(out.jobs);
    return { done: out.done, why: out.why ?? null };
  }

  // admin-api.js createAdminApi({ handlers }): Approve on a removal item runs it (the item's own check has passed:
  // people + approve). Not now and Decline stay admin-api's.
  const approvalHandlers = Object.freeze({
    removal: {
      approve: async ({ approval, actor }) => runRemoval({ memberId: approval?.subject?.memberId, actor: { ...actor, power: actor?.admin ? undefined : 'people' }, previewShown: true }),
    },
  });

  // ----- corrections (E50) and claims (E49a) -----

  // One correction inside a transaction the caller opened (all reads done): the correction record, the mark, the
  // event, the R10 notice and the settle.
  function applyCorrection(tx, { cohort, homeZone, person, mark, number, uid, to, reason, actor, at, claimId = null }) {
    const S = settingsFor(cohort, person.member?.trackId ?? null);
    const corrRef = db.collection('corrections').doc();
    const markId = markIdFor(cohort.id, uid, number);
    tx.set(corrRef, { cohortId: cohort.id, markId, memberId: memberIdOf(cohort.id, uid), number, from: mark?.value ?? MARK.NOT_YET, to, reason, by: actor.uid, byRole: actor.role ?? null, claimId, at: stamp(at), notified: !!person.member });
    const next = writeMark(tx, { cohortId: cohort.id, uid, number, at }, mark, { value: to, final: true, source: `correction:${corrRef.id}`, creditedSessionId: CREDIT.includes(to) ? (mark?.sessionId ?? null) : null, markFinalAt: null }, { type: 'mark.correct', actor, reason });
    if (person.member) {
      const zone = zoneFor(person.member, homeZone);
      mail(tx, cohort, { template: TEMPLATES.corrected, objectId: markId, version: next.version, uid, zone, at: quietAt(S, at, zone), data: { cohortName: cohort.name || '', number, startAt: correctedStartAt(person, mark, number), to, reason, coursePath: CLAIM_PATH } });
    }
    const after = settle(tx, { cohort, member: person.member, marks: [...person.marks.filter((x) => x.id !== next.id), next], sessions: person.sessions, removal: person.removal, at, actor });
    return { correctionId: corrRef.id, mark: next, after };
  }

  const cleanReason = (r) => (typeof r === 'string' ? r.trim() : '');
  // why an operator holding the power on paper is refused (the screen says which)
  const refusal = (actor, power = 'attendance') => {
    const onPaper = !!actor && !actor.admin && (actor.held || []).includes(power);
    return onPaper && actor.twoStep === false ? 'two-step' : onPaper && actor.open === false ? 'access-ended' : 'needs-attendance';
  };
  // LOGIC 4.2 / 4.3 "Correct a mark: not conflict": not about oneself, not about a member of a group one leads. An
  // admin may, with a reason of REASON_MIN or more (logged on the correction and the event).
  async function noConflict(actor, member, why) {
    let conflict = actor.uid === member.uid;
    const gid = member.groupId;
    if (!conflict && gid) conflict = (data(await ref.group(gid).get())?.facilitatorUids || []).includes(actor.uid);
    if (conflict && !(actor.admin === true && why.length >= REASON_MIN)) fail('permission-denied', 'conflict');
  }
  // the start of the instance that decided a mark (for the correction notice); 0 when none is known
  function correctedStartAt(person, mark, number) {
    const s = (person.sessions || []).find((x) => x.id === mark?.sessionId) || (person.sessions || []).find((x) => x.number === number);
    return ms(s?.startsAt) ?? 0;
  }

  async function correct({ auth, memberId, number, to, reason }) {
    if (!CORRECT_TO.includes(to)) fail('invalid-argument', 'bad-value');
    if (!Number.isInteger(number) || number < 1) fail('invalid-argument', 'bad-number');
    const why = cleanReason(reason);
    if (why.length < REASON_MIN) fail('invalid-argument', 'reason-too-short');
    const memberSnap = data(await ref.member(memberId).get());
    if (!memberSnap) fail('not-found', 'no-member');
    const actor = await actorFor(db, auth, memberSnap.cohortId);
    if (!teamHas(actor, 'attendance')) fail('permission-denied', refusal(actor));
    await noConflict(actor, memberSnap, why);
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const cohort = await need(tx, ref.cohort(memberSnap.cohortId), 'no-cohort');
      const S = settingsFor(cohort, memberSnap.trackId ?? null);
      const person = await readPerson(tx, cohort.id, memberSnap.uid);
      const mark = data(await tx.get(ref.mark(markIdFor(cohort.id, memberSnap.uid, number))));
      if (mark && mark.value === to && mark.final === true) return { unchanged: true, after: [] };
      const homeZone = await homeZoneOf(cohort);
      return applyCorrection(tx, { cohort, homeZone, person, mark, number, uid: memberSnap.uid, to, reason: why, actor: { ...actor, power: actor.admin ? undefined : 'attendance' }, at });
    });
    await runAfter(out.after);
    return { correctionId: out.correctionId ?? null, value: out.mark?.value ?? to, unchanged: out.unchanged === true };
  }

  async function claim({ auth, sessionId }) {
    if (!auth?.uid) fail('unauthenticated', 'sign-in');
    const uid = auth.uid;
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const session = await need(tx, ref.session(sessionId), 'no-session');
      const cohort = await need(tx, ref.cohort(session.cohortId), 'no-cohort');
      const group = await need(tx, ref.group(session.groupId), 'no-group');
      const S = settingsFor(cohort, session.trackId ?? group.trackId ?? null);
      const win = data(await tx.get(ref.window(sessionId)));
      const member = data(await tx.get(ref.member(memberIdOf(session.cohortId, uid))));
      if (!member || member.role !== 'participant') fail('permission-denied', 'not-a-participant');
      const mark = data(await tx.get(ref.mark(markIdFor(session.cohortId, uid, session.number))));
      if (!mark || mark.value !== MARK.MISSED || mark.sessionId !== sessionId) fail('failed-precondition', 'no-miss-here');
      const claimId = claimIdFor(sessionId, uid);
      const existing = data(await tx.get(ref.request(claimId)));
      if (existing) return { claimId, status: existing.status, unchanged: true, jobs: [] };
      const used = (await tx.get(db.collection('requests').where('cohortId', '==', session.cohortId).where('requesterUid', '==', uid).where('kind', '==', CLAIM_KIND))).docs.length;
      const facUids = [...new Set([...(group.facilitatorUids || []), ...(session.substituteUids || [])])];
      const facs = [];
      for (const f of facUids) facs.push(data(await tx.get(ref.member(memberIdOf(session.cohortId, f)))) ?? { uid: f });
      const homeZone = await homeZoneOf(cohort);
      const user = data(await tx.get(db.collection('users').doc(uid)));
      const memberName = firstNameOfRecord(user);
      const ok = check(attendanceClaim, null, 'Submitted', {
        actor: { self: true },
        now: at,
        claimUntil: effectiveClose(win) + S('attendance.claimHours') * HOUR,
        instanceState: session.status,
        claimsUsed: used,
        claimsPerCohort: S('attendance.claimsPerCohort'),
      });
      if (!ok.ok) fail('failed-precondition', ok.reason === 'guard:claim' ? (used >= S('attendance.claimsPerCohort') ? 'no-claims-left' : 'claim-closed') : ok.reason);
      tx.set(ref.request(claimId), {
        cohortId: session.cohortId,
        kind: CLAIM_KIND,
        status: 'Submitted',
        requesterUid: uid,
        memberId: member.id,
        payload: { sessionId, groupId: session.groupId, number: session.number, submittedAt: stamp(at) },
        version: 1,
        createdAt: stamp(at),
        updatedAt: stamp(at),
      });
      ev(tx, session.cohortId, 'claim.submit', { uid, role: 'participant' }, `requests/${claimId}`, null, { status: 'Submitted', session: session.number });
      for (const f of facs) {
        const zone = zoneFor(f, homeZone);
        mail(tx, cohort, { template: TEMPLATES.claimAsk, objectId: claimId, version: 1, uid: f.uid, zone, at: quietAt(S, at, zone), data: { cohortName: cohort.name || '', claimId, memberName, number: session.number, startAt: ms(session.startsAt), groupName: group.name || '', answerBy: at + CLAIM_ANSWER_HOURS * HOUR, claimPath: `/account/checkin?claim=${encodeURIComponent(claimId)}` } });
      }
      return { claimId, status: 'Submitted', jobs: [{ key: jobKey(claimId, 'claimEscalate', 1), runAt: at + CLAIM_ANSWER_HOURS * HOUR, data: { job: JOBS.claimEscalate, claimId, cohortId: session.cohortId } }] };
    });
    await enqueueAll(out.jobs);
    return { claimId: out.claimId, status: out.status, unchanged: out.unchanged === true };
  }

  // read a claim and everything its decision needs
  async function readClaim(tx, claimId) {
    const req = await need(tx, ref.request(claimId), 'no-claim');
    if (req.kind !== CLAIM_KIND) fail('not-found', 'no-claim');
    const session = await need(tx, ref.session(req.payload.sessionId), 'no-session');
    const cohort = await need(tx, ref.cohort(req.cohortId), 'no-cohort');
    const group = await need(tx, ref.group(session.groupId), 'no-group');
    const person = await readPerson(tx, req.cohortId, req.requesterUid);
    const mark = data(await tx.get(ref.mark(markIdFor(req.cohortId, req.requesterUid, req.payload.number))));
    const homeZone = await homeZoneOf(cohort);
    return { req, session, cohort, group, person, mark, homeZone };
  }

  async function answerClaim({ auth, claimId, confirm }) {
    if (!auth?.uid) fail('unauthenticated', 'sign-in');
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const c = await readClaim(tx, claimId);
      const S = settingsFor(c.cohort, c.session.trackId ?? c.group.trackId ?? null);
      const isFac = [...(c.group.facilitatorUids || []), ...(c.session.substituteUids || [])].includes(auth.uid);
      if (!isFac) fail('permission-denied', 'not-the-facilitator');
      const to = confirm ? 'Confirmed' : 'Declined';
      const ok = check(attendanceClaim, c.req.status, to, { actor: { facilitator: true }, now: at, event: 'answer' });
      if (!ok.ok) fail('failed-precondition', `claim-${c.req.status}`);
      const actor = { uid: auth.uid, role: 'facilitator' };
      tx.update(ref.request(claimId), { status: to, decidedBy: auth.uid, decidedAt: stamp(at), version: nextVersion(c.req.version), updatedAt: stamp(at) });
      ev(tx, c.req.cohortId, 'claim.answer', actor, `requests/${claimId}`, { status: c.req.status }, { status: to });
      if (confirm) {
        const r = applyCorrection(tx, { cohort: c.cohort, homeZone: c.homeZone, person: c.person, mark: c.mark, number: c.req.payload.number, uid: c.req.requesterUid, to: MARK.ATTENDED, reason: CLAIM_CONFIRM_REASON, actor, at, claimId });
        return { status: to, after: r.after };
      }
      if (c.person.member) {
        const zone = zoneFor(c.person.member, c.homeZone);
        mail(tx, c.cohort, { template: TEMPLATES.claimDeclined, objectId: claimId, version: nextVersion(c.req.version), uid: c.req.requesterUid, zone, at: quietAt(S, at, zone), data: { cohortName: c.cohort.name || '', kind: 'claim', number: c.req.payload.number, requestsPath: CLAIM_PATH } });
      }
      return { status: to, after: [] };
    });
    await runAfter(out.after);
    return { claimId, status: out.status };
  }

  async function onClaimEscalate({ key, data: d }) {
    const at = now();
    return db.runTransaction(async (tx) => {
      const req = data(await tx.get(ref.request(d.claimId)));
      if (!req) return { skipped: 'no-claim' };
      if (!isCurrent(key, req.version)) return { skipped: 'stale' };
      const ok = check(attendanceClaim, req.status, 'Escalated', { actor: SYSTEM, now: at, event: 'noAnswer', submittedAt: ms(req.payload?.submittedAt) });
      if (!ok.ok) return { skipped: ok.reason };
      const id = approvalIdFor(CLAIM_KIND, d.claimId);
      tx.update(ref.request(d.claimId), { status: 'Escalated', version: nextVersion(req.version), updatedAt: stamp(at) });
      ev(tx, req.cohortId, 'claim.escalate', SYSTEM, `requests/${d.claimId}`, { status: req.status }, { status: 'Escalated' }, `no answer in ${CLAIM_ANSWER_HOURS} hours`);
      tx.set(ref.approval(id), { cohortId: req.cohortId, kind: CLAIM_KIND, subject: { claimId: d.claimId, memberId: req.memberId, uid: req.requesterUid, sessionId: req.payload.sessionId }, payload: { number: req.payload.number }, state: 'Waiting', powerNeeded: 'attendance', askAgainAt: null, version: 1, lockedBy: null, lockedAt: null, createdAt: stamp(at), updatedAt: stamp(at) });
      ev(tx, req.cohortId, 'needsYou.add', SYSTEM, `approvals/${id}`, null, { kind: CLAIM_KIND, state: 'Waiting' });
      return { escalated: true };
    });
  }

  // The team decides an escalated claim (2.9: "the team decides"): a correction to Attended, or a decline
  async function decideClaim({ auth, claimId, confirm, reason }) {
    // sign in first, before any read: a signed-out caller learns nothing about which claims exist
    if (!auth?.uid) fail('unauthenticated', 'sign-in');
    if (typeof claimId !== 'string' || !claimId) fail('invalid-argument', 'no-claim');
    const req0 = data(await ref.request(claimId).get());
    if (!req0 || req0.kind !== CLAIM_KIND) fail('not-found', 'no-claim');
    const actor = await actorFor(db, auth, req0.cohortId);
    if (!teamHas(actor, 'attendance')) fail('permission-denied', refusal(actor));
    const why = cleanReason(reason) || (confirm ? CLAIM_CONFIRM_REASON.replace('facilitator', 'the team') : '');
    if (confirm && why.length < REASON_MIN) fail('invalid-argument', 'reason-too-short');
    await noConflict(actor, { cohortId: req0.cohortId, uid: req0.requesterUid, groupId: req0.payload?.groupId }, cleanReason(reason));
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const c = await readClaim(tx, claimId);
      const S = settingsFor(c.cohort, c.session.trackId ?? c.group.trackId ?? null);
      if (c.req.status !== 'Escalated') fail('failed-precondition', `claim-${c.req.status}`);
      if (c.req.decidedBy) return { status: 'Escalated', unchanged: true, after: [] };
      const id = approvalIdFor(CLAIM_KIND, claimId);
      const who = { ...actor, power: actor.admin ? undefined : 'attendance' };
      tx.update(ref.request(claimId), { decidedBy: auth.uid, decidedAt: stamp(at), reason: why || null, version: nextVersion(c.req.version), updatedAt: stamp(at) });
      tx.set(ref.approval(id), { state: confirm ? 'Done' : 'Declined', updatedAt: stamp(at) }, { merge: true });
      ev(tx, c.req.cohortId, 'needsYou.decide', who, `approvals/${id}`, { state: 'Waiting' }, { state: confirm ? 'Done' : 'Declined' }, why || undefined);
      if (confirm) {
        const r = applyCorrection(tx, { cohort: c.cohort, homeZone: c.homeZone, person: c.person, mark: c.mark, number: c.req.payload.number, uid: c.req.requesterUid, to: MARK.ATTENDED, reason: why, actor: who, at, claimId });
        return { status: 'Escalated', after: r.after };
      }
      if (c.person.member) {
        const zone = zoneFor(c.person.member, c.homeZone);
        mail(tx, c.cohort, { template: TEMPLATES.claimDeclined, objectId: claimId, version: nextVersion(c.req.version), uid: c.req.requesterUid, zone, at: quietAt(S, at, zone), data: { cohortName: c.cohort.name || '', kind: 'claim', number: c.req.payload.number, requestsPath: CLAIM_PATH } });
      }
      return { status: 'Escalated', after: [] };
    });
    await runAfter(out.after);
    return { claimId, decided: out.unchanged ? false : confirm ? 'confirmed' : 'declined' };
  }

  // ----- team window powers (2.8) -----

  async function teamWindow({ auth, sessionId, until, reason }, kind) {
    const why = cleanReason(reason);
    if (!why) fail('invalid-argument', 'reason-required');
    const s0 = data(await ref.session(sessionId).get());
    if (!s0) fail('not-found', 'no-session');
    const actor = await actorFor(db, auth, s0.cohortId);
    if (!teamHas(actor, 'attendance')) fail('permission-denied', refusal(actor));
    const at = now();
    const newClose = ms(until);
    if (!fin(newClose) || newClose <= at) fail('invalid-argument', 'bad-time');
    const out = await db.runTransaction(async (tx) => {
      const session = await need(tx, ref.session(sessionId), 'no-session');
      const win = await need(tx, ref.window(sessionId), 'no-window');
      const groupSnap = kind === 'reopen' ? await groupSessions(tx, session.groupId) : [];
      const eligibilityChecked = groupSnap.some((s) => s.eligibilityChecked === true);
      const from = win.state;
      const ctx = { actor: tableActor(actor), now: at, reason: why, closesAt: effectiveClose(win), newClosesAt: newClose, originalClosesAt: ms(win.originalClosesAt), reopenedBefore: win.reopened === true, eligibilityChecked };
      const ok = kind === 'stretch' ? check(feedbackWindow, from, 'Open', { ...ctx, event: 'stretch' }) : check(feedbackWindow, from, 'Open', { ...ctx, event: 'reopen' });
      if (!ok.ok) fail('failed-precondition', ok.reason);
      if (kind === 'reopen' && newClose > ms(win.originalClosesAt) + 7 * 24 * HOUR) fail('failed-precondition', 'too-late');
      const seq = (win.closeSeq ?? 0) + 1;
      tx.update(ref.window(sessionId), { state: 'Open', extendedUntil: stamp(newClose), closeSeq: seq, ...(kind === 'reopen' ? { reopened: true } : {}), updatedAt: stamp(at) });
      ev(tx, session.cohortId, `window.${kind}`, { ...actor, power: actor.admin ? undefined : 'attendance' }, `sessions/${sessionId}`, { window: from, closesAt: stamp(effectiveClose(win)) }, { window: 'Open', closesAt: stamp(newClose) }, why);
      return { jobs: closeJobs(session, seq, newClose) };
    });
    await enqueueAll(out.jobs);
    return { state: 'Open', closesAt: newClose };
  }

  async function confirmFormShare({ auth, sessionId, reason }) {
    const why = cleanReason(reason);
    if (!why) fail('invalid-argument', 'reason-required');
    const s0 = data(await ref.session(sessionId).get());
    if (!s0) fail('not-found', 'no-session');
    const actor = await actorFor(db, auth, s0.cohortId);
    if (!teamHas(actor, 'attendance')) fail('permission-denied', refusal(actor));
    const at = now();
    await db.runTransaction(async (tx) => {
      const win = await need(tx, ref.window(sessionId), 'no-window');
      if (win.teamConfirmed === true) return;
      tx.update(ref.window(sessionId), { teamConfirmed: true, updatedAt: stamp(at) });
      ev(tx, s0.cohortId, 'window.formShareConfirmed', { ...actor, power: actor.admin ? undefined : 'attendance' }, `sessions/${sessionId}`, { teamConfirmed: false }, { teamConfirmed: true }, why);
    });
    return { judged: await judge({ sessionId }) };
  }

  const handlers = Object.freeze({
    [JOBS.open]: onWindowOpen,
    [JOBS.close]: onWindowClose,
    [JOBS.judge]: ({ key, data: d }) => judge({ sessionId: d.sessionId, key, closeSeq: d.closeSeq ?? 0 }),
    [JOBS.final]: onMarkFinal,
    [JOBS.claimEscalate]: onClaimEscalate,
    [JOBS.removal]: ({ key, data: d }) => runRemoval({ memberId: d.memberId, key }),
  });

  const callables = Object.freeze({
    attendanceCorrect: (req) => correct({ auth: req.auth, ...(req.data || {}) }),
    attendanceClaim: (req) => claim({ auth: req.auth, sessionId: req.data?.sessionId }),
    attendanceClaimAnswer: (req) => answerClaim({ auth: req.auth, claimId: req.data?.claimId, confirm: req.data?.confirm === true }),
    attendanceClaimDecide: (req) => decideClaim({ auth: req.auth, claimId: req.data?.claimId, confirm: req.data?.confirm === true, reason: req.data?.reason }),
    attendanceWindowStretch: (req) => teamWindow({ auth: req.auth, ...(req.data || {}) }, 'stretch'),
    attendanceWindowReopen: (req) => teamWindow({ auth: req.auth, ...(req.data || {}) }, 'reopen'),
    attendanceConfirmHeld: (req) => confirmFormShare({ auth: req.auth, ...(req.data || {}) }),
  });

  // T26 requests.js and the dashboards: one session number's mark (INTEGRATION-ALL C20)
  async function markOf(tx, { cohortId, uid, number }) {
    const snap = await (tx ? tx.get(ref.mark(markIdFor(cohortId, uid, number))) : ref.mark(markIdFor(cohortId, uid, number)).get());
    const m = data(snap);
    return m ? { value: m.value, final: m.final === true, finalAt: ms(m.finalAt) ?? null, sessionId: m.sessionId ?? null } : null;
  }

  // The T04 shape (jobs.js register(job, { run(ctx) })): ctx.key and ctx.data are what the handlers read
  const jobSpecs = Object.freeze(Object.fromEntries(Object.entries(handlers).map(([job, fn]) => [job, { run: (ctx) => fn({ key: ctx.key, data: ctx.data }) }])));

  return {
    scheduleWindow,
    handlers,
    jobSpecs,
    markOf,
    runRemoval,
    approvalHandlers,
    onAnswer,
    onCheckin,
    judge: ({ sessionId }) => judge({ sessionId }),
    correct,
    claim,
    answerClaim,
    decideClaim,
    stretchWindow: (a) => teamWindow(a, 'stretch'),
    reopenWindow: (a) => teamWindow(a, 'reopen'),
    confirmFormShare,
    callables,
  };
}
