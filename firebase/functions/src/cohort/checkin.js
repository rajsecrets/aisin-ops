// Facilitator check-in for the cohort system (task T25; LOGIC.md 1.1 object 22, 2.7 instance lifecycle, 3.1
// automations 27 to 30, events E27 to E30, E34, E35, 4.3 "Check in", 5.3 checkin.* and notHeld.newDateDays, 5.8 rule
// 6, section 6 cases 1, 2, 3, 7, 8; SPEC "Facilitator check-in (R4, R5, R6)"; RULES-v2: Held, Moved or Not held, plus
// an optional note, no attendance ticks).
//
//   checkInView      what /account/checkin shows: the caller's check-ins that are due or still changeable, in their zone
//   submitCheckIn    save Held, Moved (with the real start, or without it) or Not held, with an optional note
//   undoCheckIn      within undo.seconds, the same person takes their last check-in back (LOGIC 3.3 rule 5)
//   onSessionWrite   the Firestore trigger: a check-in written straight through the rules (firestore.rules
//                    sessionCheckInOk) is applied the same way, or put back when it is not allowed
//   scheduleCheckin  E27, E28, E29 and the deadline: one job each per session version (moves bump the version)
//   jobs.*           the job handlers: ask (E27), reminder (E28), noCheckin (E29), deadline (PresumedHeld),
//                    newDateDue (E35), notHeldNotice (E30), decided (the team's decision told to the facilitators)
//   planCheckIn      the pure rule: given the instance, the log and one check-in, what happens
//
// Everything outside this file comes in through `deps` (BUILD-BRIEF: no real Google, email or Firebase here):
//
//   db           Firestore-like: doc(path); collection(name).where(f, op, v).get() -> { docs: [{ id, data() }] };
//                runTransaction(fn) with tx.get(ref), tx.set(ref, d), tx.update(ref, patch), tx.delete(ref)
//   now()        server time in ms (UTC); the browser clock is never trusted (LOGIC 0.1)
//   writeEvent(tx, { cohortId, type, actor, object, before, after, reason })   T02, in the same transaction
//   jobs         T04: enqueue({ key, name, runAt, payload }) (idempotent by key), cancel(key)
//   mail         T22 through the outbox: send({ template, cohortId, uid, zone, data, testMode, dedupeKey, urgent })
//   push         optional (G8 push.js createPushSender): send({ uid, cohortId, kind: 'checkin', title, body, path,
//                dedupeKey, testMode })
//   approvals    add(tx, { kind, cohortId, subject, payload, powerNeeded }); resolve(tx, { kind, subject, by, reason })
//                is optional (Needs you items this file can close itself: noCheckin, checkinConflict, lowFormShare)
//   deleteField  () -> the delete sentinel (FieldValue.delete) for putting a refused direct write back
//   actorFor     optional (auth, cohortId) -> { uid, admin, powers } (T10); defaults to attendance.js resolveActor,
//                the team.js rule (an operator's powers count only with 2-step and before the cohort's accessEndsAt)
//   twoStep      optional (auth) -> bool, team.js defaultTwoStep
//   formShare    optional async (session, sessionId) -> { sent, expected } from the feedback answers (T23, T24);
//                without it the G-A4 check is skipped and the page shows no count
//   nameOf       optional async (uid) -> first name, for "Nisha said Not held"
//   org          { homeZone } (never written in code, R8)
//
// Stored shapes:
//   sessions/{id}   shared/schemas/cohort.js sessionDoc: one instance. checkIn { result, note?, by, at, happenedAt? }
//                   is what a facilitator or the team writes; status follows LOGIC 2.7
//   groups/{id}     groupDoc: facilitatorUids, memberUids, name, schedule.tz, status
//   checkins/{id}   NEW, server only (the last rules block denies every browser read and write), one per session:
//                   { cohortId, groupId, history: [entry], current: checkIn | null, conflict, decidedByTeam,
//                     notHeldSince, movedTo, sent: { <dedupe key>: at }, updatedAt }
//                   entry = { result, note?, by, at, role, happenedAt?, fromStatus, toStatus, prevCurrent,
//                             prevConflict, prevDecidedByTeam, prevNotHeldSince, newSessionId?, added: [kinds] }
//                   This is the "history (every change)" of LOGIC object 22 and the marker that makes the trigger
//                   and the callable apply each check-in once.
//
// Times shown to a person are written by shared/time.js in their zone: their saved zone, then the zone the page sends,
// then the group's zone, then the home zone.

import { check, instance as instanceTable } from '../../shared/logic/index.js';
import { getSetting } from '../../shared/settings.js';
import { CHECKIN_EARLY_MINUTES } from '../../shared/logic/session.js';
import { atLocalTime, formatDateTime, isZone, sessionEnd, feedbackWindow, zoneAbbr } from '../../shared/time.js';
import { resolveActor } from './attendance.js';
import { MODE, normaliseMode, testModeOn } from './jobs.js';
import { dedupeKey, jobKey } from './keys.js';
import { firstNameOfRecord } from './names.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const RESULT = Object.freeze({ HELD: 'Held', MOVED: 'Moved', NOT_HELD: 'NotHeld' });
const RESULTS = Object.values(RESULT);
// the statuses a check-in may be written in (cohort-limits SESSION.checkInStatuses, the rules say the same)
export const CHECKIN_STATUSES = Object.freeze(['Live', 'Ended', 'Unconfirmed', 'Held', 'PresumedHeld', 'NotHeld']);
export const NOTE_MAX = 500;
const HISTORY_MAX = 50;
// a Moved start may be at most this long before the scheduled one (a call held days early is a different session)
export const MOVED_BACK_DAYS = 7;
// LOGIC 5.8 rule 6 (proposed, review facilitator F10): a Moved window stays open until now + 6 hours if that is later
export const MOVED_WINDOW_MIN_HOURS = 6;
const LIST_MAX = 10;
const IN_MAX = 30;

export const COLLECTION = 'checkins';
export const TEMPLATES = Object.freeze({
  ask: 'cohort/checkinAsk',
  reminder: 'cohort/checkinReminder',
  notHeld: 'cohort/notHeldNotice',
  decided: 'cohort/checkinDecided',
});
// the job names T04 registers (the key part is lower camel, keys.js)
// (no dots: jobs.js JOB_NAME is /^[a-z][A-Za-z0-9]{0,59}$/, INTEGRATION-ALL C06)
export const JOB_NAMES = Object.freeze({
  ask: 'checkinAsk',
  reminder: 'checkinReminder',
  noCheckin: 'checkinNoCheckin',
  deadline: 'checkinDeadline',
  newDateDue: 'checkinNewDateDue',
  notHeldNotice: 'checkinNotHeldNotice',
  decided: 'checkinDecided',
});
// T24's hook: marks, voids, judged misses and correction emails follow every change of a check-in (E46, E50, case 7).
// registerCohortJobs maps it to attendance.onCheckin (C21). Held for undo.seconds, so an undo cancels it (H4).
export const ATTENDANCE_HOOK = 'attendanceCheckinChanged';

// ---------- errors ----------

export class CheckinError extends Error {
  constructor(code, message = code, details) {
    super(message);
    this.name = 'CheckinError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

const HTTPS = {
  unauthenticated: 'unauthenticated',
  'not-found': 'not-found',
  'not-yours': 'permission-denied',
  'bad-input': 'invalid-argument',
  'bad-time': 'invalid-argument',
  'note-needed': 'invalid-argument',
  'too-early': 'failed-precondition',
  'not-open': 'failed-precondition',
  'deadline-passed': 'failed-precondition',
  'team-decided': 'failed-precondition',
  'moved-done': 'failed-precondition',
  'not-allowed': 'failed-precondition',
  'undo-ended': 'failed-precondition',
};

export function toHttpsError(e, HttpsError) {
  if (e instanceof CheckinError) return new HttpsError(HTTPS[e.code] || 'failed-precondition', e.code, { code: e.code, ...(e.details || {}) });
  return e;
}

// ---------- small helpers ----------

// An instant from what Firestore or a test hands back: ms, Date or Timestamp (toMillis)
export function ms(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  return null;
}

const SYSTEM = 'system';
const sessionPath = (id) => `sessions/${id}`;
const logPath = (id) => `${COLLECTION}/${id}`;
const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;

const modeOf = (cohort, trackId, key) => {
  try {
    return normaliseMode(getSetting(cohort, trackId ?? null, key));
  } catch {
    return MODE.OFF;
  }
};
const setting = (cohort, trackId, key) => getSetting(cohort, trackId ?? null, key);

async function read(tx, deps, path) {
  const snap = await tx.get(deps.db.doc(path));
  return snap.exists ? snap.data() : null;
}

function needUid(caller) {
  const uid = caller?.uid;
  if (typeof uid !== 'string' || !uid) throw new CheckinError('unauthenticated');
  return uid;
}

function homeZone(deps, cohort) {
  const z = cohort?.homeZone || deps.org?.homeZone;
  if (!isZone(z)) throw new Error('checkin: the org home zone is not set (org.homeZone)');
  return z;
}

function zoneFor(deps, cohort, ...candidates) {
  for (const z of candidates) if (isZone(z)) return z;
  return homeZone(deps, cohort);
}

// The facts of one instance, from its record and the cohort settings (shared/time.js does the arithmetic)
export function timesOf(session, cohort) {
  const startAt = ms(session.startsAt);
  const minutes = session.durationMin;
  const windowHours = setting(cohort, session.trackId, 'feedback.windowHours');
  const endAt = sessionEnd(startAt, minutes);
  const { closesAt } = feedbackWindow(startAt, windowHours);
  const deadlineHours = setting(cohort, session.trackId, 'checkin.deadlineHours');
  return {
    startAt,
    endAt,
    opensAt: endAt - CHECKIN_EARLY_MINUTES * MINUTE,
    closesAt,
    reminderAt: endAt + setting(cohort, session.trackId, 'checkin.reminderHours') * HOUR,
    deadlineAt: ms(session.checkInDeadlineAt) ?? closesAt + deadlineHours * HOUR,
    windowHours,
    deadlineHours,
  };
}

// Held stays Held; Moved and Not held both mean the scheduled instance did not happen (LOGIC 2.7 Ended to NotHeld)
export const effectiveResult = (result) => (result === RESULT.HELD ? 'Held' : 'NotHeld');

// The facilitators of this instance (lead, co, substitute): they may check in (rules: substitute or leadsGroup)
export const facilitatorsOf = (session, group) => [...new Set([...(group?.facilitatorUids || []), ...(session?.substituteUids || [])])];
// Who is asked: "Check-in goes to the substitute" (SPEC substitutes) when there is one, else the group's facilitators
export const askedOf = (session, group) => (session?.substituteUids?.length ? [...session.substituteUids] : [...(group?.facilitatorUids || [])]);

// LOGIC 4.2 has(): the same rule as team.js (2-step, accessEndsAt), one helper for attendance, check-in and requests
const defaultActorFor = (deps, auth, cohortId) => resolveActor(deps.db, auth, cohortId, { now: deps.now(), ...(deps.twoStep ? { twoStep: deps.twoStep } : {}) });

async function teamOf(deps, auth, cohortId) {
  const who = typeof deps.actorFor === 'function' ? await deps.actorFor(auth, cohortId) : await defaultActorFor(deps, auth, cohortId);
  if (!who) return null;
  return who.admin === true || (who.powers || []).includes('sessions') ? who : null;
}

const eventActor = (uid, role, who) => (role === 'team' ? { uid, role: who?.admin ? 'admin' : 'operator', ...(who?.admin ? {} : { power: 'sessions' }) } : { uid, role: 'facilitator' });

// The latest result of each facilitator since the team last decided (case 1: different results make a conflict)
function latestByFacilitator(history) {
  const out = new Map();
  for (const e of history) {
    if (e.role === 'team') out.clear();
    else if (e.role === 'facilitator') out.set(e.by, effectiveResult(e.result));
  }
  return out;
}

// ---------- the rule (pure) ----------

// What one check-in does. Refusals come back as { ok: false, code }.
//   session  the instance record; log the checkins/{id} record (or null); input { result, note, by, at, happenedAt }
//   role     'facilitator' or 'team'; times from timesOf(); eligibilityChecked: the group's eligibility check ran
//   share    { sent, expected } or null; minShare the attendance.minFormShare percent; confirmLow: the facilitator
//            already answered "Was it held?" with yes (a direct write through the rules can not be asked)
export function planCheckIn({ session, log, input, role, times, now, eligibilityChecked = false, share = null, minShare = 25, confirmLow = false, canAsk = true }) {
  const no = (code, details) => ({ ok: false, code, ...(details ? { details } : {}) });
  if (!input || !RESULTS.includes(input.result)) return no('bad-input');
  if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > NOTE_MAX)) return no('bad-input');
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  const status = session.status;
  if (!CHECKIN_STATUSES.includes(status)) return no('not-open');
  if (now < times.opensAt) return no('too-early');
  const L = log || {};
  if (role === 'facilitator') {
    if (now >= times.deadlineAt) return no('deadline-passed');
    if (L.decidedByTeam) return no('team-decided');
  } else if (role === 'team') {
    if (!note) return no('note-needed');
  } else return no('not-yours');
  if (L.movedTo) return no('moved-done');

  let happenedAt = null;
  if (input.result === RESULT.MOVED && input.happenedAt != null) {
    happenedAt = ms(input.happenedAt);
    if (happenedAt == null || happenedAt > now || happenedAt < times.startAt - MOVED_BACK_DAYS * DAY) return no('bad-time');
  }

  const target = effectiveResult(input.result);
  const history = [...(L.history || []), { by: input.by, role, result: input.result }];
  const views = role === 'facilitator' ? latestByFacilitator(history) : new Map();
  const conflict = role === 'facilitator' && new Set(views.values()).size > 1;

  // the state the instance moves to, checked against the LOGIC 2.7 table
  let to;
  if (conflict && status === 'Unconfirmed') to = status;
  else if (conflict) {
    // G11 row Ended, Held, NotHeld to Unconfirmed (event checkinConflict, guard conflict: before checkinDeadlineAt)
    const from = status === 'Live' ? 'Ended' : status;
    const r = check(instanceTable, from, 'Unconfirmed', { actor: { system: true }, event: 'checkinConflict', checkinConflict: true, now, checkinDeadlineAt: times.deadlineAt });
    if (!r.ok) return no('not-allowed', { reason: r.reason });
    to = 'Unconfirmed';
  } else if (status === target) to = status;
  else if (status === 'PresumedHeld' && target === 'Held') to = status; // counts as Held already; the table has no row
  else {
    const from = status === 'Live' ? 'Ended' : status; // a check-in from 15 minutes before the end counts as after it
    const event = ['Ended', 'Unconfirmed'].includes(from) ? 'checkin' : 'change';
    const actor = role === 'team' ? { powers: ['sessions'] } : { facilitator: true };
    const r = check(instanceTable, from, target, {
      actor,
      event,
      now,
      endAt: times.endAt,
      checkinDeadlineAt: times.deadlineAt,
      reason: note,
      eligibilityChecked: eligibilityChecked === true,
    });
    // after a conflict the instance is Unconfirmed; a facilitator who then agrees with the other settles it
    if (!r.ok) return no('not-allowed', { reason: r.reason });
    to = target;
  }

  // G-A4 (case 3): Held with too few forms asks the facilitator once; if they keep Held, the team is told
  let lowShare = false;
  if (target === 'Held' && !conflict && share && share.expected > 0 && (share.sent * 100) / share.expected < minShare) {
    if (role === 'facilitator' && canAsk && !confirmLow) return { ok: false, code: 'low-share', ask: { sent: share.sent, expected: share.expected } };
    lowShare = role === 'facilitator';
  }

  const was = status === 'Live' ? 'Ended' : status;
  const add = [];
  const resolve = [];
  if (conflict && !L.conflict) add.push('checkinConflict');
  if (!conflict && L.conflict) resolve.push('checkinConflict');
  if (lowShare) add.push('lowFormShare');
  if (!conflict && (target === 'NotHeld' || role === 'team')) resolve.push('lowFormShare');
  if (!conflict && ['Unconfirmed', 'PresumedHeld'].includes(was)) resolve.push('noCheckin');

  const becameNotHeld = to === 'NotHeld' && status !== 'NotHeld';
  const leftNotHeld = status === 'NotHeld' && to !== 'NotHeld';
  const newInstance = happenedAt != null && to === 'NotHeld';
  return {
    ok: true,
    to,
    from: status,
    target,
    note,
    happenedAt,
    conflict,
    add,
    resolve,
    newInstance,
    // E30: the group hears "not held, new date coming"; E34: a new date is due, unless Moved gave the real start
    notHeldNotice: becameNotHeld && !newInstance,
    newDateDue: becameNotHeld && !newInstance,
    cancelNewDate: leftNotHeld,
    teamDecision: role === 'team',
    statusChanged: to !== status,
  };
}

// What the session record may hold: the note stays in checkins/ (server only), because members read sessions
const noNote = (c) => { if (!c) return c; const { note, ...rest } = c; return rest; };

// The new instance a Moved check-in with the real start makes (LOGIC 5.8 rule 6, case 8). It happened, so it is Held;
// its window runs W hours from the real start, or until now + 6 hours if that is later.
export function movedInstance({ session, sessionId, happenedAt, checkIn, times, now }) {
  const closesAt = Math.max(happenedAt + times.windowHours * HOUR, now + MOVED_WINDOW_MIN_HOURS * HOUR);
  const id = `${sessionId}-m${session.version ?? 1}`.slice(0, 100);
  const doc = {
    cohortId: session.cohortId,
    groupId: session.groupId,
    ...(session.trackId ? { trackId: session.trackId } : {}),
    number: session.number,
    startsAt: new Date(happenedAt),
    durationMin: session.durationMin,
    status: 'Held',
    version: 1,
    checkIn: { ...noNote(checkIn), result: RESULT.HELD },
    checkInDeadlineAt: new Date(closesAt + times.deadlineHours * HOUR),
    ...(session.substituteUids?.length ? { substituteUids: [...session.substituteUids] } : {}),
    movedFrom: new Date(times.startAt),
    // T24: forms already sent for the scheduled instance count for this one (sim S1 bug 5)
    movedFromSessionId: sessionId,
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };
  return { id, doc, opensAt: happenedAt, closesAt };
}

// ---------- applying one check-in (shared by the callable and the trigger) ----------

async function apply(deps, { sessionId, input, role, who, source, confirmLow = false }) {
  const now = deps.now();
  const after = [];
  const res = await deps.db.runTransaction(async (tx) => {
    const session = await read(tx, deps, sessionPath(sessionId));
    if (!session) throw new CheckinError('not-found');
    const [group, cohort, log] = [await read(tx, deps, `groups/${session.groupId}`), await read(tx, deps, `cohorts/${session.cohortId}`), await read(tx, deps, logPath(sessionId))];
    if (!cohort) throw new CheckinError('not-found');
    // the trigger may fire twice, and fires for the callable's own write: each check-in is applied once
    if (source === 'write' && log && ms(log.current?.at) === ms(input.at) && log.current?.by === input.by) return { skipped: 'applied' };
    const times = timesOf(session, cohort);
    const share = typeof deps.formShare === 'function' ? await deps.formShare(session, sessionId) : null;
    const plan = planCheckIn({
      session,
      log,
      input,
      role,
      times,
      now,
      eligibilityChecked: group?.status === 'Finished',
      share,
      minShare: setting(cohort, session.trackId, 'attendance.minFormShare'),
      confirmLow,
      canAsk: source === 'call',
    });
    const ref = deps.db.doc(sessionPath(sessionId));
    const object = sessionPath(sessionId);
    if (!plan.ok) {
      if (source === 'write') {
        // put the refused write back: the last applied check-in, or none
        const prev = log?.current || null;
        tx.update(ref, { checkIn: noNote(prev) ?? deps.deleteField(), updatedAt: new Date(now) });
        await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'session.checkInRefused', actor: eventActor(input.by, role, who), object, before: { checkIn: input.result }, after: { checkIn: prev?.result ?? null }, reason: plan.code });
        return { refused: plan.code };
      }
      if (plan.code === 'low-share') return { ask: 'lowFormShare', ...plan.ask };
      throw new CheckinError(plan.code, plan.code, plan.details);
    }

    const checkIn = { result: input.result, ...(plan.note ? { note: plan.note } : {}), by: input.by, at: new Date(ms(input.at)), ...(plan.happenedAt != null ? { happenedAt: new Date(plan.happenedAt) } : {}) };
    const L = log || { cohortId: session.cohortId, groupId: session.groupId, history: [], current: null, conflict: false, decidedByTeam: false, notHeldSince: null, movedTo: null, sent: {} };
    const notHeldSince = plan.to === 'NotHeld' ? (L.notHeldSince ?? (plan.from === 'NotHeld' ? null : ms(input.at))) : null;
    let moved = null;
    if (plan.newInstance) moved = movedInstance({ session, sessionId, happenedAt: plan.happenedAt, checkIn, times, now });
    const entry = {
      result: input.result,
      ...(plan.note ? { note: plan.note } : {}),
      by: input.by,
      at: new Date(ms(input.at)),
      role,
      ...(plan.happenedAt != null ? { happenedAt: new Date(plan.happenedAt) } : {}),
      fromStatus: plan.from,
      toStatus: plan.to,
      prevCurrent: L.current ?? null,
      prevConflict: !!L.conflict,
      prevDecidedByTeam: !!L.decidedByTeam,
      prevNotHeldSince: L.notHeldSince ?? null,
      ...(moved ? { newSessionId: moved.id } : {}),
      added: plan.add,
    };
    const next = {
      ...L,
      history: [...(L.history || []), entry].slice(-HISTORY_MAX),
      current: checkIn,
      conflict: plan.conflict,
      decidedByTeam: L.decidedByTeam || plan.teamDecision,
      notHeldSince,
      movedTo: moved ? moved.id : L.movedTo ?? null,
      sent: L.sent || {},
      updatedAt: new Date(now),
    };

    // writes (every read is above)
    const patch = { updatedAt: new Date(now) };
    if (source === 'call') patch.checkIn = noNote(checkIn); // the note lives in checkins/{id}.current and history
    if (plan.statusChanged) patch.status = plan.to;
    tx.update(ref, patch);
    tx.set(deps.db.doc(logPath(sessionId)), next);
    const actor = eventActor(input.by, role, who);
    await deps.writeEvent(tx, {
      cohortId: session.cohortId,
      type: 'session.checkIn',
      actor,
      object,
      before: { status: plan.from, checkIn: L.current?.result ?? null },
      after: { status: plan.to, checkIn: input.result, ...(plan.happenedAt != null ? { happenedAt: plan.happenedAt } : {}) },
      ...(plan.note && role === 'team' ? { reason: plan.note.slice(0, 200) } : {}),
    });
    if (moved) {
      tx.set(deps.db.doc(sessionPath(moved.id)), moved.doc);
      await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'session.movedAfter', actor, object: sessionPath(moved.id), before: null, after: { status: 'Held', number: session.number, startsAt: plan.happenedAt, from: sessionId } });
    }
    const subject = object;
    for (const kind of plan.add) {
      await deps.approvals.add(tx, {
        kind,
        cohortId: session.cohortId,
        subject,
        payload: { groupId: session.groupId, groupName: group?.name || '', number: session.number, startsAt: times.startAt, ...(kind === 'lowFormShare' && share ? { sent: share.sent, expected: share.expected } : {}), ...(kind === 'checkinConflict' ? { results: Object.fromEntries(latestByFacilitator(next.history)) } : {}) },
        powerNeeded: 'sessions',
      });
      await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'needsYou.add', actor: SYSTEM, object: subject, before: null, after: { kind } });
    }
    if (typeof deps.approvals.resolve === 'function') {
      for (const kind of plan.resolve) await deps.approvals.resolve(tx, { kind, subject, by: input.by, reason: role === 'team' ? 'team decided' : 'checked in' });
    }

    // jobs after the writes are queued (each is idempotent by its key, so a retried transaction is safe)
    const base = { cohortId: session.cohortId, sessionId };
    const undoMs = setting(cohort, session.trackId, 'undo.seconds') * 1000;
    if (plan.notHeldNotice) after.push(['enqueue', { key: jobKey(sessionId, 'checkinNotHeldNotice', notHeldSince), name: JOB_NAMES.notHeldNotice, runAt: now + undoMs, payload: { ...base, notHeldSince } }]);
    if (plan.newDateDue) {
      const days = setting(cohort, session.trackId, 'notHeld.newDateDays');
      after.push(['enqueue', { key: jobKey(sessionId, 'checkinNewDateDue', notHeldSince), name: JOB_NAMES.newDateDue, runAt: ms(input.at) + days * DAY, payload: { ...base, notHeldSince } }]);
    }
    if (plan.cancelNewDate && L.notHeldSince != null) {
      after.push(['cancel', jobKey(sessionId, 'checkinNewDateDue', L.notHeldSince)]);
      after.push(['cancel', jobKey(sessionId, 'checkinNotHeldNotice', L.notHeldSince)]);
    }
    if (plan.teamDecision && (L.conflict || L.history?.some((e) => e.role === 'facilitator'))) {
      after.push(['enqueue', { key: jobKey(sessionId, 'checkinDecided', ms(input.at)), name: JOB_NAMES.decided, runAt: now, payload: { ...base, at: ms(input.at) } }]);
    }
    if (plan.statusChanged || moved) {
      after.push(['enqueue', {
        key: jobKey(sessionId, 'checkinChanged', ms(input.at)),
        name: ATTENDANCE_HOOK,
        runAt: now + undoMs, // H4: after the undo window, so an undo (which cancels this key) leaves attendance alone
        payload: { ...base, from: plan.from, to: plan.to, ...(moved ? { newSessionId: moved.id, opensAt: moved.opensAt, closesAt: moved.closesAt } : {}) },
      }]);
    }
    return {
      ok: true,
      status: plan.to,
      result: input.result,
      conflict: plan.conflict,
      ...(moved ? { newSessionId: moved.id } : {}),
      undoSeconds: undoMs / 1000,
    };
  });
  for (const [op, arg] of after) {
    if (op === 'enqueue') await deps.jobs.enqueue(arg);
    else await deps.jobs.cancel(arg);
  }
  return res;
}

// Who the caller is for this instance: 'facilitator' (lead, co or substitute) or 'team' (admin, or sessions power)
async function roleFor(deps, auth, session, group) {
  if (facilitatorsOf(session, group).includes(auth.uid)) return { role: 'facilitator', who: null };
  const who = await teamOf(deps, auth, session.cohortId);
  if (who) return { role: 'team', who };
  throw new CheckinError('not-yours');
}

async function readPlain(deps, path) {
  const snap = await deps.db.doc(path).get();
  return snap.exists ? snap.data() : null;
}

function checkSessionId(id) {
  if (typeof id !== 'string' || !SAFE_ID.test(id)) throw new CheckinError('bad-input');
  return id;
}

// The real start of a Moved session, as the facilitator typed it in their zone: { date: 'YYYY-MM-DD', time: 'HH:MM' }
export function happenedFrom(data, zone) {
  const h = data?.happened;
  if (h == null) return null;
  if (!isZone(zone) || typeof h.date !== 'string' || typeof h.time !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(h.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(h.time)) {
    throw new CheckinError('bad-time');
  }
  try {
    return atLocalTime(h.date, h.time, zone);
  } catch {
    throw new CheckinError('bad-time');
  }
}

// ---------- callables ----------

// data: { sessionId, result, note?, happened?: { date, time }, zone?, confirmLow? }
export async function submitCheckIn(deps, caller, data = {}) {
  const uid = needUid(caller);
  const sessionId = checkSessionId(data.sessionId);
  if (!RESULTS.includes(data.result)) throw new CheckinError('bad-input');
  if (data.note !== undefined && data.note !== null && typeof data.note !== 'string') throw new CheckinError('bad-input');
  const note = typeof data.note === 'string' ? data.note : undefined;
  if (note && note.length > NOTE_MAX) throw new CheckinError('bad-input');
  const session = await readPlain(deps, sessionPath(sessionId));
  if (!session) throw new CheckinError('not-found');
  const group = await readPlain(deps, `groups/${session.groupId}`);
  const { role, who } = await roleFor(deps, caller, session, group);
  let happenedAt = null;
  if (data.result === RESULT.MOVED && data.happened != null) {
    const cohort = await readPlain(deps, `cohorts/${session.cohortId}`);
    const m = await readPlain(deps, `members/${session.cohortId}_${uid}`);
    happenedAt = happenedFrom(data, zoneFor(deps, cohort, m?.tz, data.zone, group?.schedule?.tz));
  }
  const input = { result: data.result, note, by: uid, at: deps.now(), ...(happenedAt != null ? { happenedAt } : {}) };
  return apply(deps, { sessionId, input, role, who, source: 'call', confirmLow: data.confirmLow === true });
}

// The same person takes their last check-in back within undo.seconds: the instance returns to where it was, a Moved
// instance made by it is removed, and its notice and new date jobs are cancelled (LOGIC 3.3 rule 5).
export async function undoCheckIn(deps, caller, data = {}) {
  const uid = needUid(caller);
  const sessionId = checkSessionId(data.sessionId);
  const now = deps.now();
  const cancels = [];
  const res = await deps.db.runTransaction(async (tx) => {
    const session = await read(tx, deps, sessionPath(sessionId));
    const log = await read(tx, deps, logPath(sessionId));
    if (!session || !log?.history?.length) throw new CheckinError('not-found');
    const cohort = await read(tx, deps, `cohorts/${session.cohortId}`);
    const e = log.history[log.history.length - 1];
    if (e.by !== uid) throw new CheckinError('not-yours');
    const undoMs = setting(cohort, session.trackId, 'undo.seconds') * 1000;
    if (now - ms(e.at) > undoMs) throw new CheckinError('undo-ended');
    const moved = e.newSessionId ? await read(tx, deps, sessionPath(e.newSessionId)) : null;
    const ref = deps.db.doc(sessionPath(sessionId));
    tx.update(ref, { status: e.fromStatus, checkIn: noNote(e.prevCurrent) ?? deps.deleteField(), updatedAt: new Date(now) });
    tx.set(deps.db.doc(logPath(sessionId)), {
      ...log,
      history: log.history.slice(0, -1),
      current: e.prevCurrent ?? null,
      conflict: !!e.prevConflict,
      decidedByTeam: !!e.prevDecidedByTeam,
      notHeldSince: e.prevNotHeldSince ?? null,
      movedTo: e.newSessionId ? null : log.movedTo ?? null,
      updatedAt: new Date(now),
    });
    if (moved) tx.delete(deps.db.doc(sessionPath(e.newSessionId)));
    const object = sessionPath(sessionId);
    await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'session.checkInUndone', actor: eventActor(uid, e.role, null), object, before: { status: session.status, checkIn: e.result }, after: { status: e.fromStatus, checkIn: e.prevCurrent?.result ?? null } });
    if (typeof deps.approvals.resolve === 'function') for (const kind of e.added || []) await deps.approvals.resolve(tx, { kind, subject: object, by: uid, reason: 'undone' });
    const since = log.notHeldSince;
    if (since != null && e.prevNotHeldSince == null) {
      cancels.push(jobKey(sessionId, 'checkinNotHeldNotice', since), jobKey(sessionId, 'checkinNewDateDue', since));
    }
    cancels.push(jobKey(sessionId, 'checkinDecided', ms(e.at)), jobKey(sessionId, 'checkinChanged', ms(e.at)));
    return { ok: true, status: e.fromStatus };
  });
  for (const k of cancels) await deps.jobs.cancel(k);
  return res;
}

// What one instance looks like on the page, for this person
async function itemFor(deps, { sessionId, session, group, cohort, log, uid, role, zone, now }) {
  const times = timesOf(session, cohort);
  const cur = log?.current || session.checkIn || null;
  const mine = (log?.history || []).filter((e) => e.by === uid).pop() || null;
  let state = 'due';
  if (now < times.opensAt) state = 'early';
  else if (log?.decidedByTeam && role === 'facilitator') state = 'decided';
  else if (log?.conflict) state = 'conflict';
  else if (cur) state = 'saved';
  if (role === 'facilitator' && now >= times.deadlineAt && state !== 'decided') state = cur ? 'closed' : 'missed';
  const canChange = ['due', 'saved', 'conflict'].includes(state) && !log?.movedTo;
  const item = {
    sessionId,
    groupName: group?.name || '',
    number: session.number,
    status: session.status,
    when: formatDateTime(times.startAt, zone),
    state,
    role,
    canChange,
    result: cur?.result ?? null,
    note: cur?.note ?? '',
    ...(cur?.happenedAt ? { happenedText: formatDateTime(ms(cur.happenedAt), zone) } : {}),
    mine: mine ? mine.result : null,
    changeUntil: role === 'facilitator' ? formatDateTime(times.deadlineAt, zone) : null,
    noteNeeded: role === 'team',
  };
  if (session.status === 'NotHeld' && log?.notHeldSince != null && !log?.movedTo) {
    const days = setting(cohort, session.trackId, 'notHeld.newDateDays');
    item.newDateBy = formatDateTime(log.notHeldSince + days * DAY, zone);
    // T26 owns the new date picker (G-M rules, clash checks)
    // the requests page needs the cohort to load (REVIEW-CODE-2 M5); T26 newSessionDate saves it
    item.newDatePath = `/account/requests?kind=newDate&session=${encodeURIComponent(sessionId)}&cohort=${encodeURIComponent(session.cohortId)}`;
  }
  if (log?.conflict) {
    const views = latestByFacilitator(log.history || []);
    item.others = [];
    for (const [by, r] of views) if (by !== uid) item.others.push({ name: (typeof deps.nameOf === 'function' && (await deps.nameOf(by))) || '', result: r });
  }
  if (typeof deps.formShare === 'function' && state !== 'early') {
    const s = await deps.formShare(session, sessionId);
    if (s && s.expected > 0) item.formShare = { sent: s.sent, expected: s.expected, open: now < times.closesAt };
  }
  return item;
}

// The instances this facilitator checks in for: their groups' sessions and the ones they cover as a substitute
async function dueFor(deps, uid) {
  const out = new Map();
  const groups = await deps.db.collection('groups').where('facilitatorUids', 'array-contains', uid).get();
  const gids = groups.docs.map((d) => d.id);
  const gmap = new Map(groups.docs.map((d) => [d.id, d.data()]));
  for (let i = 0; i < gids.length; i += IN_MAX) {
    const chunk = gids.slice(i, i + IN_MAX);
    const s = await deps.db.collection('sessions').where('groupId', 'in', chunk).where('status', 'in', CHECKIN_STATUSES).get();
    for (const d of s.docs) out.set(d.id, d.data());
  }
  const subs = await deps.db.collection('sessions').where('substituteUids', 'array-contains', uid).get();
  for (const d of subs.docs) if (CHECKIN_STATUSES.includes(d.data().status)) out.set(d.id, d.data());
  return { sessions: out, groups: gmap };
}

// data: { sessionId? (a link from the ask email), zone? (the browser's) }
export async function checkInView(deps, caller, data = {}) {
  const uid = needUid(caller);
  const now = deps.now();
  let entries;
  let groups = new Map();
  if (data.sessionId != null) {
    const id = checkSessionId(data.sessionId);
    const s = await readPlain(deps, sessionPath(id));
    if (!s) throw new CheckinError('not-found');
    entries = [[id, s]];
  } else {
    const r = await dueFor(deps, uid);
    entries = [...r.sessions];
    groups = r.groups;
  }
  const cohorts = new Map();
  const items = [];
  let zone = null;
  for (const [sessionId, session] of entries) {
    if (!cohorts.has(session.cohortId)) cohorts.set(session.cohortId, await readPlain(deps, `cohorts/${session.cohortId}`));
    const cohort = cohorts.get(session.cohortId);
    if (!cohort) continue;
    const group = groups.get(session.groupId) || (await readPlain(deps, `groups/${session.groupId}`));
    const { role } = await roleFor(deps, caller, session, group);
    const log = await readPlain(deps, logPath(sessionId));
    const m = await readPlain(deps, `members/${session.cohortId}_${uid}`);
    const z = zoneFor(deps, cohort, m?.tz, data.zone, group?.schedule?.tz);
    zone = zone || z;
    const times = timesOf(session, cohort);
    // the list shows what is due or still changeable; a single link shows its session whatever its state
    if (data.sessionId == null && (now < times.opensAt || (role === 'facilitator' && now >= times.deadlineAt))) continue;
    items.push({ ...(await itemFor(deps, { sessionId, session, group, cohort, log, uid, role, zone: z, now })), startAt: times.startAt });
  }
  items.sort((a, b) => b.startAt - a.startAt);
  const list = items.slice(0, LIST_MAX).map(({ startAt, ...rest }) => rest);
  zone = zone || zoneFor(deps, null, data.zone);
  return { zone, zoneAbbr: zoneAbbr(now, zone), items: list };
}

// ---------- the trigger ----------

// The Firestore onDocumentUpdated handler for sessions/{sessionId}. A browser write may change only checkIn and
// updatedAt (rules), so a write that also changed the status came from this file and is already applied.
export async function onSessionWrite(deps, { sessionId, before, after }) {
  if (!after?.checkIn || !before) return { skipped: 'no-checkin' };
  if (before.status !== after.status) return { skipped: 'server-write' };
  const a = after.checkIn;
  const b = before.checkIn;
  if (b && b.result === a.result && b.by === a.by && ms(b.at) === ms(a.at) && (b.note || '') === (a.note || '')) return { skipped: 'same' };
  const group = await readPlain(deps, `groups/${after.groupId}`);
  let role = null;
  let who = null;
  if (facilitatorsOf(after, group).includes(a.by)) role = 'facilitator';
  else {
    who = await teamOf(deps, { uid: a.by }, after.cohortId);
    role = who ? 'team' : 'nobody';
  }
  const input = { result: a.result, ...(a.note !== undefined ? { note: a.note } : {}), by: a.by, at: ms(a.at), ...(a.happenedAt ? { happenedAt: ms(a.happenedAt) } : {}) };
  return apply(deps, { sessionId, input, role, who, source: 'write' });
}

// ---------- the timers ----------

// E27 at the end, E28 at the end + checkin.reminderHours, E29 at the window close, PresumedHeld at checkInDeadlineAt.
// Keys carry the session version: a moved session (version + 1) gets new jobs and the old ones do nothing (I42).
export function schedulePlan(sessionId, session, cohort) {
  const t = timesOf(session, cohort);
  const v = session.version ?? 1;
  const payload = { cohortId: session.cohortId, sessionId, version: v };
  return [
    { key: jobKey(sessionId, 'checkinAsk', v), name: JOB_NAMES.ask, runAt: t.endAt, payload },
    { key: jobKey(sessionId, 'checkinReminder', v), name: JOB_NAMES.reminder, runAt: t.reminderAt, payload },
    { key: jobKey(sessionId, 'checkinNoCheckin', v), name: JOB_NAMES.noCheckin, runAt: t.closesAt, payload },
    { key: jobKey(sessionId, 'checkinDeadline', v), name: JOB_NAMES.deadline, runAt: t.deadlineAt, payload },
  ];
}

export async function scheduleCheckin(deps, sessionId) {
  const session = await readPlain(deps, sessionPath(checkSessionId(sessionId)));
  if (!session) throw new CheckinError('not-found');
  const cohort = await readPlain(deps, `cohorts/${session.cohortId}`);
  const plan = schedulePlan(sessionId, session, cohort);
  for (const j of plan) await deps.jobs.enqueue(j);
  return plan;
}

// One message to one person, once per dedupe key: sent first (the outbox dedupes a retry), then marked in the log
async function tell(deps, { cohort, session, uid, template, data, key, zone, urgent = true, automation }) {
  const testMode = testModeOn(cohort, automation);
  await deps.mail.send({ template, cohortId: session.cohortId, uid, zone, data, testMode, dedupeKey: key, urgent });
  if (deps.push && typeof deps.push.send === 'function' && data.pushTitle) {
    await deps.push.send({ uid, cohortId: session.cohortId, ...(session.trackId ? { trackId: session.trackId } : {}), kind: 'checkin', title: data.pushTitle, body: data.pushBody || '', path: data.path, dedupeKey: key, testMode });
  }
}

async function zoneOfPerson(deps, cohort, session, group, uid) {
  const m = await readPlain(deps, `members/${session.cohortId}_${uid}`);
  return zoneFor(deps, cohort, m?.tz, group?.schedule?.tz);
}

const stale = (session, version) => !session || (session.version ?? 1) !== version;
const checkPath = (sessionId) => `/account/checkin?session=${encodeURIComponent(sessionId)}`;
// where a member sees their group (T27 Course page)
const GROUP_PATH = '/account/course';
// the result line of cohort-checkin-decided: Held, PresumedHeld, NotHeld or Moved (G3 facts)
const decidedResult = (session, e) => (e.result === RESULT.MOVED ? 'Moved' : session.status === 'PresumedHeld' ? 'PresumedHeld' : effectiveResult(e.result));

// Send one kind of message to a list of people, skipping any already marked in the log, then mark them
async function sendAll(deps, { sessionId, session, cohort, group, uids, template, automation, version, keyName, dataFor, eventType }) {
  const log = await readPlain(deps, logPath(sessionId));
  const sent = [];
  for (const uid of uids) {
    const key = dedupeKey(keyName, sessionId.slice(0, 100), version, uid);
    if (log?.sent?.[key]) continue;
    const zone = await zoneOfPerson(deps, cohort, session, group, uid);
    await tell(deps, { cohort, session, uid, template, data: dataFor(zone), key, zone, automation });
    sent.push(key);
  }
  if (!sent.length) return 0;
  const now = deps.now();
  await deps.db.runTransaction(async (tx) => {
    const L = (await read(tx, deps, logPath(sessionId))) || { cohortId: session.cohortId, groupId: session.groupId, history: [], current: null, conflict: false, decidedByTeam: false, notHeldSince: null, movedTo: null, sent: {} };
    tx.set(deps.db.doc(logPath(sessionId)), { ...L, sent: { ...(L.sent || {}), ...Object.fromEntries(sent.map((k) => [k, new Date(now)])) }, updatedAt: new Date(now) });
    await deps.writeEvent(tx, { cohortId: session.cohortId, type: eventType, actor: SYSTEM, object: sessionPath(sessionId), before: null, after: { template, count: sent.length } });
  });
  return sent.length;
}

// Move a still Scheduled or Live instance on to Ended once its end has passed (LOGIC 2.7, system rows), in a tx
async function endIfDue(deps, tx, sessionId, session, now, times) {
  let status = session.status;
  const steps = [];
  if (status === 'Scheduled' && check(instanceTable, 'Scheduled', 'Live', { actor: { system: true }, event: 'startAt', now, startAt: times.startAt }).ok) steps.push(['Scheduled', 'Live']);
  if ((status === 'Live' || steps.length) && check(instanceTable, 'Live', 'Ended', { actor: { system: true }, event: 'endAt', now, endAt: times.endAt }).ok) steps.push(['Live', 'Ended']);
  if (!steps.length) return status;
  status = steps[steps.length - 1][1];
  tx.update(deps.db.doc(sessionPath(sessionId)), { status, updatedAt: new Date(now) });
  for (const [from, to] of steps) await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'session.statusChanged', actor: SYSTEM, object: sessionPath(sessionId), before: { status: from }, after: { status: to } });
  return status;
}

export const jobs = {
  // E27: the instance ended; the check-in is live. Ask its facilitators, in their zone (urgent: no night wait)
  async ask(deps, { sessionId, version }) {
    const now = deps.now();
    const r = await deps.db.runTransaction(async (tx) => {
      const session = await read(tx, deps, sessionPath(sessionId));
      if (stale(session, version)) return { skipped: 'stale' };
      const cohort = await read(tx, deps, `cohorts/${session.cohortId}`);
      const times = timesOf(session, cohort);
      const status = await endIfDue(deps, tx, sessionId, session, now, times);
      return { session: { ...session, status }, cohort, times };
    });
    if (r.skipped) return r;
    const { session, cohort } = r;
    if (session.checkIn || !['Ended', 'Live'].includes(session.status)) return { skipped: 'not-due' };
    if (modeOf(cohort, session.trackId, 'auto.checkinAsk') === MODE.OFF) return { skipped: 'off' };
    const group = await readPlain(deps, `groups/${session.groupId}`);
    const n = await sendAll(deps, {
      sessionId, session, cohort, group, uids: askedOf(session, group), template: TEMPLATES.ask, automation: 'auto.checkinAsk', version, keyName: 'checkinAsk', eventType: 'email.checkinAsk',
      dataFor: () => ({ cohortName: cohort?.name || '', groupName: group?.name || '', number: session.number, startAt: r.times.startAt, ...(Number.isInteger(session.durationMin) ? { sessionMinutes: session.durationMin } : {}), ...(isZone(group?.schedule?.tz) ? { groupZone: group.schedule.tz } : {}), checkinPath: checkPath(sessionId), changeUntil: r.times.deadlineAt, path: checkPath(sessionId), pushTitle: 'Did the session happen?', pushBody: `${group?.name || 'Your group'}, session ${session.number}. One tap: Held, Moved or Not held.` }),
    });
    return { sent: n };
  },

  // E28: one reminder at the end + checkin.reminderHours, only when nobody has checked in
  async reminder(deps, { sessionId, version }) {
    const session = await readPlain(deps, sessionPath(sessionId));
    if (stale(session, version)) return { skipped: 'stale' };
    if (session.checkIn || !['Live', 'Ended', 'Unconfirmed'].includes(session.status)) return { skipped: 'not-due' };
    const cohort = await readPlain(deps, `cohorts/${session.cohortId}`);
    if (modeOf(cohort, session.trackId, 'auto.checkinReminder') === MODE.OFF) return { skipped: 'off' };
    const group = await readPlain(deps, `groups/${session.groupId}`);
    const t = timesOf(session, cohort);
    const n = await sendAll(deps, {
      sessionId, session, cohort, group, uids: askedOf(session, group), template: TEMPLATES.reminder, automation: 'auto.checkinReminder', version, keyName: 'checkinReminder', eventType: 'email.checkinReminder',
      dataFor: () => ({ cohortName: cohort?.name || '', groupName: group?.name || '', number: session.number, startAt: t.startAt, ...(Number.isInteger(session.durationMin) ? { sessionMinutes: session.durationMin } : {}), ...(isZone(group?.schedule?.tz) ? { groupZone: group.schedule.tz } : {}), checkinPath: checkPath(sessionId), closesAt: t.deadlineAt, path: checkPath(sessionId) }),
    });
    return { sent: n };
  },

  // E29: the window closed with no check-in. Unconfirmed (misses wait) and, unless Off, a noCheckin item in Needs you
  async noCheckin(deps, { sessionId, version }) {
    const now = deps.now();
    return deps.db.runTransaction(async (tx) => {
      const session = await read(tx, deps, sessionPath(sessionId));
      if (stale(session, version)) return { skipped: 'stale' };
      const cohort = await read(tx, deps, `cohorts/${session.cohortId}`);
      const group = await read(tx, deps, `groups/${session.groupId}`);
      const t = timesOf(session, cohort);
      if (session.checkIn) return { skipped: 'checked-in' };
      const status = await endIfDue(deps, tx, sessionId, session, now, t);
      if (!check(instanceTable, status, 'Unconfirmed', { actor: { system: true }, event: 'windowClosed', now, closesAt: t.closesAt, checkedIn: false }).ok) return { skipped: 'not-due' };
      const object = sessionPath(sessionId);
      tx.update(deps.db.doc(object), { status: 'Unconfirmed', updatedAt: new Date(now) });
      await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'session.statusChanged', actor: SYSTEM, object, before: { status }, after: { status: 'Unconfirmed' }, reason: 'no check-in at the window close' });
      if (modeOf(cohort, session.trackId, 'auto.noCheckinFlag') === MODE.OFF) return { status: 'Unconfirmed', flagged: false };
      await deps.approvals.add(tx, { kind: 'noCheckin', cohortId: session.cohortId, subject: object, payload: { groupId: session.groupId, groupName: group?.name || '', number: session.number, startsAt: t.startAt, facilitatorUids: askedOf(session, group) }, powerNeeded: 'sessions' });
      await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'needsYou.add', actor: SYSTEM, object, before: null, after: { kind: 'noCheckin' } });
      return { status: 'Unconfirmed', flagged: true };
    });
  },

  // checkin.deadlineAt: still no check-in, so PresumedHeld (counts as Held for marks); the team flag stays (case 2).
  // An Unconfirmed instance with a check-in on it is a conflict: it waits for the team.
  async deadline(deps, { sessionId, version }) {
    const now = deps.now();
    const r = await deps.db.runTransaction(async (tx) => {
      const session = await read(tx, deps, sessionPath(sessionId));
      if (stale(session, version)) return { skipped: 'stale' };
      const cohort = await read(tx, deps, `cohorts/${session.cohortId}`);
      const t = timesOf(session, cohort);
      if (session.checkIn || session.status !== 'Unconfirmed') return { skipped: 'not-due' };
      if (!check(instanceTable, 'Unconfirmed', 'PresumedHeld', { actor: { system: true }, event: 'checkinDeadlineAt', now, checkinDeadlineAt: t.deadlineAt }).ok) return { skipped: 'early' };
      const object = sessionPath(sessionId);
      tx.update(deps.db.doc(object), { status: 'PresumedHeld', updatedAt: new Date(now) });
      await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'session.statusChanged', actor: SYSTEM, object, before: { status: 'Unconfirmed' }, after: { status: 'PresumedHeld' }, reason: 'no check-in by the deadline' });
      return { status: 'PresumedHeld', cohortId: session.cohortId };
    });
    if (r.status) await deps.jobs.enqueue({ key: jobKey(sessionId, 'checkinChanged', ms(now)), name: ATTENDANCE_HOOK, runAt: now, payload: { cohortId: r.cohortId, sessionId, from: 'Unconfirmed', to: 'PresumedHeld' } });
    return r.status ? { status: r.status } : r;
  },

  // E35: no new date within notHeld.newDateDays of the Not held: the team sets one or drops the session
  async newDateDue(deps, { sessionId, notHeldSince }) {
    return deps.db.runTransaction(async (tx) => {
      const session = await read(tx, deps, sessionPath(sessionId));
      const log = await read(tx, deps, logPath(sessionId));
      if (!session || session.status !== 'NotHeld' || log?.notHeldSince !== notHeldSince || log?.movedTo) return { skipped: 'stale' };
      const cohort = await read(tx, deps, `cohorts/${session.cohortId}`);
      if (modeOf(cohort, session.trackId, 'auto.newDateAfterNotHeld') === MODE.OFF) return { skipped: 'off' };
      // a new instance of the same session number, made after the Not held (T26's new date), settles it
      const later = await deps.db.collection('sessions').where('groupId', '==', session.groupId).get();
      const found = later.docs.some((d) => {
        const s = d.data();
        return d.id !== sessionId && s.number === session.number && !['Cancelled', 'NotHeld'].includes(s.status) && (ms(s.createdAt) ?? 0) >= notHeldSince;
      });
      if (found) return { skipped: 'has-new-date' };
      const group = await read(tx, deps, `groups/${session.groupId}`);
      const object = sessionPath(sessionId);
      await deps.approvals.add(tx, { kind: 'notHeldNoDate', cohortId: session.cohortId, subject: object, payload: { groupId: session.groupId, groupName: group?.name || '', number: session.number, notHeldAt: notHeldSince }, powerNeeded: 'sessions' });
      await deps.writeEvent(tx, { cohortId: session.cohortId, type: 'needsYou.add', actor: SYSTEM, object, before: null, after: { kind: 'notHeldNoDate' } });
      return { flagged: true };
    });
  },

  // E30: "Session N was not held. A new date is coming", to the group's members in their zone. Held for undo.seconds
  // after the check-in; a check-in changed back to Held in that time stops it.
  async notHeldNotice(deps, { sessionId, notHeldSince }) {
    const session = await readPlain(deps, sessionPath(sessionId));
    const log = await readPlain(deps, logPath(sessionId));
    if (!session || session.status !== 'NotHeld' || log?.notHeldSince !== notHeldSince || log?.movedTo) return { skipped: 'stale' };
    const cohort = await readPlain(deps, `cohorts/${session.cohortId}`);
    const group = await readPlain(deps, `groups/${session.groupId}`);
    const t = timesOf(session, cohort);
    // the email names who picks the new date (owner answer 4): the group's facilitators by first name
    const leaders = [];
    for (const u of [...new Set([...(group?.facilitatorUids || []), ...(session.substituteUids || [])])]) {
      const n = firstNameOfRecord(await readPlain(deps, `users/${u}`));
      if (n) leaders.push(n);
    }
    const n = await sendAll(deps, {
      sessionId, session, cohort, group, uids: group?.memberUids || [], template: TEMPLATES.notHeld, automation: null, version: notHeldSince, keyName: 'notHeldNotice', eventType: 'email.notHeldNotice',
      dataFor: () => ({ cohortName: cohort?.name || '', groupName: group?.name || '', number: session.number, startAt: t.startAt, groupPath: GROUP_PATH, ...(leaders.length ? { facilitators: leaders } : {}) }),
    });
    return { sent: n };
  },

  // The team decided a check-in (a conflict, a late one, a change): both facilitators are told (case 1)
  async decided(deps, { sessionId, at }) {
    const session = await readPlain(deps, sessionPath(sessionId));
    const log = await readPlain(deps, logPath(sessionId));
    const e = (log?.history || []).find((x) => ms(x.at) === at && x.role === 'team');
    if (!session || !e) return { skipped: 'stale' };
    const cohort = await readPlain(deps, `cohorts/${session.cohortId}`);
    const group = await readPlain(deps, `groups/${session.groupId}`);
    const t = timesOf(session, cohort);
    const n = await sendAll(deps, {
      sessionId, session, cohort, group, uids: facilitatorsOf(session, group), template: TEMPLATES.decided, automation: null, version: at, keyName: 'checkinDecided', eventType: 'email.checkinDecided',
      dataFor: () => ({ cohortName: cohort?.name || '', groupName: group?.name || '', number: session.number, startAt: t.startAt, checkinPath: checkPath(sessionId), result: decidedResult(session, e), ...(e.note ? { note: e.note } : {}) }),
    });
    return { sent: n };
  },
};

// ---------- for the coordinator's wiring ----------

// Each takes the onCall request ({ auth, data }) and returns plain data; errors are CheckinError (toHttpsError)
export function callables(deps) {
  const wrap = (fn) => (request) => fn(deps, request?.auth, request?.data || {});
  return { checkInView: wrap(checkInView), submitCheckIn: wrap(submitCheckIn), undoCheckIn: wrap(undoCheckIn) };
}

// The job handlers by the name T04 registers them under
export function jobHandlers(deps) {
  return Object.fromEntries(Object.entries(JOB_NAMES).map(([k, name]) => [name, (payload) => jobs[k](deps, payload)]));
}

// The same handlers in the T04 shape: runner.register(name, spec) with spec.run(ctx) reading ctx.data (one shape for
// every module, BUILD-BRIEF T04). Each handler checks its own automation mode and test mode.
export function jobSpecs(deps) {
  return Object.fromEntries(Object.entries(JOB_NAMES).map(([k, name]) => [name, { run: (ctx) => jobs[k](deps, ctx.data) }]));
}
