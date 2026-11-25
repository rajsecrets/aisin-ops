// Requests of the cohort system v2 (task T26; LOGIC.md 2.9, 4.3, 4.4, 5.5, 5.7, 5.8, events E31, E31b, E39 to E45,
// E76; DECISIONS-v3 B4, R1, R10, R13, R16). One service for every request a participant or a facilitator makes:
//
//   participant   oneWeekSwitch (switchWeek)      join another group of the same track for one session (E39)
//                 permanentSwitch (switchGroup)   a new group for good, with a reason (E40, E41; B4: never a flat no)
//                 trackChange (switchTrack)       another track, only where the cohort allows it; always the team
//                 nextCohort (defer)              keep a place for the next cohort (E43, I36)
//   facilitator   move                            move one session of their group, with the clash checks G-M1 to G-M8
//                                                 (E31); a time not everyone can make becomes a request (E31b)
//                 substitute                      Need a substitute for one or more future sessions (E44, E45, E76)
//
//   const rq = createRequests({ db, writeEvent, scheduler, ... })
//   rq.callables        bodies for index.js to wrap in onCall (INTEGRATION-T26.md lists them)
//   rq.executors        undo executors for T16: 'request.cancelSwitch', 'session.move'
//   rq.onTimer(data)    the T04 job runner's handler: switchEffective, requestAge, subFlag, subExpire
//   rq.onHostFinal / rq.onHostGone   called by T24 when a host window goes Final, or a host is NotHeld or Cancelled
//   rq.onSessionMoved   called after any move (ours, E36, T25's Moved): visits and substitutes re-checked (G-M7)
//   rq.offerNextCohort  T19's hook: the team offers the next cohort to a Not placed person
//
// Records (stage 1 shapes, shared/schemas/cohort.js, plus what T23 and T24 read):
//   requests/{id}            kind switchWeek | switchGroup | switchTrack | defer | substitute | move, status by
//                            shared/logic request tables (canMove before every change), payload, version + 1 on
//                            every change so an old timer never acts. Kind 'move' needs adding to REQUEST.kinds
//                            (INTEGRATION-T26.md).
//   visits/{ownSessionId}_{uid}  the one-week switch as T23 reads it: { hostSessionId, state Booked | Cancelled |
//                            Lapsed }, so the person is "away" from their own instance and a visitor of the host.
//   sessions/{id}            visitorUids (G-V2, at most visitorCap, in the transaction), substituteUids, startsAt and
//                            version on a move, movedFrom.
//   groups/{id}, members/{cohortId}_{uid}   memberUids, groupId, trackId, groupJoinedAt on a switch.
//   approvals/{kind}_{requestId}   the Needs you item (I30: one per subject and kind while Waiting).
//   outbox/{dedupeKey}       every email, created once, in the recipient's zone; testMode copied from the cohort.
//   events/{id}              one entry per change, through T02's writeEvent, in the same transaction.
//
// Automations (LOGIC 3.1): auto.switchOneWeek, auto.switchWithSpace, auto.switchNeedsLook, auto.moveNextCohort,
// auto.substituteRequest, auto.substituteAdded, auto.noSubstituteFlag. Automatic does it; Ask me first makes the Needs
// you item and waits; Off does nothing by itself (the team sees the request in its list). Dry run (cohort.dryRun[key])
// reads and plans but writes nothing.
//
// Times: every time a person reads goes through shared/time.js in their zone with the zone's name, and the group's
// own time beside it when the zones differ. No date, zone or cohort id is written in this file (R8, R14).
//
// Nothing here talks to Google, Slack or a mail server: calendar and Slack are optional hooks (T20, T21) called after
// the commit with an idempotent key; mail goes to the outbox (T22 templates, T04 sender).

// shared/ is copied into firebase/functions/shared/ by tools/bundle-shared.mjs (never edit the copy)
import {
  canMove,
  check,
  move as moveTable,
  nextCohort as nextCohortTable,
  oneWeekSwitch,
  participant,
  permanentSwitch,
  substitute as subTable,
  trackChange as trackTable,
} from '../../shared/logic/index.js';
import { SESSION } from '../../shared/schemas/cohort-limits.js';
import { getSetting } from '../../shared/settings.js';
import { addDaysInZone, addDaysToDate, atLocalTime, formatDateTime, formatForPerson, isZone, localDate, weeklyEmailAt, zoneAbbr, zonedParts } from '../../shared/time.js';
import { resolveActor } from './attendance.js';
import { testModeOn } from './jobs.js';
import { firstNameOfRecord } from './names.js';
import { dedupeKey, isCurrent, jobKey, nextVersion } from './keys.js';
import { fitsHours, ms, seatCount, seatsLeft } from './notplaced.js';
import { defaultTwoStep } from './team.js';
import { resolveAnchor } from './waitlist.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ---------- names ----------

// LOGIC 2.9 type -> the stored kind (REQUEST.kinds in cohort-limits.js)
export const KINDS = Object.freeze({
  oneWeekSwitch: 'switchWeek',
  permanentSwitch: 'switchGroup',
  trackChange: 'switchTrack',
  nextCohort: 'defer',
  substitute: 'substitute',
  move: 'move',
});
export const TABLES = Object.freeze({
  switchWeek: oneWeekSwitch,
  switchGroup: permanentSwitch,
  switchTrack: trackTable,
  defer: nextCohortTable,
  substitute: subTable,
  move: moveTable,
});
// the power the team needs to decide each kind, beside approve (LOGIC 4.3)
export const POWER = Object.freeze({ switchWeek: 'groups', switchGroup: 'groups', switchTrack: 'groups', defer: 'groups', substitute: 'sessions', move: 'sessions' });
// the Needs you kind of each (LOGIC 1.1 object 30)
export const APPROVAL = Object.freeze({ switchGroup: 'switchNeedsLook', switchTrack: 'trackChange', defer: 'nextCohort', move: 'moveRequest', substitute: 'noSubstitute', rollover: 'rollover', substituteAdded: 'substituteAdded' });
export const AUTO = Object.freeze({
  week: 'auto.switchOneWeek',
  withSpace: 'auto.switchWithSpace',
  needsLook: 'auto.switchNeedsLook',
  nextCohort: 'auto.moveNextCohort',
  subRequest: 'auto.substituteRequest',
  subAdded: 'auto.substituteAdded',
  subFlag: 'auto.noSubstituteFlag',
});
// T22 templates (lower camel, keys.js dedupeKey); INTEGRATION-T26.md lists the data each one gets
export const TEMPLATES = Object.freeze({
  weekBooked: 'switchWeekBooked', // E39 to the visitor: Join, doc, form window, their zone
  weekFacilitators: 'switchWeekFacilitators', // E39 both facilitators told
  weekCancelled: 'switchWeekCancelled',
  weekLapsed: 'switchWeekLapsed', // host not held or cancelled; may book another
  switchAsked: 'switchAsked', // "The team will look at it. You can write to us" (B4)
  switchDone: 'switchDone', // E41 new facilitator first name, doc, Slack, time in their zone
  switchFacilitators: 'switchFacilitators', // E41 both facilitators told
  declined: 'requestDeclined', // R10 one short notice
  nextCohortKept: 'nextCohortKept', // E43 place kept, their zone
  timeChanged: 'sessionTimeChanged', // E31 / G-M8 when the weekly email already went
  makeUp: 'makeUpOffer', // E31b members not free get a make-up offer
  visitMoved: 'visitCancelledByMove', // 5.8 rule 4: a visit no longer fits after a move
  subCoAsk: 'substituteCoAsk', // "Can you lead alone?"
  subAsk: 'substituteAsk', // the pool, then other current facilitators of the track
  subLeads: 'substituteLeads', // E45 "Who leads this week", to the group
  subLost: 'substituteLost', // G-M7 a substitute not free after a move loses the cover
  newDate: 'sessionNewDate', // R5 a Not held session's new date (T22 cohort-session-moved, newDate)
});
export const JOBS = Object.freeze({ effective: 'switchEffective', age: 'requestAge', subFlag: 'subFlag', subExpire: 'subExpire' });
export const UNDO_KINDS = Object.freeze({ cancelWeek: 'request.cancelSwitch', move: 'session.move' });
export const PAGE_PATH = '/account/requests';

export const OPEN_GROUP = Object.freeze(['Published', 'Running']);
const GONE = Object.freeze(['Cancelled', 'NotHeld']);
// G-V5
export const CAN_VISIT = Object.freeze(['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending']);
// a participant who may ask for a switch, a track change or the next cohort: placed and still on the course
const CAN_ASK = Object.freeze(['Placed', 'OnTrack', 'AtRisk', 'OutOfReach']);
// a facilitator record that can not lead, cover or be asked (R13, LOGIC 2.5)
const FAC_GONE = Object.freeze(['Ended', 'Past', 'Withdrew']);
const CREDIT = Object.freeze(['Attended', 'AttendedElsewhere']);
const OPEN_SWITCH = Object.freeze(['Submitted', 'WaitingForTeam']);
const IN_MAX = 30;
const DAY_INDEX = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };
const SYSTEM = Object.freeze({ system: true });

export class RequestError extends Error {
  // code: an HttpsError code for index.js; reason: a short word the page turns into words
  constructor(code, reason, details = {}) {
    super(reason);
    this.name = 'RequestError';
    this.code = code;
    this.reason = reason;
    this.details = details;
  }
}
const fail = (code, reason, details) => {
  throw new RequestError(code, reason, details);
};

// ---------- small pure helpers ----------

const iso = (t) => new Date(t).toISOString();
const range = (a, b) => (b < a ? [] : Array.from({ length: b - a + 1 }, (_, i) => a + i));
const uniq = (a) => [...new Set(a)];

// The three modes, however stored; unknown reads as Ask me first (a person is never switched by a typo)
export function normMode(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'automatic') return 'automatic';
  if (s === 'askfirst' || s === 'ask') return 'ask';
  if (s === 'off') return 'off';
  return null;
}
export const modeOf = (cohort, trackId, key) => normMode(getSetting(cohort, trackId, key)) ?? 'ask';
export const dryRunOn = (cohort, key) => !!(cohort?.dryRun && cohort.dryRun[key] === true);

export const memberIdOf = (cohortId, uid) => `${cohortId}_${uid}`;
export const visitIdOf = (ownSessionId, uid) => `${ownSessionId}_${uid}`;
export const approvalIdOf = (kind, requestId) => `${kind}_${requestId}`;

// The zone a person reads times in: their member record's zone, else the org's home zone (LOGIC 5.1)
export function zoneOf(member, homeZone) {
  if (isZone(member?.tz)) return member.tz;
  if (isZone(homeZone)) return homeZone;
  return null;
}
// the first name a facilitator email shows (never a uid); "A member" when the record has none (G3 needs one)
// a first name for an email: the record's own, else the start of their email address; never a generic word (names.js)
const firstNameOf = (m) => firstNameOfRecord(m);
// where a member sees their group (T27 Course page)
const GROUP_PATH = '/account/course';
// the stored request kind -> the kind word of T22 cohort-request-declined (G3)
const DECLINED_KIND = Object.freeze({ switchWeek: 'oneWeekSwitch', switchGroup: 'permanentSwitch', switchTrack: 'trackChange', defer: 'nextCohort', move: 'move' });
// a group with the seats held for approved switches not yet Effective (M2) counted as taken
const held = (g) => ({ ...g, memberUids: uniq([...(g?.memberUids || []), ...(g?.incomingUids || [])]) });
const groupZoneOf = (group, fallback) => (isZone(group?.schedule?.tz) ? group.schedule.tz : fallback);
const minutesOf = (session, group, cohort) => session?.durationMin ?? group?.schedule?.durationMin ?? getSetting(cohort, group?.trackId, 'sessionLengthMin');
const windowHoursOf = (cohort, trackId) => getSetting(cohort, trackId, 'feedback.windowHours');

// The instance that stands for session number k of a group: the latest one that is not Cancelled or NotHeld
export function liveInstance(sessions, groupId, number) {
  const list = sessions.filter((s) => s.groupId === groupId && s.number === number && !GONE.includes(s.status));
  list.sort((a, b) => ms(b.startsAt) - ms(a.startsAt));
  return list[0] || null;
}
// A group's sessions still to come, first first
export function upcomingOf(sessions, groupId, now) {
  return sessions
    .filter((s) => s.groupId === groupId && s.status === 'Scheduled' && ms(s.startsAt) > now)
    .sort((a, b) => ms(a.startsAt) - ms(b.startsAt) || a.number - b.number);
}

// The make-up period of an own instance (LOGIC 5.5): the cohort week, Monday 00:00 to the next Monday 00:00 in the
// home zone, that contains it; intensive format: the same home zone date (R15)
export function makeUpPeriod(ownStartAt, homeZone, format = 'weekly') {
  const date = localDate(ownStartAt, homeZone);
  if (format === 'intensive') return { from: atLocalTime(date, '00:00', homeZone), to: atLocalTime(addDaysToDate(date, 1), '00:00', homeZone) };
  const monday = addDaysToDate(date, -DAY_INDEX[zonedParts(ownStartAt, homeZone).weekday]);
  return { from: atLocalTime(monday, '00:00', homeZone), to: atLocalTime(addDaysToDate(monday, 7), '00:00', homeZone) };
}

// G-V1 to G-V7 for one host instance. Pure: the caller reads every fact.
//   credit: the person already has Attended or AttendedElsewhere for k; booked: a Booked visit for k already;
//   mark: their mark for k ({ value, final, finalAt }) or null
export function visitGuards({ member, group, own, host, hostGroup, cohort, now, homeZone, credit = false, booked = false, mark = null }) {
  const gv = { V1: false, V2: false, V3: false, V4: false, V5: false, V6: false, V7: false };
  let away = false;
  if (!own || !host || !hostGroup) return { gv, away, failed: ['V1'] };
  const hostAt = ms(host.startsAt);
  const ownAt = ms(own.startsAt);
  const period = makeUpPeriod(ownAt, homeZone, cohort?.format);
  gv.V1 =
    hostGroup.cohortId === member.cohortId &&
    hostGroup.trackId === member.trackId &&
    OPEN_GROUP.includes(hostGroup.status) &&
    host.number === own.number &&
    host.groupId !== member.groupId &&
    host.groupId !== group?.id &&
    hostAt >= period.from &&
    hostAt < period.to &&
    hostAt > now;
  const cap = Math.min(hostGroup.visitorCap ?? getSetting(cohort, hostGroup.trackId, 'visitorCap'), SESSION.maxVisitors);
  gv.V2 = (host.visitorUids || []).length < cap && !(host.visitorUids || []).includes(member.uid);
  gv.V3 = !credit && !booked;
  if (ownAt > now) {
    gv.V4 = true;
    away = true;
  } else {
    // own already started: only a judged miss may be made up, until markFinalAt
    gv.V4 = mark?.value === 'Missed' && !(mark.final === true) && (mark.finalAt == null || now < ms(mark.finalAt));
  }
  gv.V5 = CAN_VISIT.includes(member.status);
  gv.V6 = host.status === 'Scheduled';
  gv.V7 = cohort?.format !== 'intensive' || localDate(hostAt, homeZone) === localDate(ownAt, homeZone);
  return { gv, away, cap, failed: Object.keys(gv).filter((k) => !gv[k]) };
}

// LOGIC 5.5 session number mapping on a permanent switch, and the G-S1 preview numbers.
//   n = 1 + the highest session number whose instance started while the person was a member of the old group
//   m = the number of the new group's next instance
export function switchMapping({ oldSessions, newSessions, oldGroupId, newGroupId, now, sessionCount, joinedAt = null, priorNotHeld = [] }) {
  const started = oldSessions.filter((s) => s.groupId === oldGroupId && !GONE.includes(s.status) && ms(s.startsAt) <= now && (joinedAt == null || ms(s.startsAt) >= ms(joinedAt)));
  const n = 1 + started.reduce((mx, s) => Math.max(mx, s.number), 0);
  const next = upcomingOf(newSessions, newGroupId, now)[0] || null;
  if (!next) return null;
  const m = next.number;
  const notHeldForThem = m > n ? range(n, m - 1) : [];
  const alreadyCounted = m < n ? range(m, n - 1) : [];
  const lost = uniq([...priorNotHeld, ...notHeldForThem]).filter((k) => k >= 1 && k <= sessionCount);
  return { n, m, notHeldForThem, alreadyCounted, heldForYou: sessionCount - lost.length, sessionCount, cutoverAt: ms(next.startsAt), nextSessionId: next.id };
}

// G-M1 to G-M5 for a new start of one instance. Pure.
//   groupSessions: every instance of the group; facSessions: every instance any facilitator of the group leads or
//   covers in any group (I8); firstWeekStart: the cohort's anchor (ms) or null
export function moveGuards({ session, group, cohort, groupSessions, facSessions, startAt, now, firstWeekStart, homeZone }) {
  const trackId = group?.trackId ?? session.trackId;
  const L = minutesOf(session, group, cohort);
  const W = windowHoursOf(cohort, trackId) * HOUR;
  const count = getSetting(cohort, trackId, 'sessionCount');
  const slack = getSetting(cohort, trackId, 'schedule.slackWeeks');
  const notice = getSetting(cohort, trackId, 'move.minNoticeHours');
  const gm = { M1: false, M2: false, M3: false, M4: false, M5: false };
  if (!Number.isFinite(startAt)) return { gm, failed: Object.keys(gm), minutes: L };
  gm.M1 = startAt >= now + notice * HOUR;
  const prev = liveInstance(groupSessions, session.groupId, session.number - 1);
  const next = liveInstance(groupSessions, session.groupId, session.number + 1);
  gm.M2 = (!prev || startAt >= ms(prev.startsAt) + W) && (!next || startAt + W < ms(next.startsAt));
  const end = startAt + L * MIN;
  gm.M3 = !facSessions.some((s) => s.id !== session.id && !GONE.includes(s.status) && ms(s.startsAt) < end && ms(s.startsAt) + (s.durationMin ?? L) * MIN > startAt);
  if (Number.isFinite(firstWeekStart) && isZone(homeZone)) {
    gm.M4 = startAt >= firstWeekStart && startAt < addDaysInZone(firstWeekStart, 7 * (count + slack), homeZone);
  }
  const p = zonedParts(startAt, groupZoneOf(group, homeZone));
  gm.M5 = startAt % MIN === 0 && (p.minute === 0 || p.minute === 30);
  return { gm, failed: Object.keys(gm).filter((k) => !gm[k]), minutes: L, lastSession: session.number === count };
}

// G-M6: who of these people is free for the whole block (free hours in their own zone). No saved hours = not free.
export function whoIsFree(people, startAt, minutes) {
  const free = [];
  const notFree = [];
  for (const { uid, member } of people) (member && fitsHours(member, startAt, minutes) ? free : notFree).push(uid);
  return { free, notFree };
}

// A time in a person's zone, with the group's beside it: "Wed 9 Dec, 7:00 pm IST"
const when = (t, zone, groupZone) => {
  const d = formatDateTime(t, zone);
  const mine = formatForPerson(t, zone, groupZone);
  return mine.includes('your group') ? `${d.split(', ')[0]}, ${mine}` : d;
};

// events.js actor: 'system', or { uid, role, power }
function eventActor(a) {
  if (!a || a.system) return 'system';
  const out = { uid: a.uid };
  if (a.role) out.role = a.role;
  if (a.power) out.power = a.power;
  return out;
}

// The outbox row (LOGIC 1.1 object 36), created once: a second create with the same key fails the transaction, so
// the same message about the same object version never goes twice (LOGIC 3.3 rule 4). urgent: skips the night rule.
export function defaultQueueMail(tx, { db, dedupeKey: key, template, cohortId, toUid, zone, testMode, at, urgent = false, data }) {
  tx.create(db.collection('outbox').doc(key), {
    templateKey: template,
    cohortId,
    toPersonId: toUid,
    zoneUsed: zone,
    dedupeKey: key,
    scheduledAt: at,
    status: 'Queued',
    testMode: testMode !== false,
    urgent: urgent === true,
    data,
  });
}

// A writer that only records, for dry run: reads still go to the real transaction
function planWriter(tx, plan) {
  const rec = (op) => (ref, data, opts) => plan.push({ op, path: ref?.path ?? null, data, opts });
  return { get: (r) => tx.get(r), set: rec('set'), create: rec('create'), update: rec('update'), delete: rec('delete') };
}

// ---------- the service ----------

export function createRequests({
  db,
  writeEvent, // T02: writeEvent(tx, { cohortId, type, actor, object, before, after, reason }, { db })
  scheduler, // T04: { enqueue({ key, runAt, data }) }
  now = () => Date.now(),
  stamp = (t) => new Date(t),
  homeZoneOf = async (cohort) => cohort?.homeZone ?? null, // the org's home zone (LOGIC 1.1 Org.homeZone)
  firstWeekStartOf = null, // (cohort, homeZone) => ms; default: the cohort.firstWeekStart anchor
  twoStep = defaultTwoStep, // team.js (T10)
  // who is calling, { uid, admin, powers, held, twoStep, open } in one cohort, or null: attendance.js resolveActor, the
  // team.js rule (an operator's powers count only with 2-step and before the cohort's accessEndsAt; REVIEW-CODE-2 H5)
  actorFor = (d, auth, cohortId) => resolveActor(d, auth, cohortId, { now: now(), twoStep }),
  queueMail = defaultQueueMail,
  markOf = null, // T24 attendance.markOf: async (tx, { cohortId, uid, number }) => { value, final, finalAt } | null
  // C32: after a session moves (or a new one is made), T24 and T25 arm its window and check-in timers again:
  // ({ sessionId, version }) => attendance.scheduleWindow + checkin.scheduleCheckin (wire.js)
  onSessionChanged = null,
  undo = null, // T16: { hold({ cohort, trackId, actor, kind, objectRef, payload, jobKey, automation, reason }) }
  calendar = null, // T20 adapter, optional (INTEGRATION-T26.md)
  slack = null, // T21 adapter, optional
  placeInNextCohort = null, // T15, optional: (tx, { fromCohortId, toCohortId, uid, trackId, requestId, at }) => void
  log = console,
} = {}) {
  if (!db || typeof writeEvent !== 'function' || !scheduler || typeof scheduler.enqueue !== 'function') {
    throw new TypeError('createRequests needs db, writeEvent and scheduler');
  }
  const col = (c) => db.collection(c);
  const ref = {
    cohort: (id) => col('cohorts').doc(id),
    member: (cohortId, uid) => col('members').doc(memberIdOf(cohortId, uid)),
    group: (id) => col('groups').doc(id),
    session: (id) => col('sessions').doc(id),
    request: (id) => col('requests').doc(id),
    approval: (kind, requestId) => col('approvals').doc(approvalIdOf(kind, requestId)),
    visit: (ownSessionId, uid) => col('visits').doc(visitIdOf(ownSessionId, uid)),
    // T24's mark (one path for every module, INTEGRATION-ALL C20)
    mark: (cohortId, uid, k) => col('marks').doc(`${cohortId}_${uid}_${k}`),
  };
  const data = (snap) => (snap?.exists ? { id: snap.id ?? snap.ref?.id, ...snap.data() } : null);
  const one = async (tx, r) => data(await tx.get(r));
  const many = async (tx, q) => (await tx.get(q)).docs.map((d) => ({ id: d.id, ...d.data() }));

  const event = (w, cohortId, type, actor, object, before, after, reason) =>
    writeEvent(w, { cohortId, type, actor: eventActor(actor), object, before, after, reason }, { db });

  // ----- reads (a transaction reads before it writes) -----

  async function needCohort(tx, cohortId) {
    const c = await one(tx, ref.cohort(cohortId));
    if (!c) fail('not-found', 'no-cohort');
    return { ...c, id: cohortId };
  }
  async function needHome(cohort) {
    const z = await homeZoneOf(cohort);
    if (!isZone(z)) fail('failed-precondition', 'no-home-zone');
    return z;
  }
  const trackGroups = (tx, cohortId, trackId) => many(tx, col('groups').where('cohortId', '==', cohortId).where('trackId', '==', trackId));
  async function sessionsOf(tx, cohortId, groupIds) {
    const out = [];
    const ids = uniq(groupIds.filter(Boolean));
    for (let i = 0; i < ids.length; i += IN_MAX) {
      out.push(...(await many(tx, col('sessions').where('cohortId', '==', cohortId).where('groupId', 'in', ids.slice(i, i + IN_MAX)))));
    }
    return out;
  }
  // every instance the given facilitators lead (their groups) or cover (substituteUids), in this cohort
  async function facilitatorSessions(tx, cohortId, uids) {
    const out = new Map();
    const groups = [];
    for (const uid of uniq(uids)) {
      groups.push(...(await many(tx, col('groups').where('cohortId', '==', cohortId).where('facilitatorUids', 'array-contains', uid))));
      for (const s of await many(tx, col('sessions').where('cohortId', '==', cohortId).where('substituteUids', 'array-contains', uid))) out.set(s.id, s);
    }
    for (const s of await sessionsOf(tx, cohortId, groups.map((g) => g.id))) out.set(s.id, s);
    return [...out.values()];
  }
  const requestsBy = (tx, cohortId, uid) => many(tx, col('requests').where('cohortId', '==', cohortId).where('requesterUid', '==', uid));
  async function readMark(tx, cohortId, uid, number) {
    if (typeof markOf === 'function') return markOf(tx, { cohortId, uid, number });
    return one(tx, ref.mark(cohortId, uid, number));
  }
  async function membersOf(tx, cohortId, uids) {
    const out = {};
    for (const uid of uniq(uids)) out[uid] = await one(tx, ref.member(cohortId, uid));
    return out;
  }
  async function firstWeekStart(cohort, homeZone) {
    if (typeof firstWeekStartOf === 'function') return ms(await firstWeekStartOf(cohort, homeZone));
    const direct = ms(cohort.firstWeekStart);
    if (Number.isFinite(direct)) return direct;
    try {
      const r = resolveAnchor(cohort, null, 'cohort.firstWeekStart', homeZone);
      return r == null ? null : ms(r);
    } catch {
      return null;
    }
  }

  // The participant record of the caller, checked
  async function needParticipant(tx, cohortId, uid) {
    const m = await one(tx, ref.member(cohortId, uid));
    if (!m || m.uid !== uid) fail('permission-denied', 'not-yours');
    if (m.role !== 'participant') fail('failed-precondition', 'not-participant');
    return m;
  }

  // ----- who is acting -----

  // The team, for one cohort: needs every listed power (admins hold all). Refuses a decision about oneself or one's own
  // group (conflict, LOGIC 4.2) unless an admin gives a reason (logged).
  async function needTeam(auth, cohortId, powers, { subjectUid = null, groupFacilitators = [], overrideReason = null } = {}) {
    const who = await actorFor(db, auth, cohortId);
    if (!who) fail('permission-denied', 'not-team');
    const has = (p) => who.admin === true || (who.powers || []).includes(p);
    if (!powers.every(has)) {
      // held on paper but not now: say why (the screen asks for 2-step, or says the access ended)
      const onPaper = !who.admin && powers.every((p) => (who.held || []).includes(p));
      fail('permission-denied', onPaper && who.twoStep === false ? 'two-step' : onPaper && who.open === false ? 'access-ended' : 'not-team');
    }
    const conflict = who.uid === subjectUid || groupFacilitators.includes(who.uid);
    if (conflict && !(who.admin === true && typeof overrideReason === 'string' && overrideReason.trim().length >= 10)) {
      fail('permission-denied', 'conflict');
    }
    return { uid: who.uid, admin: who.admin === true, powers: who.powers || [], role: who.admin ? 'admin' : 'operator', power: who.admin ? undefined : powers[0], override: conflict ? overrideReason : undefined };
  }
  // leads(p, g): an open facilitator place in the group, record not Ended or Past (LOGIC 4.2)
  async function leads(tx, group, uid) {
    if (!(group?.facilitatorUids || []).includes(uid)) return false;
    const f = await one(tx, ref.member(group.cohortId, uid));
    return !!f && f.role === 'facilitator' && !FAC_GONE.includes(f.status);
  }

  // ----- small writers -----

  function writeRequest(w, id, prev, patch, at) {
    const { id: _drop, ...stored } = prev || {};
    // Firestore refuses undefined: a field left out (a move or substitute with no reason) is not written at all
    const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const next = { ...stored, ...given, version: nextVersion(prev?.version), updatedAt: stamp(at) };
    if (!prev) next.createdAt = stamp(at);
    w.set(ref.request(id), next);
    return next;
  }
  function writeApproval(w, { kind, requestId, cohortId, subject, payload, powerNeeded, at, version, prev = null }) {
    w.set(ref.approval(kind, requestId), {
      cohortId,
      kind,
      subject,
      payload,
      state: 'Waiting',
      powerNeeded,
      askAgainAt: null,
      flagged: false,
      version,
      lockedBy: null,
      lockedAt: null,
      createdAt: prev?.createdAt ?? stamp(at),
      updatedAt: stamp(at),
    });
  }
  function closeApproval(w, kind, requestId, state, at, outcome) {
    w.set(ref.approval(kind, requestId), { state, outcome, updatedAt: stamp(at), lockedBy: null, lockedAt: null }, { merge: true });
  }
  const mailer = (w, cohort, at) => (template, objectId, version, toUid, zone, payload, urgent = false) =>
    queueMail(w, {
      db,
      dedupeKey: dedupeKey(template, objectId, version, toUid),
      template,
      cohortId: cohort.id,
      toUid,
      zone,
      testMode: testModeOn(cohort, null), // a cohort with no testMode field is in test mode (H1)
      at: stamp(at),
      urgent,
      data: { cohortName: cohort.name || '', ...payload },
    });

  async function arm(job, objectId, version, runAt, extra = {}) {
    if (!Number.isFinite(runAt)) return null;
    const key = jobKey(objectId, job, version);
    await scheduler.enqueue({ key, runAt: new Date(runAt), data: { job, key, requestId: objectId, ...extra } });
    return key;
  }
  // after the commit; a failure is logged and never undoes the change (the T20 sync job repairs the calendar)
  async function effects(list) {
    for (const [svc, name, args] of list) {
      const fn = (svc === 'calendar' ? calendar : slack)?.[name];
      if (typeof fn !== 'function') continue;
      try {
        await fn(args);
      } catch (e) {
        log.warn?.(`[requests] ${svc}.${name} failed`, args.key, e?.message);
      }
    }
  }

  // =====================================================================================================
  // One-week switch (E39; G-V1 to G-V7)
  // =====================================================================================================

  // Everything the week screen and the booking need: the own instance of k, the hosts, the facts for G-V3 and G-V4
  async function readWeek(tx, cohortId, uid, { number = null, hostSessionId = null } = {}) {
    const cohort = await needCohort(tx, cohortId);
    const homeZone = await needHome(cohort);
    const member = await needParticipant(tx, cohortId, uid);
    const group = member.groupId ? await one(tx, ref.group(member.groupId)) : null;
    const groups = await trackGroups(tx, cohortId, member.trackId);
    const sessions = await sessionsOf(tx, cohortId, groups.map((g) => g.id));
    const at = now();
    const host = hostSessionId ? sessions.find((s) => s.id === hostSessionId) || (await one(tx, ref.session(hostSessionId))) : null;
    const k = host ? host.number : number ?? upcomingOf(sessions, member.groupId, at)[0]?.number ?? null;
    const own = k == null ? null : liveInstance(sessions, member.groupId, k);
    const mark = k == null ? null : await readMark(tx, cohortId, uid, k);
    const mine = await requestsBy(tx, cohortId, uid);
    const booked = mine.some((r) => r.kind === KINDS.oneWeekSwitch && r.status === 'Booked' && r.payload?.sessionNumber === k);
    return { cohort, homeZone, member, group, groups, sessions, host, k, own, mark, booked, credit: CREDIT.includes(mark?.value), requests: mine, at };
  }

  function hostsFor(ctx) {
    const { member, group, groups, sessions, own, k, cohort, homeZone, at } = ctx;
    if (!own) return [];
    const zone = zoneOf(member, homeZone);
    const out = [];
    for (const s of sessions) {
      if (s.number !== k) continue;
      const hostGroup = groups.find((g) => g.id === s.groupId);
      const v = visitGuards({ member, group, own, host: s, hostGroup, cohort, now: at, homeZone, credit: ctx.credit, booked: ctx.booked, mark: ctx.mark });
      if (v.failed.length) continue;
      out.push({
        sessionId: s.id,
        groupId: hostGroup.id,
        groupName: hostGroup.name,
        startAt: iso(ms(s.startsAt)),
        when: when(ms(s.startsAt), zone, groupZoneOf(hostGroup, zone)),
        seatsFree: v.cap - (s.visitorUids || []).length,
      });
    }
    return out.sort((a, b) => ms(a.startAt) - ms(b.startAt));
  }

  async function bookWeek({ uid, cohortId, hostSessionId }) {
    if (typeof hostSessionId !== 'string' || !hostSessionId) fail('invalid-argument', 'no-host');
    const plan = [];
    const out = await db.runTransaction(async (tx) => {
      const ctx = await readWeek(tx, cohortId, uid, { hostSessionId });
      const { cohort, homeZone, member, group, groups, host, own, k, at } = ctx;
      if (!host) fail('not-found', 'no-host');
      if (modeOf(cohort, member.trackId, AUTO.week) === 'off') fail('failed-precondition', 'switching-off');
      const hostGroup = groups.find((g) => g.id === host.groupId) || null;
      const v = visitGuards({ member, group, own, host, hostGroup, cohort, now: at, homeZone, credit: ctx.credit, booked: ctx.booked, mark: ctx.mark });
      // G-V2 runs here, in the transaction: the second person to grab the last seat sees the others (case 67)
      if (v.failed.length) fail('failed-precondition', v.failed.includes('V2') && v.failed.length === 1 ? 'host-full' : `visit-${v.failed[0]}`, { failed: v.failed });
      const c = { actor: { self: true }, event: 'book', now: at, gv: v.gv };
      if (!canMove(oneWeekSwitch, null, 'Booked', c)) fail('failed-precondition', 'not-allowed');
      const dry = dryRunOn(cohort, AUTO.week);
      const w = dry ? planWriter(tx, plan) : tx;
      const facs = await membersOf(tx, cohortId, [...(group?.facilitatorUids || []), ...(hostGroup.facilitatorUids || [])]);
      const id = col('requests').doc().id;
      const zone = zoneOf(member, homeZone);
      const hostAt = ms(host.startsAt);
      const W = windowHoursOf(cohort, member.trackId);
      const req = writeRequest(
        w,
        id,
        null,
        {
          cohortId,
          kind: KINDS.oneWeekSwitch,
          status: 'Booked',
          requesterUid: uid,
          memberId: memberIdOf(cohortId, uid),
          payload: { sessionNumber: k, fromGroupId: member.groupId, toGroupId: host.groupId, ownSessionId: own.id, hostSessionId: host.id, hostStartAt: stamp(hostAt), away: v.away },
        },
        at,
      );
      w.set(ref.session(host.id), { visitorUids: [...(host.visitorUids || []), uid], updatedAt: stamp(at) }, { merge: true });
      w.set(ref.visit(own.id, uid), { cohortId, uid, ownSessionId: own.id, hostSessionId: host.id, sessionNumber: k, requestId: id, state: 'Booked', createdAt: stamp(at), updatedAt: stamp(at) });
      event(w, cohortId, 'switch.week', { uid, role: 'participant' }, `requests/${id}`, null, { status: 'Booked', sessionNumber: k, toGroupId: host.groupId, away: v.away });
      const mail = mailer(w, cohort, at);
      const hostZone = groupZoneOf(hostGroup, zone);
      // facts for T22 build() (G3): instants, minutes and zones, never finished text
      const hostMinutes = minutesOf(host, hostGroup, cohort);
      mail(TEMPLATES.weekBooked, id, req.version, uid, zone, {
        groupName: hostGroup.name,
        number: k,
        startAt: hostAt,
        sessionMinutes: hostMinutes,
        groupZone: hostZone,
        joinUrl: host.joinUrl || hostGroup.joinUrl || GROUP_PATH,
        docPath: host.docHref || GROUP_PATH,
        windowHours: W,
        ...(group?.name ? { ownGroupName: group.name } : {}),
        requestsPath: PAGE_PATH,
      });
      for (const [fuid, f] of Object.entries(facs)) {
        const z = zoneOf(f, homeZone);
        const visiting = (hostGroup.facilitatorUids || []).includes(fuid);
        mail(TEMPLATES.weekFacilitators, id, req.version, fuid, z, { direction: visiting ? 'visiting' : 'away', memberName: firstNameOf(member), groupName: visiting ? hostGroup.name : group?.name || '', number: k, startAt: hostAt, sessionMinutes: hostMinutes, groupZone: hostZone, otherGroupName: visiting ? group?.name || '' : hostGroup.name });
      }
      return { id, version: req.version, dry, host, own, away: v.away, groupName: hostGroup.name, when: when(hostAt, zone, hostZone) };
    });
    if (out.dry) return { state: 'dryRun', plan };
    await effects([
      ['calendar', 'addInstanceGuest', { key: jobKey(out.id, 'weekGuestAdd', out.version), cohortId, groupId: out.host.groupId, sessionId: out.host.id, uid, role: 'visitor' }],
      ...(out.away ? [['calendar', 'removeInstanceGuest', { key: jobKey(out.id, 'weekGuestOff', out.version), cohortId, groupId: out.own.groupId, sessionId: out.own.id, uid }]] : []),
    ]);
    return { state: 'booked', requestId: out.id, groupName: out.groupName, when: out.when };
  }

  // Booked -> Cancelled (now < host start). Held for undo.seconds when T16 is wired; the executor does the work.
  async function cancelWeek({ uid, requestId }) {
    const { req, cohort } = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r || r.requesterUid !== uid) fail('not-found', 'no-request');
      if (r.kind !== KINDS.oneWeekSwitch) fail('invalid-argument', 'wrong-kind');
      const c = { actor: { self: true }, event: 'cancel', now: now(), hostStartAt: ms(r.payload?.hostStartAt) };
      if (!canMove(oneWeekSwitch, r.status, 'Cancelled', c)) fail('failed-precondition', r.status === 'Booked' ? 'host-started' : 'not-open');
      return { req: r, cohort: await needCohort(tx, r.cohortId) };
    });
    const payload = { requestId, version: req.version, uid };
    if (undo && typeof undo.hold === 'function') {
      const h = await undo.hold({
        cohort,
        trackId: null,
        actor: { uid, role: 'participant' },
        kind: UNDO_KINDS.cancelWeek,
        objectRef: `requests/${requestId}`,
        payload,
        jobKey: jobKey(requestId, 'cancelWeek', req.version),
        reason: 'participant cancels a one-week switch',
      });
      return { state: 'held', ...h };
    }
    return runCancelWeek({ payload, actor: { uid, role: 'participant' } });
  }

  async function runCancelWeek({ payload, actor }) {
    const { requestId, version } = payload || {};
    const out = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r) return { done: false, why: 'gone' };
      if (r.version !== version) return { done: false, why: 'stale' };
      const at = now();
      const c = { actor: { self: true }, event: 'cancel', now: at, hostStartAt: ms(r.payload?.hostStartAt) };
      if (!canMove(oneWeekSwitch, r.status, 'Cancelled', c)) return { done: false, why: 'too-late' };
      const cohort = await needCohort(tx, r.cohortId);
      const homeZone = await needHome(cohort);
      const host = await one(tx, ref.session(r.payload.hostSessionId));
      const member = await one(tx, ref.member(r.cohortId, r.requesterUid));
      const next = writeRequest(tx, requestId, r, { status: 'Cancelled' }, at);
      if (host) tx.set(ref.session(host.id), { visitorUids: (host.visitorUids || []).filter((u) => u !== r.requesterUid), updatedAt: stamp(at) }, { merge: true });
      tx.set(ref.visit(r.payload.ownSessionId, r.requesterUid), { state: 'Cancelled', updatedAt: stamp(at) }, { merge: true });
      event(tx, r.cohortId, 'switch.weekCancel', actor, `requests/${requestId}`, { status: 'Booked' }, { status: 'Cancelled' });
      mailer(tx, cohort, at)(TEMPLATES.weekCancelled, requestId, next.version, r.requesterUid, zoneOf(member, homeZone), { number: r.payload.sessionNumber, startAt: ms(r.payload.hostStartAt) });
      return { done: true, r, version: next.version };
    });
    if (out.done) {
      const { r } = out;
      const ownStarted = !r.payload.away;
      await effects([
        ['calendar', 'removeInstanceGuest', { key: jobKey(requestId, 'weekGuestOffHost', out.version), cohortId: r.cohortId, groupId: r.payload.toGroupId, sessionId: r.payload.hostSessionId, uid: r.requesterUid }],
        ...(ownStarted ? [] : [['calendar', 'addInstanceGuest', { key: jobKey(requestId, 'weekGuestBack', out.version), cohortId: r.cohortId, groupId: r.payload.fromGroupId, sessionId: r.payload.ownSessionId, uid: r.requesterUid, role: 'member' }]]),
      ]);
    }
    return { state: out.done ? 'cancelled' : 'unchanged', why: out.why };
  }

  // T24: the host window went Final (Done), or the host is NotHeld or Cancelled (Lapsed, with a notice)
  async function hostOutcome(hostSessionId, to) {
    return db.runTransaction(async (tx) => {
      const host = await one(tx, ref.session(hostSessionId));
      if (!host) return { changed: 0 };
      const list = (await many(tx, col('requests').where('cohortId', '==', host.cohortId).where('kind', '==', KINDS.oneWeekSwitch))).filter((r) => r.status === 'Booked' && r.payload?.hostSessionId === hostSessionId);
      if (!list.length) return { changed: 0 };
      const cohort = await needCohort(tx, host.cohortId);
      const homeZone = await needHome(cohort);
      const people = await membersOf(tx, host.cohortId, list.map((r) => r.requesterUid));
      const hostGroups = { [host.groupId]: await one(tx, ref.group(host.groupId)) };
      const at = now();
      let changed = 0;
      for (const r of list) {
        const c = to === 'Done' ? { actor: SYSTEM, hostWindowState: 'Final' } : { actor: SYSTEM, hostInstanceState: host.status };
        if (!canMove(oneWeekSwitch, 'Booked', to, c)) continue;
        const next = writeRequest(tx, r.id, r, { status: to }, at);
        if (to === 'Lapsed') {
          tx.set(ref.visit(r.payload.ownSessionId, r.requesterUid), { state: 'Lapsed', updatedAt: stamp(at) }, { merge: true });
          mailer(tx, cohort, at)(TEMPLATES.weekLapsed, r.id, next.version, r.requesterUid, zoneOf(people[r.requesterUid], homeZone), { number: r.payload.sessionNumber, startAt: ms(host.startsAt), hostGroupName: hostGroups[host.groupId]?.name || '', switchPath: `${PAGE_PATH}?cohort=${encodeURIComponent(host.cohortId)}&view=week` });
        }
        event(tx, host.cohortId, to === 'Done' ? 'switch.weekDone' : 'switch.weekLapsed', SYSTEM, `requests/${r.id}`, { status: 'Booked' }, { status: to });
        changed += 1;
      }
      return { changed };
    });
  }

  // =====================================================================================================
  // Permanent switch, track change, next cohort (E40 to E43)
  // =====================================================================================================

  async function readSwitch(tx, cohortId, uid, toGroupId) {
    const cohort = await needCohort(tx, cohortId);
    const homeZone = await needHome(cohort);
    const member = await needParticipant(tx, cohortId, uid);
    const from = member.groupId ? await one(tx, ref.group(member.groupId)) : null;
    const to = toGroupId ? await one(tx, ref.group(toGroupId)) : null;
    const sessions = await sessionsOf(tx, cohortId, [from?.id, to?.id]);
    return { cohort, homeZone, member, from, to, sessions, at: now() };
  }

  // G-S1: the new group, the new count, and the sessions that become not held for them. Pure on the read context.
  function previewOf(ctx, to) {
    const { cohort, member, from, sessions, at, homeZone } = ctx;
    const count = getSetting(cohort, to.trackId, 'sessionCount');
    const map = switchMapping({ oldSessions: sessions, newSessions: sessions, oldGroupId: from?.id, newGroupId: to.id, now: at, sessionCount: count, joinedAt: member.groupJoinedAt ?? null, priorNotHeld: member.notHeldForThem || [] });
    if (!map) return null;
    const zone = zoneOf(member, homeZone);
    return {
      groupId: to.id,
      groupName: to.name,
      trackId: to.trackId,
      seatsLeft: seatsLeft(held(to), cohort),
      full: seatsLeft(held(to), cohort) <= 0,
      fromSessionNumber: map.m,
      notHeldForThem: map.notHeldForThem,
      alreadyCounted: map.alreadyCounted,
      heldForYou: map.heldForYou,
      sessionCount: count,
      maxMissed: getSetting(cohort, to.trackId, 'maxMissed'),
      firstSession: when(map.cutoverAt, zone, groupZoneOf(to, zone)),
      cutoverAt: map.cutoverAt,
    };
  }

  // Guards shared by permanentSwitch and trackChange asks
  function checkTarget(ctx, { sameTrack }) {
    const { member, to, from } = ctx;
    if (!CAN_ASK.includes(member.status)) fail('failed-precondition', 'not-on-course');
    if (!to || to.cohortId !== member.cohortId) fail('not-found', 'no-group');
    if (to.id === from?.id) fail('invalid-argument', 'same-group');
    if (sameTrack && to.trackId !== member.trackId) fail('failed-precondition', 'other-track');
    if (!sameTrack && to.trackId === member.trackId) fail('invalid-argument', 'same-track');
    if (!OPEN_GROUP.includes(to.status)) fail('failed-precondition', 'group-closed');
  }

  // LOGIC 2.9 trackChange: the TARGET track holds allowTrackChangeIn, the tracks people may change in from. Its own
  // id in the list means "from any track".
  const trackAllows = (cohort, fromTrackId, toTrackId) => {
    if (!toTrackId || fromTrackId === toTrackId) return false;
    const list = getSetting(cohort, toTrackId, 'allowTrackChangeIn');
    return Array.isArray(list) && (list.includes(fromTrackId) || list.includes(toTrackId));
  };

  function noOpenRequest(requests, kinds) {
    if (requests.some((r) => kinds.includes(r.kind) && OPEN_SWITCH.includes(r.status))) fail('failed-precondition', 'already-asked');
  }

  async function askSwitch({ uid, cohortId, toGroupId, reason, previewShown, trackChange = false }) {
    if (typeof reason !== 'string' || reason.trim().length < 3) fail('invalid-argument', 'reason');
    const kind = trackChange ? KINDS.trackChange : KINDS.permanentSwitch;
    const table = TABLES[kind];
    const plan = [];
    const out = await db.runTransaction(async (tx) => {
      const ctx = await readSwitch(tx, cohortId, uid, toGroupId);
      const { cohort, member, to, at } = ctx;
      checkTarget(ctx, { sameTrack: !trackChange });
      noOpenRequest(await requestsBy(tx, cohortId, uid), [KINDS.permanentSwitch, KINDS.trackChange, KINDS.nextCohort]);
      const preview = previewOf(ctx, to);
      const facs = await facsOf(tx, ctx, to);
      const ask = trackChange
        ? { actor: { self: true }, event: 'ask', now: at, targetAllowsTrackChange: trackAllows(cohort, member.trackId, to.trackId) }
        : { actor: { self: true }, event: 'ask', now: at, sameTrack: to.trackId === member.trackId, targetFinished: to.status === 'Finished', sessionsToCome: preview ? 1 : 0, previewShown: previewShown === true };
      const asked = check(table, null, 'Submitted', ask);
      if (!asked.ok) fail('failed-precondition', asked.reason === 'guard:switchAsk' && !previewShown ? 'preview-first' : asked.reason === 'guard:trackAllows' ? 'track-closed' : !preview ? 'no-sessions-left' : 'not-allowed');
      if (!preview) fail('failed-precondition', 'no-sessions-left');
      // B4: with space and Automatic it goes ahead; otherwise the team looks at it (never a flat no)
      const seatFree = preview.seatsLeft > 0;
      const withSpace = modeOf(cohort, member.trackId, AUTO.withSpace);
      const needsLook = modeOf(cohort, member.trackId, AUTO.needsLook);
      const auto = !trackChange && seatFree && withSpace === 'automatic';
      const dry = dryRunOn(cohort, auto ? AUTO.withSpace : AUTO.needsLook);
      const w = dry ? planWriter(tx, plan) : tx;
      const id = col('requests').doc().id;
      const base = {
        cohortId,
        kind,
        requesterUid: uid,
        memberId: memberIdOf(cohortId, uid),
        reason: reason.trim().slice(0, 1000),
        payload: { fromGroupId: member.groupId, toGroupId: to.id, fromTrackId: member.trackId, toTrackId: to.trackId, preview: { fromSessionNumber: preview.fromSessionNumber, notHeldForThem: preview.notHeldForThem, heldForYou: preview.heldForYou } },
      };
      let req = writeRequest(w, id, null, { ...base, status: 'Submitted' }, at);
      event(w, cohortId, trackChange ? 'track.ask' : 'switch.ask', { uid, role: 'participant' }, `requests/${id}`, null, { status: 'Submitted', toGroupId: to.id });
      if (auto) {
        const c = { actor: SYSTEM, event: 'seatCheck', now: at, seatFree, mode: 'automatic' };
        if (!canMove(table, 'Submitted', 'Approved', c)) fail('failed-precondition', 'not-allowed');
        const done = applySwitch(w, { ctx, req: { id, ...req }, to, preview, actor: SYSTEM, at, facs });
        return { id, dry, state: 'approved', done, preview };
      }
      const queueEvent = trackChange ? 'queue' : 'seatCheck';
      const c = { actor: SYSTEM, event: queueEvent, now: at, seatFree, mode: trackChange ? 'ask' : withSpace === 'automatic' ? 'ask' : withSpace };
      if (!canMove(table, 'Submitted', 'WaitingForTeam', c)) fail('failed-precondition', 'not-allowed');
      req = writeRequest(w, id, { id, ...req }, { status: 'WaitingForTeam', payload: { ...base.payload, why: seatFree ? 'askFirst' : 'full' } }, at);
      // Ask me first: one Needs you item (I30); Off: no item, the team sees it in the requests list
      if (needsLook !== 'off' || (seatFree && withSpace === 'ask')) {
        writeApproval(w, {
          kind: APPROVAL[kind],
          requestId: id,
          cohortId,
          subject: { requestId: id, uid, memberId: memberIdOf(cohortId, uid), fromGroupId: member.groupId, toGroupId: to.id, trackId: member.trackId },
          payload: { preview: base.payload.preview, full: !seatFree, reason: base.reason, members: held(to).memberUids.length, groupMax: seatCount(to, cohort) },
          powerNeeded: 'groups',
          at,
          version: req.version,
        });
      }
      event(w, cohortId, 'needsYou.add', SYSTEM, `requests/${id}`, { status: 'Submitted' }, { status: 'WaitingForTeam', why: seatFree ? 'askFirst' : 'full' });
      mailer(w, cohort, at)(TEMPLATES.switchAsked, id, req.version, uid, zoneOf(member, ctx.homeZone), { kind: trackChange ? 'trackChange' : 'permanentSwitch', groupName: to.name });
      return { id, dry, state: 'waiting', version: req.version, ageDays: getSetting(cohort, member.trackId, 'requests.ageDays') };
    });
    if (out.dry) return { state: 'dryRun', plan };
    if (out.state === 'approved') {
      await afterSwitch(out.done);
      return { state: 'approved', requestId: out.id, firstSession: out.preview.firstSession, fromSessionNumber: out.preview.fromSessionNumber };
    }
    await arm(JOBS.age, out.id, out.version, now() + out.ageDays * DAY);
    return { state: 'waiting', requestId: out.id };
  }

  // Approved: the seat is taken in this transaction (from the new group's next session, LOGIC 5.5), the calendar swap
  // and the emails go out now; the request turns Effective at that session's start (timer).
  // Reads first (a Firestore transaction reads before it writes): the facilitators of both groups
  const facsOf = (tx, ctx, to) => membersOf(tx, ctx.cohort.id, [...(ctx.from?.facilitatorUids || []), ...(to.facilitatorUids || [])]);

  function applySwitch(w, { ctx, req, to, preview, actor, at, facs, trackChange = false }) {
    const { cohort, member, from, homeZone } = ctx;
    const table = TABLES[req.kind];
    const payload = { ...req.payload, mapping: { fromSessionNumber: preview.fromSessionNumber, notHeldForThem: preview.notHeldForThem, alreadyCounted: preview.alreadyCounted, cutoverAt: stamp(preview.cutoverAt), heldForYou: preview.heldForYou } };
    // M2 (LOGIC 2.9): memberships swap at Effective, the new group's next session. At Approved the seat is held
    // (incomingUids, counted as taken) and the person stays in the old group, so its forms and marks still count.
    const next = writeRequest(w, req.id, req, { status: 'Approved', payload: { ...payload, toGroupId: to.id, fromGroupId: from?.id ?? null, trackChange }, ...(actor.system ? {} : { decidedBy: actor.uid, decidedAt: stamp(at) }) }, at);
    w.set(ref.group(to.id), { incomingUids: uniq([...(to.incomingUids || []), member.uid]), updatedAt: stamp(at) }, { merge: true });
    const patch = { notHeldForThem: uniq([...(member.notHeldForThem || []), ...preview.notHeldForThem]).sort((a, b) => a - b), switchPending: { requestId: req.id, toGroupId: to.id, cutoverAt: stamp(preview.cutoverAt) }, updatedAt: stamp(at) };
    w.set(ref.member(cohort.id, member.uid), patch, { merge: true });
    event(w, cohort.id, trackChange ? 'track.approved' : 'switch.approved', actor, `requests/${req.id}`, { status: req.status, groupId: from?.id ?? null }, { status: 'Approved', groupId: to.id, fromSessionNumber: preview.fromSessionNumber, notHeldForThem: preview.notHeldForThem });
    const zone = zoneOf(member, homeZone);
    const mail = mailer(w, cohort, at);
    const leadName = Object.entries(facs).find(([u]) => (to.facilitatorUids || []).includes(u))?.[1]?.firstName ?? null;
    const leads = Object.entries(facs).filter(([u]) => (to.facilitatorUids || []).includes(u)).map(([, f]) => f?.firstName).filter(Boolean);
    const toZone = groupZoneOf(to, homeZone);
    const toMinutes = minutesOf(null, to, cohort);
    mail(TEMPLATES.switchDone, req.id, next.version, member.uid, zone, { groupName: to.name, facilitators: leads.length ? leads : leadName ? [leadName] : [], firstStartAt: preview.cutoverAt, sessionMinutes: toMinutes, groupZone: toZone, groupPath: GROUP_PATH, fromSession: preview.fromSessionNumber, notHeldForThem: preview.notHeldForThem, trackChange });
    for (const [fuid, f] of Object.entries(facs)) {
      const z = zoneOf(f, homeZone);
      const joining = (to.facilitatorUids || []).includes(fuid);
      mail(TEMPLATES.switchFacilitators, req.id, next.version, fuid, z, { direction: joining ? 'joining' : 'leaving', memberName: firstNameOf(member), groupName: joining ? to.name : from?.name || '', number: preview.fromSessionNumber, startAt: preview.cutoverAt, sessionMinutes: toMinutes, groupZone: toZone, ...(joining && from?.name ? { otherGroupName: from.name } : !joining ? { otherGroupName: to.name } : {}) });
    }
    if (!canMove(table, 'Approved', 'Effective', { actor: SYSTEM, receivingAccepted: true })) fail('failed-precondition', 'not-allowed');
    return { requestId: req.id, version: next.version, cohortId: cohort.id, uid: member.uid, fromGroupId: from?.id ?? null, toGroupId: to.id, cutoverAt: preview.cutoverAt };
  }

  async function afterSwitch(done) {
    if (!done) return;
    const { requestId, version, cohortId, uid, fromGroupId, toGroupId, cutoverAt } = done;
    await effects([
      ...(fromGroupId ? [['calendar', 'removeSeriesGuest', { key: jobKey(requestId, 'switchOut', version), cohortId, groupId: fromGroupId, uid, fromAt: cutoverAt }]] : []),
      ['calendar', 'addSeriesGuest', { key: jobKey(requestId, 'switchIn', version), cohortId, groupId: toGroupId, uid, fromAt: cutoverAt, role: 'member' }],
      ['slack', 'move', { key: jobKey(requestId, 'slackMove', version), cohortId, uid, fromGroupId, toGroupId }],
    ]);
    await arm(JOBS.effective, requestId, version, cutoverAt);
  }

  // The person asks to keep a place for the next cohort (E43). auto.moveNextCohort: Automatic approves this side at
  // once; the receiving cohort still accepts (I36).
  async function askNextCohort({ uid, cohortId, reason, offeredBy = null }) {
    if (!offeredBy && (typeof reason !== 'string' || reason.trim().length < 3)) fail('invalid-argument', 'reason');
    const plan = [];
    const out = await db.runTransaction(async (tx) => {
      const cohort = await needCohort(tx, cohortId);
      const homeZone = await needHome(cohort);
      const member = await needParticipant(tx, cohortId, uid);
      if (![...CAN_ASK, 'NotPlaced', 'Confirmed'].includes(member.status)) fail('failed-precondition', 'not-on-course');
      noOpenRequest(await requestsBy(tx, cohortId, uid), [KINDS.permanentSwitch, KINDS.trackChange, KINDS.nextCohort]);
      const at = now();
      const mode = offeredBy ? 'automatic' : modeOf(cohort, member.trackId, AUTO.nextCohort);
      const w = dryRunOn(cohort, AUTO.nextCohort) && !offeredBy ? planWriter(tx, plan) : tx;
      const id = col('requests').doc().id;
      if (!canMove(nextCohortTable, null, 'Submitted', { actor: { self: true } })) fail('failed-precondition', 'not-allowed');
      let req = writeRequest(w, id, null, { cohortId, kind: KINDS.nextCohort, status: 'Submitted', requesterUid: uid, memberId: memberIdOf(cohortId, uid), reason: (reason || 'offered by the team').trim().slice(0, 1000), payload: { fromGroupId: member.groupId ?? null, trackId: member.trackId, toCohortId: cohort.nextCohortId ?? null, offeredBy } }, at);
      event(w, cohortId, 'nextCohort.ask', offeredBy ? offeredBy : { uid, role: 'participant' }, `requests/${id}`, null, { status: 'Submitted' });
      if (!canMove(nextCohortTable, 'Submitted', 'WaitingForTeam', { actor: SYSTEM })) fail('failed-precondition', 'not-allowed');
      req = writeRequest(w, id, { id, ...req }, { status: 'WaitingForTeam' }, at);
      if (mode === 'automatic' && req.payload.toCohortId) {
        const c = { actor: offeredBy ? { admin: offeredBy.admin, powers: offeredBy.powers } : { admin: true }, event: 'approve', now: at, seatFree: true };
        if (!canMove(nextCohortTable, 'WaitingForTeam', 'Approved', c)) fail('failed-precondition', 'not-allowed');
        req = await approveNextHere(w, { cohort, member, req: { id, ...req }, actor: offeredBy || SYSTEM, at });
        return { id, dry: w !== tx, state: 'approved' };
      }
      if (mode !== 'off') {
        writeApproval(w, { kind: APPROVAL.defer, requestId: id, cohortId, subject: { requestId: id, uid, memberId: memberIdOf(cohortId, uid), trackId: member.trackId }, payload: { reason: req.reason, toCohortId: req.payload.toCohortId }, powerNeeded: 'groups', at, version: req.version });
      }
      mailer(w, cohort, at)(TEMPLATES.switchAsked, id, req.version, uid, zoneOf(member, homeZone), { kind: 'nextCohort' });
      return { id, dry: w !== tx, state: 'waiting', version: req.version, ageDays: getSetting(cohort, member.trackId, 'requests.ageDays') };
    });
    if (out.dry) return { state: 'dryRun', plan };
    if (out.state === 'waiting') await arm(JOBS.age, out.id, out.version, now() + out.ageDays * DAY);
    return { state: out.state, requestId: out.id };
  }

  // This cohort lets them go; the receiving cohort gets a rollover item decided by its own team (I36)
  async function approveNextHere(w, { cohort, member, req, actor, at, toCohortId = null }) {
    const target = toCohortId || req.payload.toCohortId;
    if (!target || target === cohort.id) fail('failed-precondition', 'no-next-cohort');
    // RULES-ATTACK C6: only an admin may send it to another cohort than the one asked for, and the target must exist
    if (toCohortId && toCohortId !== req.payload.toCohortId && actor.admin !== true) fail('permission-denied', 'not-team');
    if (typeof w.get === 'function') {
      const dest = await one(w, ref.cohort(target));
      if (!dest || ['Closed', 'Archived'].includes(dest.status)) fail('failed-precondition', 'no-next-cohort');
    }
    const next = writeRequest(w, req.id, req, { status: 'Approved', payload: { ...req.payload, toCohortId: target }, ...(actor.system ? {} : { decidedBy: actor.uid, decidedAt: stamp(at) }) }, at);
    writeApproval(w, {
      kind: APPROVAL.rollover,
      requestId: req.id,
      cohortId: target,
      subject: { requestId: req.id, uid: member.uid, fromCohortId: cohort.id, trackId: member.trackId },
      payload: { reason: req.reason },
      powerNeeded: 'people',
      at,
      version: next.version,
    });
    event(w, cohort.id, 'nextCohort.approved', actor, `requests/${req.id}`, { status: req.status }, { status: 'Approved', toCohortId: target });
    return next;
  }

  // The receiving cohort accepts the place (people + approve there): Effective, MovedToNext here (E43)
  async function acceptRollover({ auth, requestId, version }) {
    const first = await db.runTransaction(async (tx) => one(tx, ref.request(requestId)));
    if (!first || first.kind !== KINDS.nextCohort) fail('not-found', 'no-request');
    const target = first.payload?.toCohortId;
    if (!target) fail('failed-precondition', 'no-next-cohort');
    const actor = await needTeam(auth, target, ['people', 'approve'], { subjectUid: first.requesterUid });
    const out = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (r.version !== version) fail('aborted', 'stale', { decidedBy: r.decidedBy ?? null });
      const c = { actor: SYSTEM, event: 'receivingAccepts', now: now(), receivingAccepted: true };
      if (!canMove(nextCohortTable, r.status, 'Effective', c)) fail('failed-precondition', 'not-approved');
      const cohort = await needCohort(tx, r.cohortId);
      const homeZone = await needHome(cohort);
      const member = await one(tx, ref.member(r.cohortId, r.requesterUid));
      const group = member?.groupId ? await one(tx, ref.group(member.groupId)) : null;
      const targetCohort = target ? await one(tx, ref.cohort(target)) : null;
      const at = now();
      const moveTo = 'MovedToNext';
      // Placed and on: nextCohortEffective (system); Not placed: the team's nextCohort row (LOGIC 2.4)
      const leave = member.status === 'NotPlaced' ? { actor: r.payload.offeredBy ? { admin: r.payload.offeredBy.admin === true, powers: r.payload.offeredBy.powers || [] } : { admin: actor.admin, powers: actor.powers }, event: 'nextCohort', receivingAccepted: true } : { actor: SYSTEM, event: 'nextCohortEffective', receivingAccepted: true };
      if (!canMove(participant, member.status, moveTo, leave)) fail('failed-precondition', 'wrong-state');
      const next = writeRequest(tx, requestId, r, { status: 'Effective' }, at);
      tx.set(ref.member(r.cohortId, r.requesterUid), { status: moveTo, groupId: null, updatedAt: stamp(at) }, { merge: true });
      if (group) tx.set(ref.group(group.id), { memberUids: (group.memberUids || []).filter((u) => u !== r.requesterUid), updatedAt: stamp(at) }, { merge: true });
      closeApproval(tx, APPROVAL.rollover, requestId, 'Done', at, 'accepted');
      if (typeof placeInNextCohort === 'function') await placeInNextCohort(tx, { fromCohortId: r.cohortId, toCohortId: target, uid: r.requesterUid, trackId: r.payload.trackId, requestId, at });
      else tx.set(col('rollovers').doc(`${target}_${r.requesterUid}`), { fromCohortId: r.cohortId, toCohortId: target, uid: r.requesterUid, trackId: r.payload.trackId ?? null, requestId, kind: 'nextCohort', createdAt: stamp(at) });
      event(tx, r.cohortId, 'nextCohort.effective', actor, `requests/${requestId}`, { status: r.status, memberStatus: member.status }, { status: 'Effective', memberStatus: moveTo });
      mailer(tx, cohort, at)(TEMPLATES.nextCohortKept, requestId, next.version, r.requesterUid, zoneOf(member, homeZone), { nextCohortName: targetCohort?.name || 'the next cohort', nextPath: '/account' });
      return { cohortId: r.cohortId, uid: r.requesterUid, groupId: group?.id ?? null, version: next.version };
    });
    if (out.groupId) {
      await effects([
        ['calendar', 'removeSeriesGuest', { key: jobKey(requestId, 'nextOut', out.version), cohortId: out.cohortId, groupId: out.groupId, uid: out.uid, fromAt: now() }],
        ['slack', 'remove', { key: jobKey(requestId, 'nextSlack', out.version), cohortId: out.cohortId, groupId: out.groupId, uid: out.uid }],
      ]);
    }
    return { state: 'effective' };
  }

  // T19's hook: the team offers the next cohort to a Not placed person; the request goes to this side's approval at
  // once (the offering team member's grant is checked by T19's caller) and waits for the receiving cohort
  async function offerNextCohort({ cohortId, uid, actor }) {
    return askNextCohort({ uid, cohortId, reason: 'offered by the team', offeredBy: { uid: actor.uid, role: actor.role, admin: actor.admin === true, powers: actor.powers || [] } });
  }

  // The person withdraws an open switch, track change or next cohort request
  async function withdraw({ uid, requestId }) {
    return db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r || r.requesterUid !== uid) fail('not-found', 'no-request');
      const table = TABLES[r.kind];
      if (!table || ![KINDS.permanentSwitch, KINDS.trackChange, KINDS.nextCohort].includes(r.kind)) fail('invalid-argument', 'wrong-kind');
      if (!canMove(table, r.status, 'Withdrawn', { actor: { self: true }, event: 'withdraw' })) fail('failed-precondition', 'not-open');
      const at = now();
      const ak = APPROVAL[r.kind];
      const waiting = ak && (await one(tx, ref.approval(ak, requestId)))?.state === 'Waiting';
      writeRequest(tx, requestId, r, { status: 'Withdrawn' }, at);
      if (waiting) closeApproval(tx, ak, requestId, 'Done', at, 'withdrawn');
      event(tx, r.cohortId, 'request.withdraw', { uid, role: 'participant' }, `requests/${requestId}`, { status: r.status }, { status: 'Withdrawn' });
      return { state: 'withdrawn' };
    });
  }

  // =====================================================================================================
  // The team decides (switch, trackChange, nextCohort: groups + approve; move: sessions + approve)
  // =====================================================================================================

  async function decide({ auth, requestId, decision, version, groupId = null, overCapacity = false, toCohortId = null, overrideReason = null, note = null }) {
    if (!['approve', 'decline'].includes(decision)) fail('invalid-argument', 'decision');
    const first = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r) fail('not-found', 'no-request');
      // conflict (LOGIC 4.2): someone who leads a group the request is about (either side of a switch)
      const facs = [];
      for (const gid of uniq([r.payload?.groupId, r.payload?.fromGroupId, r.payload?.toGroupId].filter(Boolean))) facs.push(...((await one(tx, ref.group(gid)))?.facilitatorUids || []));
      return { r, facs };
    });
    const { r: r0 } = first;
    const power = POWER[r0.kind];
    if (!power || r0.kind === KINDS.oneWeekSwitch || r0.kind === KINDS.substitute) fail('invalid-argument', 'wrong-kind');
    const actor = await needTeam(auth, r0.cohortId, [power, 'approve'], { subjectUid: r0.requesterUid, groupFacilitators: r0.kind === KINDS.move ? [] : first.facs, overrideReason });
    const team = { admin: actor.admin, powers: actor.powers };
    if (r0.kind === KINDS.move) return decideMove({ actor, team, requestId, decision, version, note });

    const out = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      // LOGIC 4.4: first decision wins
      if (r.version !== version) fail('aborted', 'stale', { decidedBy: r.decidedBy ?? null });
      const table = TABLES[r.kind];
      const at = now();
      const cohort = await needCohort(tx, r.cohortId);
      const homeZone = await needHome(cohort);
      const member = await one(tx, ref.member(r.cohortId, r.requesterUid));
      if (decision === 'decline') {
        if (!canMove(table, r.status, 'Declined', { actor: team, event: 'decline' })) fail('failed-precondition', 'not-open');
        const next = writeRequest(tx, requestId, r, { status: 'Declined', decidedBy: actor.uid, decidedAt: stamp(at) }, at);
        closeApproval(tx, APPROVAL[r.kind], requestId, 'Declined', at, 'declined');
        event(tx, r.cohortId, 'request.decline', actor, `requests/${requestId}`, { status: r.status }, { status: 'Declined' }, actor.override);
        // R10: one short notice
        mailer(tx, cohort, at)(TEMPLATES.declined, requestId, next.version, r.requesterUid, zoneOf(member, homeZone), { kind: DECLINED_KIND[r.kind] || r.kind, ...(typeof note === 'string' && note.trim() ? { note: note.slice(0, 500) } : {}), requestsPath: PAGE_PATH });
        return { state: 'declined' };
      }
      if (r.kind === KINDS.nextCohort) {
        if (!canMove(table, r.status, 'Approved', { actor: team, event: 'approve', seatFree: true })) fail('failed-precondition', 'not-open');
        await approveNextHere(tx, { cohort, member, req: r, actor, at, toCohortId });
        closeApproval(tx, APPROVAL.defer, requestId, 'Done', at, 'approved');
        return { state: 'approved' };
      }
      // switch or track change: the team may pick another group of the right track (trackChange: of the new track)
      const ctx = await readSwitch(tx, r.cohortId, r.requesterUid, groupId || r.payload.toGroupId);
      const to = ctx.to;
      if (!to || to.cohortId !== r.cohortId || !OPEN_GROUP.includes(to.status)) fail('failed-precondition', 'group-closed');
      // M1 (LOGIC 4.2 not conflict): a group the team member picked is checked too, not only the asked ones
      if ((to.facilitatorUids || []).includes(actor.uid) && !(actor.admin && typeof overrideReason === 'string' && overrideReason.trim().length >= 10)) fail('permission-denied', 'conflict');
      const wantTrack = r.kind === KINDS.trackChange ? r.payload.toTrackId : member.trackId;
      if (to.trackId !== wantTrack) fail('failed-precondition', 'other-track');
      const preview = previewOf(ctx, to);
      if (!preview) fail('failed-precondition', 'no-sessions-left');
      const members = held(to).memberUids.length;
      // a seat, or up to groupMax + 1 with a warning (review operator G7); beyond that a seat or a swap is needed
      const c = { actor: team, event: 'approve', now: at, seatFree: preview.seatsLeft > 0, members, groupMax: seatCount(to, cohort), warningShown: overCapacity === true };
      if (!canMove(table, r.status, 'Approved', c)) fail('failed-precondition', r.status === 'WaitingForTeam' ? 'full' : 'not-open');
      const req = { ...r, payload: { ...r.payload, toGroupId: to.id } };
      const facs = await facsOf(tx, ctx, to);
      const done = applySwitch(tx, { ctx, req, to, preview, actor, at, facs, trackChange: r.kind === KINDS.trackChange });
      closeApproval(tx, APPROVAL[r.kind], requestId, 'Done', at, 'approved');
      return { state: 'approved', done };
    });
    if (out.done) await afterSwitch(out.done);
    return { state: out.state };
  }

  // =====================================================================================================
  // Move a session (E31, E31b; G-M1 to G-M8)
  // =====================================================================================================

  async function readMove(tx, sessionId) {
    const session = await one(tx, ref.session(sessionId));
    if (!session) fail('not-found', 'no-session');
    const cohort = await needCohort(tx, session.cohortId);
    const homeZone = await needHome(cohort);
    const group = await one(tx, ref.group(session.groupId));
    if (!group) fail('not-found', 'no-group');
    const groupSessions = await sessionsOf(tx, session.cohortId, [group.id]);
    const facUids = uniq([...(group.facilitatorUids || []), ...(session.substituteUids || [])]);
    const facSessions = await facilitatorSessions(tx, session.cohortId, facUids);
    // expected senders: members at s not away visiting, plus booked visitors (LOGIC 5.5)
    const visits = await many(tx, col('visits').where('cohortId', '==', session.cohortId).where('ownSessionId', '==', session.id));
    const awayUids = visits.filter((v) => v.state === 'Booked').map((v) => v.uid);
    const expected = uniq([...(group.memberUids || []).filter((u) => !awayUids.includes(u)), ...(session.visitorUids || [])]);
    const people = await membersOf(tx, session.cohortId, [...expected, ...facUids]);
    const fws = await firstWeekStart(cohort, homeZone);
    return { session, cohort, homeZone, group, groupSessions, facSessions, expected, facUids, people, fws, at: now() };
  }

  function moveCheck(ctx, startAt) {
    const g = moveGuards({ session: ctx.session, group: ctx.group, cohort: ctx.cohort, groupSessions: ctx.groupSessions, facSessions: ctx.facSessions, startAt, now: ctx.at, firstWeekStart: ctx.fws, homeZone: ctx.homeZone });
    const all = [...ctx.expected, ...ctx.facUids].map((uid) => ({ uid, member: ctx.people[uid] }));
    const free = whoIsFree(all, startAt, g.minutes);
    return { ...g, free, total: all.length, allFree: free.notFree.length === 0 };
  }

  async function moverOf(tx, auth, session, group) {
    if (await leads(tx, group, auth.uid)) return { uid: auth.uid, role: 'facilitator', facilitator: true };
    return null;
  }

  // The picker: for one date in the group's zone (default the session's own date), the times on the hour or half hour
  // that pass G-M1 to G-M5, with how many can come; and the next 7 days with whether a time suits everyone
  async function moveOptions({ auth, sessionId, date = null, days = 7 }) {
    return db.runTransaction(async (tx) => {
      const ctx = await readMove(tx, sessionId);
      const mover = await moverOf(tx, auth, ctx.session, ctx.group);
      if (!mover) await needTeam(auth, ctx.session.cohortId, ['sessions']);
      const zone = zoneOf(mover ? ctx.people[auth.uid] || (await one(tx, ref.member(ctx.session.cohortId, auth.uid))) : null, ctx.homeZone);
      const gz = groupZoneOf(ctx.group, ctx.homeZone);
      const startDate = localDate(Math.max(ctx.at, ms(ctx.session.startsAt) - 3 * DAY), gz);
      const pick = typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) ? date : localDate(ms(ctx.session.startsAt), gz);
      const timesOn = (d) => {
        const out = [];
        for (let i = 0; i < 48; i += 1) {
          const hhmm = `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
          const t = atLocalTime(d, hhmm, gz);
          if (t === ms(ctx.session.startsAt)) continue;
          const c = moveCheck(ctx, t);
          if (c.failed.length) continue;
          out.push({ startAt: iso(t), when: formatForPerson(t, zone, gz), date: formatDateTime(t, zone), free: c.free.free.length, total: c.total, allFree: c.allFree });
        }
        return out;
      };
      const list = [];
      for (let i = 0; i < Math.min(14, Math.max(1, days)); i += 1) {
        const d = addDaysToDate(startDate, i);
        const t = timesOn(d);
        list.push({ date: d, label: formatDateTime(atLocalTime(d, '12:00', gz), gz).split(',')[0], any: t.length > 0, allFree: t.some((x) => x.allFree) });
      }
      const times = timesOn(pick)
        .sort((a, b) => b.free - a.free || ms(a.startAt) - ms(b.startAt))
        .slice(0, 12);
      return {
        sessionId,
        number: ctx.session.number,
        groupName: ctx.group.name,
        now: when(ms(ctx.session.startsAt), zone, gz),
        zone,
        zoneAbbr: zoneAbbr(ctx.at, zone),
        groupZone: gz,
        date: pick,
        days: list,
        times,
        lastSession: ctx.session.number === getSetting(ctx.cohort, ctx.group.trackId, 'sessionCount'),
      };
    });
  }

  // A facilitator of the group, or the team with sessions. All free: the move (held for undo when wired). Not all free:
  // a move request for the team (E31b), unless the team itself moves it with sessions + approve and confirms.
  async function moveSession({ auth, sessionId, startAt, version, confirmNotFree = false, reason = null }) {
    const t = ms(startAt);
    if (!Number.isFinite(t)) fail('invalid-argument', 'start');
    const first = await db.runTransaction(async (tx) => {
      const ctx = await readMove(tx, sessionId);
      if (ctx.session.version !== version) fail('aborted', 'stale');
      const c = moveCheck(ctx, t);
      return { ctx, c, mover: await moverOf(tx, auth, ctx.session, ctx.group) };
    });
    const { ctx, c } = first;
    let actor = first.mover;
    if (!actor) {
      const team = await needTeam(auth, ctx.session.cohortId, ['sessions']);
      actor = { ...team };
    }
    if (ctx.session.status !== 'Scheduled' || ms(ctx.session.startsAt) <= ctx.at) fail('failed-precondition', 'started');
    if (c.failed.length) fail('failed-precondition', `move-${c.failed[0]}`, { failed: c.failed });
    const teamDirect = !actor.facilitator && (actor.admin || (actor.powers || []).includes('approve')) && confirmNotFree === true;
    if (!c.allFree && !teamDirect) return askMove({ actor, ctx, startAt: t, notFree: c.free.notFree, reason });
    const payload = { sessionId, startAt: t, version, excused: c.allFree ? [] : c.free.notFree, requestId: null };
    if (undo && typeof undo.hold === 'function') {
      const h = await undo.hold({ cohort: ctx.cohort, trackId: ctx.group.trackId, actor: { uid: actor.uid, role: actor.role }, kind: UNDO_KINDS.move, objectRef: `sessions/${sessionId}`, payload, jobKey: jobKey(sessionId, 'move', version), automation: 'auto.calendarSync', reason: reason || 'session moved' });
      return { state: 'held', ...h };
    }
    return runMove({ payload, actor });
  }

  async function askMove({ actor, ctx, startAt, notFree, reason }) {
    const { session, group, cohort, homeZone } = ctx;
    if (!canMove(moveTable, null, 'WaitingForTeam', { actor: { facilitator: true, admin: actor.admin, powers: actor.powers }, event: 'ask', gm: { M1: true, M2: true, M3: true, M4: true, M5: true } })) fail('failed-precondition', 'not-allowed');
    const id = `move_${session.id}_${session.version}`;
    const out = await db.runTransaction(async (tx) => {
      const prev = await one(tx, ref.request(id));
      if (prev && prev.status === 'WaitingForTeam') fail('failed-precondition', 'already-asked');
      const at = now();
      const zone = zoneOf(ctx.people[actor.uid], homeZone);
      const req = writeRequest(
        tx,
        id,
        prev,
        { cohortId: session.cohortId, kind: KINDS.move, status: 'WaitingForTeam', requesterUid: actor.uid, payload: { sessionId: session.id, groupId: group.id, number: session.number, fromStartAt: stamp(ms(session.startsAt)), toStartAt: stamp(startAt), sessionVersion: session.version, notFree }, reason: typeof reason === 'string' ? reason.slice(0, 1000) : undefined },
        at,
      );
      writeApproval(tx, {
        kind: APPROVAL.move,
        requestId: id,
        cohortId: session.cohortId,
        subject: { requestId: id, sessionId: session.id, groupId: group.id },
        payload: { number: session.number, from: formatDateTime(ms(session.startsAt), homeZone), to: formatDateTime(startAt, homeZone), notFree, notFreeCount: notFree.length },
        powerNeeded: 'sessions',
        at,
        version: req.version,
        prev,
      });
      event(tx, session.cohortId, 'session.moveAsk', actor, `requests/${id}`, prev ? { status: prev.status } : null, { status: 'WaitingForTeam', toStartAt: iso(startAt), notFree: notFree.length });
      return { version: req.version, zone, ageDays: getSetting(cohort, group.trackId, 'requests.ageDays') };
    });
    await arm(JOBS.age, id, out.version, now() + out.ageDays * DAY);
    return { state: 'waiting', requestId: id, notFree: notFree.length, when: formatDateTime(startAt, out.zone) };
  }

  async function decideMove({ actor, team, requestId, decision, version, note }) {
    return db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (r.version !== version) fail('aborted', 'stale', { decidedBy: r.decidedBy ?? null });
      const at = now();
      if (decision === 'decline') {
        if (!canMove(moveTable, r.status, 'Declined', { actor: team, event: 'decline' })) fail('failed-precondition', 'not-open');
        const cohort = await needCohort(tx, r.cohortId);
        const homeZone = await needHome(cohort);
        const fac = await one(tx, ref.member(r.cohortId, r.requesterUid));
        const next = writeRequest(tx, requestId, r, { status: 'Declined', decidedBy: actor.uid, decidedAt: stamp(at) }, at);
        closeApproval(tx, APPROVAL.move, requestId, 'Declined', at, 'declined');
        event(tx, r.cohortId, 'request.decline', actor, `requests/${requestId}`, { status: r.status }, { status: 'Declined' });
        mailer(tx, cohort, at)(TEMPLATES.declined, requestId, next.version, r.requesterUid, zoneOf(fac, homeZone), { kind: 'move', number: r.payload?.number, ...(typeof note === 'string' && note.trim() ? { note: note.slice(0, 500) } : {}), requestsPath: PAGE_PATH });
        return { state: 'declined' };
      }
      const ctx = await readMove(tx, r.payload.sessionId);
      if (ctx.session.version !== r.payload.sessionVersion) fail('aborted', 'session-changed');
      const t = ms(r.payload.toStartAt);
      const c = moveCheck(ctx, t);
      if (!canMove(moveTable, r.status, 'Approved', { actor: team, event: 'approve', gm: c.gm })) fail('failed-precondition', c.failed.length ? `move-${c.failed[0]}` : 'not-open');
      writeRequest(tx, requestId, r, { status: 'Approved', decidedBy: actor.uid, decidedAt: stamp(at), payload: { ...r.payload, excused: c.free.notFree } }, at);
      closeApproval(tx, APPROVAL.move, requestId, 'Done', at, 'approved');
      event(tx, r.cohortId, 'request.approve', actor, `requests/${requestId}`, { status: r.status }, { status: 'Approved' });
      const applied = applyMoveTx(tx, ctx, { startAt: t, excused: c.free.notFree, requestId, actor, at });
      return { state: 'approved', applied };
    }).then(async (out) => {
      if (out.applied) await afterMove(out.applied);
      return { state: out.state };
    });
  }

  // ----- a new date for a session that was Not held (R5, LOGIC 4.3 "new date", E34 and E35) -----

  // The facilitator who leads the group, within notHeld.newDateDays of the Not held; after that (or any time) the
  // team with sessions. The time passes the same G-M1 to G-M5 checks as a move. A new instance of the same number is
  // made (Scheduled, version 1): T25's newDateDue then finds it and stays quiet; T24 and T25 arm its timers.
  async function newSessionDate({ auth, sessionId, startAt }) {
    const t = ms(startAt);
    if (!Number.isFinite(t)) fail('invalid-argument', 'start');
    const first = await db.runTransaction(async (tx) => {
      const ctx = await readMove(tx, sessionId);
      const log = await one(tx, col('checkins').doc(sessionId));
      return { ctx, log, mover: await moverOf(tx, auth, ctx.session, ctx.group) };
    });
    const { ctx: c0, log } = first;
    if (c0.session.status !== 'NotHeld') fail('failed-precondition', 'not-not-held');
    if (log?.movedTo) fail('failed-precondition', 'moved-done');
    let actor = first.mover;
    if (actor) {
      const days = getSetting(c0.cohort, c0.group.trackId, 'notHeld.newDateDays');
      const since = ms(log?.notHeldSince);
      if (since != null && c0.at > since + days * DAY) actor = null; // too late for the facilitator: the team decides
    }
    if (!actor) actor = await needTeam(auth, c0.session.cohortId, ['sessions'], { groupFacilitators: [] });
    const out = await db.runTransaction(async (tx) => {
      const ctx = await readMove(tx, sessionId);
      if (ctx.session.status !== 'NotHeld') fail('failed-precondition', 'not-not-held');
      const newId = `${sessionId}-n${nextVersion(ctx.session.newDateCount ?? 0)}`;
      if (await one(tx, ref.session(newId))) fail('failed-precondition', 'already-dated');
      const c = moveCheck({ ...ctx, session: { ...ctx.session, id: newId } }, t);
      if (c.failed.length) fail('failed-precondition', `move-${c.failed[0]}`, { failed: c.failed });
      const { session, cohort, group, homeZone, people } = ctx;
      const at = ctx.at;
      const W = windowHoursOf(cohort, group.trackId);
      const deadline = t + (W + getSetting(cohort, group.trackId, 'checkin.deadlineHours')) * HOUR;
      const minutes = minutesOf(session, group, cohort);
      tx.set(ref.session(newId), { cohortId: session.cohortId, groupId: session.groupId, trackId: session.trackId ?? group.trackId ?? null, number: session.number, startsAt: stamp(t), durationMin: minutes, status: 'Scheduled', version: 1, checkInDeadlineAt: stamp(deadline), newDateFor: session.id, createdAt: stamp(at), updatedAt: stamp(at) });
      tx.set(ref.session(session.id), { newDateCount: nextVersion(session.newDateCount ?? 0), newDateSessionId: newId, updatedAt: stamp(at) }, { merge: true });
      event(tx, session.cohortId, 'session.newDate', actor, `sessions/${newId}`, null, { status: 'Scheduled', number: session.number, startsAt: iso(t), from: session.id });
      const mail = mailer(tx, cohort, at);
      const gz = groupZoneOf(group, homeZone);
      for (const uid of uniq([...(group.memberUids || []), ...(group.facilitatorUids || [])])) {
        const z = zoneOf(people[uid], homeZone);
        if (z) mail(TEMPLATES.newDate, newId, 1, uid, z, { number: session.number, startAt: t, groupName: group.name, groupPath: GROUP_PATH, fromStartAt: ms(session.startsAt), sessionMinutes: minutes, groupZone: gz, newDate: true }, t - at < DAY);
      }
      return { newId, cohortId: session.cohortId, groupId: group.id, startAt: t, durationMin: minutes, notFree: c.free.notFree.length };
    });
    await effects([['calendar', 'addSession', { key: jobKey(out.newId, 'calendarAdd', 1), cohortId: out.cohortId, groupId: out.groupId, sessionId: out.newId, startAt: out.startAt, durationMin: out.durationMin }]]);
    if (typeof onSessionChanged === 'function') await onSessionChanged({ sessionId: out.newId, version: 1 });
    return { state: 'dated', sessionId: out.newId, notFree: out.notFree };
  }

  // T16 executor for 'session.move', and the direct path without undo
  async function runMove({ payload, actor }) {
    const { sessionId, startAt, version, excused = [], requestId = null } = payload || {};
    const out = await db.runTransaction(async (tx) => {
      const ctx = await readMove(tx, sessionId);
      if (ctx.session.version !== version) return { done: false, why: 'stale' };
      if (ctx.session.status !== 'Scheduled' || ms(ctx.session.startsAt) <= ctx.at) return { done: false, why: 'started' };
      const c = moveCheck(ctx, startAt);
      if (c.failed.length) return { done: false, why: `move-${c.failed[0]}` };
      return { done: true, applied: applyMoveTx(tx, ctx, { startAt, excused, requestId, actor, at: ctx.at }) };
    });
    if (out.done) await afterMove(out.applied);
    return out.done ? { state: 'moved', when: out.applied.when, version: out.applied.version } : { state: 'unchanged', why: out.why };
  }

  // E31 in one transaction: version + 1, the check-in deadline follows, visits and substitutes re-checked (G-M7), the
  // "time changed" email when the weekly email already went (G-M8), make-up offers for excused members (E31b)
  function applyMoveTx(tx, ctx, { startAt, excused, requestId, actor, at }) {
    const { session, cohort, homeZone, group, people } = ctx;
    const trackId = group.trackId;
    const old = ms(session.startsAt);
    const version = nextVersion(session.version);
    const W = windowHoursOf(cohort, trackId);
    const deadline = startAt + (W + getSetting(cohort, trackId, 'checkin.deadlineHours')) * HOUR;
    // H3: the members this move excused are written on the instance; T24 judge gives them NotHeldForThem, not Missed
    tx.set(ref.session(session.id), { startsAt: stamp(startAt), version, movedFrom: stamp(old), checkInDeadlineAt: stamp(deadline), excusedUids: uniq(excused), updatedAt: stamp(at) }, { merge: true });
    event(tx, session.cohortId, 'session.move', actor, `sessions/${session.id}`, { startsAt: iso(old), version: session.version }, { startsAt: iso(startAt), version, excused: excused.length, requestId });
    const mail = mailer(tx, cohort, at);
    const gz = groupZoneOf(group, homeZone);
    const urgent = startAt - at < DAY || old - at < DAY;
    const weekly = getSetting(cohort, trackId, 'session.weeklyEmail');
    const sentWeekly = (z) => weekly !== 'off' && weeklyEmailAt({ startAt: old, zone: z, days: weekly.days ?? 2, at: weekly.at ?? '18:00' }) <= at;
    for (const uid of uniq([...(group.memberUids || []), ...(session.visitorUids || []), ...(group.facilitatorUids || [])])) {
      const z = zoneOf(people[uid], homeZone);
      if (!z || !sentWeekly(z)) continue;
      mail(TEMPLATES.timeChanged, session.id, version, uid, z, { number: session.number, startAt, groupName: group.name, groupPath: GROUP_PATH, fromStartAt: old, sessionMinutes: minutesOf(session, group, cohort), groupZone: gz }, urgent);
    }
    for (const uid of excused) {
      const z = zoneOf(people[uid], homeZone);
      if (z) mail(TEMPLATES.makeUp, session.id, version, uid, z, { number: session.number, startAt, groupName: group.name, choosePath: `${PAGE_PATH}?cohort=${encodeURIComponent(session.cohortId)}&view=week&session=${session.number}` });
    }
    return { cohortId: session.cohortId, groupId: group.id, sessionId: session.id, version, startAt, durationMin: minutesOf(session, group, cohort), excused, when: formatDateTime(startAt, gz) };
  }

  async function afterMove(applied) {
    await effects([['calendar', 'moveInstance', { key: jobKey(applied.sessionId, 'calendarMove', applied.version), cohortId: applied.cohortId, groupId: applied.groupId, sessionId: applied.sessionId, version: applied.version, startAt: applied.startAt, durationMin: applied.durationMin }]]);
    await onSessionMoved({ sessionId: applied.sessionId });
    if (typeof onSessionChanged === 'function') await onSessionChanged({ sessionId: applied.sessionId, version: applied.version });
  }

  // 5.8 rule 4 and G-M7, after any move (ours, E36, or T25's Moved): visits booked on it that no longer fit their make-up
  // period are cancelled with a notice; a substitute who is no longer free (overlap or hours) loses the cover and the
  // substitute request reopens. Visits whose OWN instance moved are re-checked the same way.
  async function onSessionMoved({ sessionId }) {
    const out = await db.runTransaction(async (tx) => {
      const session = await one(tx, ref.session(sessionId));
      if (!session) return { visits: 0, subs: 0 };
      const cohort = await needCohort(tx, session.cohortId);
      const homeZone = await needHome(cohort);
      const switches = (await many(tx, col('requests').where('cohortId', '==', session.cohortId).where('kind', '==', KINDS.oneWeekSwitch))).filter(
        (r) => r.status === 'Booked' && (r.payload?.hostSessionId === sessionId || r.payload?.ownSessionId === sessionId),
      );
      const subs = (await many(tx, col('requests').where('cohortId', '==', session.cohortId).where('kind', '==', KINDS.substitute))).filter((r) => ['Open', 'PartlyCovered', 'Covered', 'Flagged'].includes(r.status) && r.payload?.instances?.[sessionId]);
      const others = new Map();
      for (const r of switches) {
        for (const id of [r.payload.hostSessionId, r.payload.ownSessionId]) if (id !== sessionId && !others.has(id)) others.set(id, await one(tx, ref.session(id)));
      }
      const subUids = subs.map((r) => r.payload.instances[sessionId].assignedUid).filter(Boolean);
      const people = await membersOf(tx, session.cohortId, [...switches.map((r) => r.requesterUid), ...subUids]);
      const subClash = {};
      for (const uid of subUids) subClash[uid] = await facilitatorSessions(tx, session.cohortId, [uid]);
      const hostGroups = {};
      for (const s of [session, ...others.values()]) if (s?.groupId && !(s.groupId in hostGroups)) hostGroups[s.groupId] = await one(tx, ref.group(s.groupId));
      const at = now();
      const mail = mailer(tx, cohort, at);
      let visits = 0;
      for (const r of switches) {
        const host = r.payload.hostSessionId === sessionId ? session : others.get(r.payload.hostSessionId);
        const own = r.payload.ownSessionId === sessionId ? session : others.get(r.payload.ownSessionId);
        if (!host || !own) continue;
        const period = makeUpPeriod(ms(own.startsAt), homeZone, cohort.format);
        const hostAt = ms(host.startsAt);
        if (hostAt >= period.from && hostAt < period.to && (cohort.format !== 'intensive' || localDate(hostAt, homeZone) === localDate(ms(own.startsAt), homeZone))) {
          tx.set(ref.request(r.id), { payload: { ...r.payload, hostStartAt: stamp(hostAt) }, updatedAt: stamp(at) }, { merge: true });
          continue;
        }
        const next = writeRequest(tx, r.id, r, { status: 'Cancelled', payload: { ...r.payload, why: 'moved' } }, at);
        tx.set(ref.session(host.id), { visitorUids: (host.visitorUids || []).filter((u) => u !== r.requesterUid), updatedAt: stamp(at) }, { merge: true });
        tx.set(ref.visit(r.payload.ownSessionId, r.requesterUid), { state: 'Cancelled', updatedAt: stamp(at) }, { merge: true });
        event(tx, session.cohortId, 'switch.weekMoved', SYSTEM, `requests/${r.id}`, { status: 'Booked' }, { status: 'Cancelled' });
        mail(TEMPLATES.visitMoved, r.id, next.version, r.requesterUid, zoneOf(people[r.requesterUid], homeZone), { number: r.payload.sessionNumber, startAt: ms(host.startsAt), hostGroupName: hostGroups[host.groupId]?.name || '', switchPath: `${PAGE_PATH}?cohort=${encodeURIComponent(session.cohortId)}&view=week` });
        visits += 1;
      }
      const lost = [];
      for (const r of subs) {
        const inst = r.payload.instances[sessionId];
        const uid = inst.assignedUid;
        if (!uid) continue;
        const start = ms(session.startsAt);
        const len = session.durationMin;
        const clash = subClash[uid].some((s) => s.id !== sessionId && !GONE.includes(s.status) && ms(s.startsAt) < start + len * MIN && ms(s.startsAt) + (s.durationMin ?? len) * MIN > start);
        const free = people[uid] && (!(people[uid].availability || []).length || fitsHours(people[uid], start, len));
        if (!clash && free) continue;
        const instances = { ...r.payload.instances, [sessionId]: { ...inst, status: 'Uncovered', assignedUid: null, lostUid: uid } };
        // G11 rows Covered, PartlyCovered to Open or PartlyCovered (event lostCover); Flagged has no row and stays
        const assignedAfter = Object.values(instances).filter((x) => x.status === 'Assigned').length;
        const target = coverStatus(instances);
        const moved = check(subTable, r.status, target, { actor: SYSTEM, event: 'lostCover', lostCover: true, assignedAfter }).ok;
        const next = writeRequest(tx, r.id, r, { status: moved ? target : r.status, payload: { ...r.payload, instances } }, at);
        tx.set(ref.session(sessionId), { substituteUids: (session.substituteUids || []).filter((u) => u !== uid), updatedAt: stamp(at) }, { merge: true });
        event(tx, session.cohortId, 'sub.lost', SYSTEM, `requests/${r.id}`, { assignedUid: uid }, { assignedUid: null, sessionId });
        mail(TEMPLATES.subLost, r.id, next.version, uid, zoneOf(people[uid], homeZone), { number: session.number, startAt: start, groupName: hostGroups[session.groupId]?.name || '' }, true);
        // the flag timer of the old version is void: arm a new one (E76)
        lost.push({ id: r.id, version: next.version, at: start - getSetting(cohort, null, 'sub.flagHours') * HOUR });
      }
      return { visits, lost };
    });
    for (const l of out.lost) await arm(JOBS.subFlag, l.id, l.version, Math.max(now(), l.at), { sessionId });
    return { visits: out.visits, subs: out.lost.length };
  }

  // =====================================================================================================
  // Need a substitute (E44, E45, E76; R13, R16)
  // =====================================================================================================

  // Per instance: Asked, Accepted, Assigned, Uncovered. The request: Covered when every instance is Assigned,
  // PartlyCovered when some are, Open otherwise.
  function coverStatus(instances) {
    const list = Object.values(instances);
    const assigned = list.filter((i) => i.status === 'Assigned').length;
    if (assigned === list.length) return 'Covered';
    return assigned ? 'PartlyCovered' : 'Open';
  }

  // Current facilitators of the track who could cover [start, start + L): not the requester, not of this group, not
  // Ended, Past or Withdrew (R13), no overlap with anything they lead or cover, free by their hours. Pool first.
  async function candidatesFor(tx, cohortId, trackId, requesterUid, group, instances) {
    const facs = (await many(tx, col('members').where('cohortId', '==', cohortId).where('role', '==', 'facilitator'))).filter(
      (f) => f.trackId === trackId && f.uid !== requesterUid && !(group.facilitatorUids || []).includes(f.uid) && !FAC_GONE.includes(f.status),
    );
    const out = [];
    for (const f of facs) {
      const theirs = await facilitatorSessions(tx, cohortId, [f.uid]);
      const fits = instances.every((s) => {
        const start = ms(s.startsAt);
        const len = s.durationMin;
        const clash = theirs.some((x) => x.id !== s.id && !GONE.includes(x.status) && ms(x.startsAt) < start + len * MIN && ms(x.startsAt) + (x.durationMin ?? len) * MIN > start);
        return !clash && (!(f.availability || []).length || fitsHours(f, start, len));
      });
      if (fits) out.push(f);
    }
    out.sort((a, b) => Number(b.status === 'Pool') - Number(a.status === 'Pool') || String(a.uid).localeCompare(String(b.uid)));
    return out;
  }

  async function askSubstitute({ auth, sessionIds, reason = null }) {
    const ids = uniq(Array.isArray(sessionIds) ? sessionIds.filter((x) => typeof x === 'string' && x) : []);
    if (!ids.length || ids.length > 20) fail('invalid-argument', 'sessions');
    const plan = [];
    const out = await db.runTransaction(async (tx) => {
      const instances = [];
      for (const id of ids) {
        const s = await one(tx, ref.session(id));
        if (!s) fail('not-found', 'no-session');
        instances.push(s);
      }
      const group = await one(tx, ref.group(instances[0].groupId));
      if (!group || instances.some((s) => s.groupId !== group.id)) fail('invalid-argument', 'one-group');
      const cohort = await needCohort(tx, group.cohortId);
      const homeZone = await needHome(cohort);
      const at = now();
      const isLead = await leads(tx, group, auth.uid);
      const started = instances.filter((s) => s.status !== 'Scheduled' || ms(s.startsAt) <= at).length;
      const c = { actor: { facilitator: isLead }, event: 'ask', now: at, instancesStarted: started, requesterLeads: isLead };
      const asked = check(subTable, null, 'Open', c);
      if (!asked.ok) fail(asked.reason === 'not-permitted' ? 'permission-denied' : 'failed-precondition', asked.reason === 'not-permitted' ? 'not-yours' : started ? 'started' : 'not-yours');
      const open = (await requestsBy(tx, group.cohortId, auth.uid)).filter((r) => r.kind === KINDS.substitute && ['Open', 'PartlyCovered', 'Flagged'].includes(r.status));
      if (open.some((r) => ids.some((i) => r.payload?.instances?.[i]))) fail('failed-precondition', 'already-asked');
      const co = (group.facilitatorUids || []).find((u) => u !== auth.uid) || null;
      const coOk = co ? await leads(tx, group, co) : false;
      const candidates = coOk ? [] : await candidatesFor(tx, group.cohortId, group.trackId, auth.uid, group, instances);
      const people = await membersOf(tx, group.cohortId, [auth.uid, ...(coOk ? [co] : []), ...candidates.map((f) => f.uid)]);
      const mode = modeOf(cohort, group.trackId, AUTO.subRequest);
      const w = dryRunOn(cohort, AUTO.subRequest) ? planWriter(tx, plan) : tx;
      const id = col('requests').doc().id;
      const stage = coOk ? 'askCo' : 'askPool';
      const inst = {};
      for (const s of instances) inst[s.id] = { number: s.number, groupId: group.id, startsAt: stamp(ms(s.startsAt)), status: 'Asked', asked: coOk ? [co] : mode === 'automatic' ? candidates.map((f) => f.uid) : [], assignedUid: null };
      const req = writeRequest(w, id, null, { cohortId: group.cohortId, kind: KINDS.substitute, status: 'Open', requesterUid: auth.uid, reason: typeof reason === 'string' ? reason.slice(0, 1000) : undefined, payload: { groupId: group.id, stage, coUid: coOk ? co : null, instances: inst, candidates: candidates.map((f) => f.uid) } }, at);
      event(w, group.cohortId, 'sub.request', { uid: auth.uid, role: 'facilitator' }, `requests/${id}`, null, { status: 'Open', stage, sessions: ids.length });
      const mail = mailer(w, cohort, at);
      const first = Math.min(...instances.map((s) => ms(s.startsAt)));
      const urgent = first - at < DAY;
      const answerPath = `${PAGE_PATH}?cohort=${encodeURIComponent(group.cohortId)}&request=${id}`;
      const subFacts = { groupName: group.name, requesterName: firstNameOf(people[auth.uid]), sessions: instances.map((s) => ({ number: s.number, startAt: ms(s.startsAt) })), sessionMinutes: minutesOf(instances[0], group, cohort), groupZone: groupZoneOf(group, homeZone), answerPath };
      if (coOk) {
        const z = zoneOf(people[co], homeZone);
        mail(TEMPLATES.subCoAsk, id, req.version, co, z, { ...subFacts, alone: true }, urgent);
      } else if (mode === 'automatic') {
        for (const f of candidates) {
          const z = zoneOf(people[f.uid], homeZone);
          mail(TEMPLATES.subAsk, id, req.version, f.uid, z, { ...subFacts, pool: f.status === 'Pool' }, urgent);
        }
      }
      // the team always sees it; Ask me first or no one to ask: a Needs you item to send the asks or assign one
      if (!coOk && (mode !== 'automatic' || !candidates.length)) {
        writeApproval(w, { kind: APPROVAL.substitute, requestId: id, cohortId: group.cohortId, subject: { requestId: id, groupId: group.id, sessionIds: ids }, payload: { why: candidates.length ? 'askFirst' : 'noCandidates', candidates: candidates.map((f) => f.uid) }, powerNeeded: 'sessions', at, version: req.version });
      }
      const flagHours = getSetting(cohort, group.trackId, 'sub.flagHours');
      const last = Math.max(...instances.map((s) => ms(s.startsAt)));
      return { id, version: req.version, dry: w !== tx, flags: instances.map((s) => ({ sessionId: s.id, at: ms(s.startsAt) - flagHours * HOUR })), last, stage, asked: coOk ? 1 : mode === 'automatic' ? candidates.length : 0 };
    });
    if (out.dry) return { state: 'dryRun', plan };
    for (const f of out.flags) await arm(JOBS.subFlag, out.id, out.version, Math.max(now(), f.at), { sessionId: f.sessionId });
    await arm(JOBS.subExpire, out.id, out.version, out.last);
    return { state: 'open', requestId: out.id, stage: out.stage, asked: out.asked };
  }

  // The co-facilitator answers "Can you lead alone?": yes closes it with no substitute; no asks the pool
  async function coAnswer({ uid, requestId, yes }) {
    const out = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r || r.kind !== KINDS.substitute || r.payload?.coUid !== uid || r.payload.stage !== 'askCo') fail('not-found', 'no-request');
      const group = await one(tx, ref.group(r.payload.groupId));
      if (!(await leads(tx, group, uid))) fail('permission-denied', 'not-yours');
      const cohort = await needCohort(tx, r.cohortId);
      const homeZone = await needHome(cohort);
      const at = now();
      const ids = Object.keys(r.payload.instances);
      const instances = [];
      for (const id of ids) instances.push(await one(tx, ref.session(id)));
      if (instances.some((s) => !s || ms(s.startsAt) <= at)) fail('failed-precondition', 'started');
      if (yes === true) {
        const c = { actor: { facilitator: true }, event: 'assign', candidateCurrent: true, candidateSameTrack: true, candidatePast: false, candidateOverlap: false, candidateIsRequester: false, candidateConfirmed: true };
        if (!canMove(subTable, r.status, 'Covered', c)) fail('failed-precondition', 'not-open');
        const inst = Object.fromEntries(ids.map((i) => [i, { ...r.payload.instances[i], status: 'Assigned', assignedUid: uid, leadsAlone: true }]));
        writeRequest(tx, requestId, r, { status: 'Covered', payload: { ...r.payload, stage: 'coAlone', instances: inst } }, at);
        event(tx, r.cohortId, 'sub.coAlone', { uid, role: 'facilitator' }, `requests/${requestId}`, { status: r.status }, { status: 'Covered' });
        return { state: 'covered' };
      }
      const candidates = await candidatesFor(tx, r.cohortId, group.trackId, r.requesterUid, group, instances);
      const people = await membersOf(tx, r.cohortId, candidates.map((f) => f.uid));
      const requester = await one(tx, ref.member(r.cohortId, r.requesterUid));
      const mode = modeOf(cohort, group.trackId, AUTO.subRequest);
      const inst = Object.fromEntries(ids.map((i) => [i, { ...r.payload.instances[i], asked: mode === 'automatic' ? candidates.map((f) => f.uid) : [] }]));
      const next = writeRequest(tx, requestId, r, { payload: { ...r.payload, stage: 'askPool', instances: inst, candidates: candidates.map((f) => f.uid) } }, at);
      event(tx, r.cohortId, 'sub.coDeclined', { uid, role: 'facilitator' }, `requests/${requestId}`, { stage: 'askCo' }, { stage: 'askPool', asked: candidates.length });
      if (mode === 'automatic') {
        for (const f of candidates) {
          const z = zoneOf(people[f.uid], homeZone);
          mailer(tx, cohort, at)(TEMPLATES.subAsk, requestId, next.version, f.uid, z, { groupName: group.name, requesterName: firstNameOf(requester), sessions: instances.map((s) => ({ number: s.number, startAt: ms(s.startsAt) })), sessionMinutes: minutesOf(instances[0], group, cohort), groupZone: groupZoneOf(group, homeZone), pool: f.status === 'Pool', answerPath: `${PAGE_PATH}?cohort=${encodeURIComponent(r.cohortId)}&request=${requestId}` }, ms(instances[0].startsAt) - at < DAY);
        }
      }
      if (mode !== 'automatic' || !candidates.length) {
        writeApproval(tx, { kind: APPROVAL.substitute, requestId, cohortId: r.cohortId, subject: { requestId, groupId: group.id, sessionIds: ids }, payload: { why: candidates.length ? 'askFirst' : 'noCandidates', candidates: candidates.map((f) => f.uid) }, powerNeeded: 'sessions', at, version: next.version });
      }
      return { state: 'asking', asked: mode === 'automatic' ? candidates.length : 0 };
    });
    return out;
  }

  // A substitute accepts an instance (E45), or confirms the team's pick. Checks the guards again in the transaction.
  async function acceptSubstitute({ uid, requestId, sessionId }) {
    const out = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r || r.kind !== KINDS.substitute) fail('not-found', 'no-request');
      const inst = r.payload?.instances?.[sessionId];
      if (!inst) fail('not-found', 'no-session');
      if (!(inst.asked || []).includes(uid) && inst.teamPick !== uid) fail('permission-denied', 'not-asked');
      if (inst.status === 'Assigned') fail('failed-precondition', 'taken');
      const session = await one(tx, ref.session(sessionId));
      const group = await one(tx, ref.group(r.payload.groupId));
      const cohort = await needCohort(tx, r.cohortId);
      const homeZone = await needHome(cohort);
      const fac = await one(tx, ref.member(r.cohortId, uid));
      const theirs = await facilitatorSessions(tx, r.cohortId, [uid]);
      const at = now();
      const start = ms(session.startsAt);
      const len = session.durationMin;
      if (session.status !== 'Scheduled' || start <= at) fail('failed-precondition', 'started');
      const overlap = theirs.some((x) => x.id !== sessionId && !GONE.includes(x.status) && ms(x.startsAt) < start + len * MIN && ms(x.startsAt) + (x.durationMin ?? len) * MIN > start);
      const instances = { ...r.payload.instances, [sessionId]: { ...inst, status: 'Assigned', assignedUid: uid, at: stamp(at) } };
      const to = coverStatus(instances);
      const c = {
        actor: { facilitator: true },
        event: 'assign',
        candidateCurrent: !!fac && fac.role === 'facilitator' && !FAC_GONE.includes(fac.status),
        candidateSameTrack: fac?.trackId === group.trackId,
        candidatePast: fac?.status === 'Past',
        candidateOverlap: overlap,
        candidateIsRequester: uid === r.requesterUid,
        candidateConfirmed: true,
      };
      const ok = check(subTable, r.status, to, c);
      if (!ok.ok) fail('failed-precondition', overlap ? 'clash' : ok.reason.startsWith('guard') ? 'not-eligible' : 'not-open');
      if ((session.substituteUids || []).length >= SESSION.maxSubstitutes) fail('failed-precondition', 'taken');
      const next = writeRequest(tx, requestId, r, { status: to, payload: { ...r.payload, instances } }, at);
      tx.set(ref.session(sessionId), { substituteUids: uniq([...(session.substituteUids || []), uid]), updatedAt: stamp(at) }, { merge: true });
      event(tx, r.cohortId, 'sub.assign', { uid, role: 'facilitator' }, `requests/${requestId}`, { status: r.status }, { status: to, sessionId, assignedUid: uid });
      const mode = modeOf(cohort, group.trackId, AUTO.subAdded);
      return { to, version: next.version, session, group, cohort, homeZone, fac, mode, at };
    });
    // "Who leads this week" to the group, each in their zone (second transaction: reads first, then the outbox rows)
    if (out.mode === 'automatic') await mailGroupLeads(requestId, out);
    else if (out.mode === 'ask') {
      await db.runTransaction(async (tx) => {
        writeApproval(tx, { kind: APPROVAL.substituteAdded, requestId: `${requestId}_${out.session.id}`, cohortId: out.cohort.id, subject: { requestId, sessionId: out.session.id, uid }, payload: { firstName: out.fac?.firstName ?? null }, powerNeeded: 'sessions', at: out.at, version: out.version });
        // L3: the item opening is in the timeline like every other Needs you item
        event(tx, out.cohort.id, 'needsYou.add', SYSTEM, `requests/${requestId}`, null, { kind: APPROVAL.substituteAdded, sessionId: out.session.id });
      });
    }
    await effects([
      ['calendar', 'addInstanceGuest', { key: jobKey(requestId, 'subGuest', out.version), cohortId: out.cohort.id, groupId: out.group.id, sessionId: out.session.id, uid, role: 'substitute' }],
      ['calendar', 'addCohost', { key: jobKey(requestId, 'subCohost', out.version), cohortId: out.cohort.id, groupId: out.group.id, sessionId: out.session.id, uid, regular: false }],
    ]);
    return { state: out.to === 'Covered' ? 'covered' : 'partlyCovered' };
  }

  async function mailGroupLeads(requestId, out) {
    await db.runTransaction(async (tx) => {
      const people = await membersOf(tx, out.cohort.id, out.group.memberUids || []);
      const mail = mailer(tx, out.cohort, out.at);
      const start = ms(out.session.startsAt);
      for (const [uid, m] of Object.entries(people)) {
        const z = zoneOf(m, out.homeZone);
        if (z) mail(TEMPLATES.subLeads, `${requestId}_${out.session.id}`, out.version, uid, z, { number: out.session.number, startAt: start, groupName: out.group.name, substituteName: firstNameOf(out.fac), sessionMinutes: minutesOf(out.session, out.group, out.cohort), groupZone: groupZoneOf(out.group, out.homeZone) }, start - out.at < DAY);
      }
    });
  }

  // The team picks a substitute (sessions): the instance waits for that facilitator to confirm (acceptSubstitute)
  async function assignSubstitute({ auth, requestId, sessionId, facilitatorUid }) {
    const r0 = await db.runTransaction(async (tx) => one(tx, ref.request(requestId)));
    if (!r0 || r0.kind !== KINDS.substitute) fail('not-found', 'no-request');
    const actor = await needTeam(auth, r0.cohortId, ['sessions'], { subjectUid: r0.requesterUid });
    return db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      const inst = r.payload?.instances?.[sessionId];
      if (!inst || inst.status === 'Assigned') fail('failed-precondition', 'not-open');
      const cohort = await needCohort(tx, r.cohortId);
      const homeZone = await needHome(cohort);
      const fac = await one(tx, ref.member(r.cohortId, facilitatorUid));
      const group = await one(tx, ref.group(r.payload.groupId));
      const requester = await one(tx, ref.member(r.cohortId, r.requesterUid));
      if (!fac || fac.role !== 'facilitator' || fac.trackId !== group.trackId || FAC_GONE.includes(fac.status) || facilitatorUid === r.requesterUid) fail('failed-precondition', 'not-eligible');
      const session = await one(tx, ref.session(sessionId));
      const at = now();
      const instances = { ...r.payload.instances, [sessionId]: { ...inst, teamPick: facilitatorUid, asked: uniq([...(inst.asked || []), facilitatorUid]) } };
      const next = writeRequest(tx, requestId, r, { payload: { ...r.payload, instances } }, at);
      event(tx, r.cohortId, 'sub.teamPick', actor, `requests/${requestId}`, null, { sessionId, teamPick: facilitatorUid });
      const z = zoneOf(fac, homeZone);
      mailer(tx, cohort, at)(TEMPLATES.subAsk, requestId, next.version, facilitatorUid, z, { groupName: group.name, requesterName: firstNameOf(requester), sessions: [{ number: session.number, startAt: ms(session.startsAt) }], sessionMinutes: minutesOf(session, group, cohort), groupZone: groupZoneOf(group, homeZone), teamPick: true, answerPath: `${PAGE_PATH}?cohort=${encodeURIComponent(r.cohortId)}&request=${requestId}` }, ms(session.startsAt) - at < DAY);
      return { state: 'asked' };
    });
  }

  async function cancelSubstitute({ uid, requestId }) {
    const out = await db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r || r.kind !== KINDS.substitute || r.requesterUid !== uid) fail('not-found', 'no-request');
      const at = now();
      const sessions = [];
      for (const id of Object.keys(r.payload.instances)) sessions.push(await one(tx, ref.session(id)));
      const started = sessions.filter((s) => !s || ms(s.startsAt) <= at).length;
      if (!canMove(subTable, r.status, 'Cancelled', { actor: { facilitator: true }, event: 'cancel', instancesStarted: started })) fail('failed-precondition', started ? 'started' : 'not-open');
      const waiting = (await one(tx, ref.approval(APPROVAL.substitute, requestId)))?.state === 'Waiting';
      const cohort = await needCohort(tx, r.cohortId);
      const homeZone = await needHome(cohort);
      const group = await one(tx, ref.group(r.payload.groupId));
      const assigned = sessions.map((s) => ({ s, a: r.payload.instances[s.id]?.assignedUid })).filter(({ a }) => a && a !== r.payload.coUid);
      const subs = await membersOf(tx, r.cohortId, assigned.map((x) => x.a));
      const next = writeRequest(tx, requestId, r, { status: 'Cancelled' }, at);
      const mail = mailer(tx, cohort, at);
      for (const { s, a } of assigned) {
        tx.set(ref.session(s.id), { substituteUids: (s.substituteUids || []).filter((u) => u !== a), updatedAt: stamp(at) }, { merge: true });
        // L4: one short notice (R10): they no longer lead it
        const z = zoneOf(subs[a], homeZone);
        if (z) mail(TEMPLATES.subLost, `${requestId}_${s.id}`, next.version, a, z, { number: s.number, startAt: ms(s.startsAt), groupName: group?.name || '' }, ms(s.startsAt) - at < DAY);
      }
      if (waiting) closeApproval(tx, APPROVAL.substitute, requestId, 'Done', at, 'cancelled');
      event(tx, r.cohortId, 'sub.cancel', { uid, role: 'facilitator' }, `requests/${requestId}`, { status: r.status }, { status: 'Cancelled' });
      return { state: 'cancelled', cohortId: r.cohortId, groupId: r.payload.groupId, version: next.version, assigned: assigned.map(({ s, a }) => ({ sessionId: s.id, uid: a })) };
    });
    // L4: the substitute leaves the invite and the co-host role of each instance they took
    await effects(
      out.assigned.flatMap(({ sessionId, uid: a }) => [
        ['calendar', 'removeInstanceGuest', { key: jobKey(`${requestId}_${sessionId}`, 'subGuestOff', out.version), cohortId: out.cohortId, groupId: out.groupId, sessionId, uid: a }],
        ['calendar', 'removeCohost', { key: jobKey(`${requestId}_${sessionId}`, 'subCohostOff', out.version), cohortId: out.cohortId, groupId: out.groupId, sessionId, uid: a }],
      ]),
    );
    return { state: out.state };
  }

  // =====================================================================================================
  // Timers (T04 job runner)
  // =====================================================================================================

  async function onTimer(d = {}) {
    const { job, key, requestId } = d;
    if (typeof key !== 'string' || typeof requestId !== 'string') return { done: false, why: 'bad-job' };
    return db.runTransaction(async (tx) => {
      const r = await one(tx, ref.request(requestId));
      if (!r || !isCurrent(key, r.version)) return { done: false, why: 'stale' };
      const at = now();
      const cohort = await needCohort(tx, r.cohortId);
      if (job === JOBS.effective) {
        if (!canMove(TABLES[r.kind], r.status, 'Effective', { actor: SYSTEM, event: 'nextInstance' })) return { done: false, why: 'moved-on' };
        // M2: the swap itself (reads first)
        const swap = r.payload?.toGroupId && [KINDS.permanentSwitch, KINDS.trackChange].includes(r.kind);
        const member = swap ? await one(tx, ref.member(r.cohortId, r.requesterUid)) : null;
        const fromG = swap && r.payload.fromGroupId ? await one(tx, ref.group(r.payload.fromGroupId)) : null;
        const toG = swap ? await one(tx, ref.group(r.payload.toGroupId)) : null;
        writeRequest(tx, requestId, r, { status: 'Effective' }, at);
        if (swap && member && toG) {
          const uid = r.requesterUid;
          if (fromG) tx.set(ref.group(fromG.id), { memberUids: (fromG.memberUids || []).filter((u) => u !== uid), updatedAt: stamp(at) }, { merge: true });
          tx.set(ref.group(toG.id), { memberUids: uniq([...(toG.memberUids || []), uid]), incomingUids: (toG.incomingUids || []).filter((u) => u !== uid), updatedAt: stamp(at) }, { merge: true });
          const patch = { groupId: toG.id, groupJoinedAt: r.payload.mapping?.cutoverAt ?? stamp(at), switchPending: null, updatedAt: stamp(at) };
          if (r.kind === KINDS.trackChange || r.payload.trackChange) patch.trackId = toG.trackId;
          tx.set(ref.member(r.cohortId, uid), patch, { merge: true });
        }
        event(tx, r.cohortId, r.kind === KINDS.trackChange ? 'track.change' : 'switch.effective', SYSTEM, `requests/${requestId}`, { status: 'Approved' }, { status: 'Effective' });
        return { done: true, job };
      }
      if (job === JOBS.age) {
        if (r.status !== 'WaitingForTeam') return { done: false, why: 'moved-on' };
        const kind = APPROVAL[r.kind];
        const a = await one(tx, ref.approval(kind, requestId));
        if (a?.state === 'Waiting') tx.set(ref.approval(kind, requestId), { flagged: true, updatedAt: stamp(at) }, { merge: true });
        event(tx, r.cohortId, 'needsYou.age', SYSTEM, `requests/${requestId}`, null, { flagged: true });
        return { done: true, job };
      }
      if (job === JOBS.subFlag) {
        const inst = r.payload?.instances?.[d.sessionId];
        if (!inst || inst.status === 'Assigned' || !['Open', 'PartlyCovered'].includes(r.status)) return { done: false, why: 'covered' };
        if (modeOf(cohort, null, AUTO.subFlag) === 'off') return { done: false, why: 'off' };
        const c = { actor: SYSTEM, event: 'flagAt', now: at, flagAt: at, uncovered: 1 };
        if (!canMove(subTable, r.status, 'Flagged', c)) return { done: false, why: 'not-allowed' };
        const next = writeRequest(tx, requestId, r, { status: 'Flagged', payload: { ...r.payload, instances: { ...r.payload.instances, [d.sessionId]: { ...inst, status: 'Uncovered' } } } }, at);
        writeApproval(tx, { kind: APPROVAL.substitute, requestId, cohortId: r.cohortId, subject: { requestId, groupId: r.payload.groupId, sessionIds: [d.sessionId] }, payload: { why: 'noSubstitute', options: ['assign', 'move', 'merge'] }, powerNeeded: 'sessions', at, version: next.version });
        event(tx, r.cohortId, 'needsYou.add', SYSTEM, `requests/${requestId}`, { status: r.status }, { status: 'Flagged', sessionId: d.sessionId });
        return { done: true, job };
      }
      if (job === JOBS.subExpire) {
        const sessions = [];
        for (const id of Object.keys(r.payload?.instances || {})) sessions.push(await one(tx, ref.session(id)));
        const started = sessions.filter((s) => !s || ms(s.startsAt) <= at).length;
        if (!canMove(subTable, r.status, 'Expired', { actor: SYSTEM, event: 'allStarted', instancesStarted: started, instanceCount: sessions.length })) return { done: false, why: 'not-yet' };
        writeRequest(tx, requestId, r, { status: 'Expired' }, at);
        event(tx, r.cohortId, 'sub.expired', SYSTEM, `requests/${requestId}`, { status: r.status }, { status: 'Expired' });
        return { done: true, job };
      }
      return { done: false, why: 'bad-job' };
    });
  }

  // =====================================================================================================
  // What the pages show
  // =====================================================================================================

  const statusText = {
    Booked: 'Booked',
    Submitted: 'Sent',
    WaitingForTeam: 'The team will look at it',
    Approved: 'Approved',
    Effective: 'Done',
    Declined: 'Not this time',
    Withdrawn: 'Cancelled',
    Cancelled: 'Cancelled',
    Done: 'Done',
    Lapsed: 'That session did not happen',
    Open: 'Asking',
    PartlyCovered: 'Partly covered',
    Covered: 'Covered',
    Flagged: 'With the team',
    Expired: 'Ended',
  };
  const LIVE = ['Booked', 'Submitted', 'WaitingForTeam', 'Approved', 'Open', 'PartlyCovered', 'Flagged'];

  function requestCard(r, zone, groupNames) {
    const p = r.payload || {};
    let title = '';
    if (r.kind === KINDS.oneWeekSwitch) title = `Session ${p.sessionNumber} with ${groupNames[p.toGroupId] || 'another group'}`;
    else if (r.kind === KINDS.permanentSwitch) title = `Change to ${groupNames[p.toGroupId] || 'another group'} for good`;
    else if (r.kind === KINDS.trackChange) title = 'Change track';
    else if (r.kind === KINDS.nextCohort) title = 'Move to the next cohort';
    else if (r.kind === KINDS.move) title = `Move session ${p.number}`;
    else if (r.kind === KINDS.substitute) title = `Substitute for ${Object.values(p.instances || {}).map((i) => `session ${i.number}`).join(', ')}`;
    const at = r.kind === KINDS.oneWeekSwitch ? ms(p.hostStartAt) : r.kind === KINDS.move ? ms(p.toStartAt) : null;
    return {
      id: r.id,
      kind: r.kind,
      status: r.status,
      statusText: statusText[r.status] || r.status,
      title,
      when: Number.isFinite(at) ? formatDateTime(at, zone) : null,
      version: r.version,
      canCancel: r.kind === KINDS.oneWeekSwitch && r.status === 'Booked' && Number.isFinite(at) && at > now(),
      canWithdraw: [KINDS.permanentSwitch, KINDS.trackChange, KINDS.nextCohort].includes(r.kind) && OPEN_SWITCH.includes(r.status),
      canCancelSub: r.kind === KINDS.substitute && ['Open', 'PartlyCovered'].includes(r.status),
      live: LIVE.includes(r.status),
    };
  }

  // /account/requests for the signed in person: their place, the week hosts, the groups to switch to, other tracks
  // where allowed, the next cohort, their requests; for a facilitator: their groups' next sessions and substitute asks
  async function view({ uid, cohortId, number = null }) {
    return db.runTransaction(async (tx) => {
      const cohort = await needCohort(tx, cohortId);
      const homeZone = await needHome(cohort);
      const me = await one(tx, ref.member(cohortId, uid));
      if (!me || me.uid !== uid) return { state: 'none' };
      const zone = zoneOf(me, homeZone);
      const base = { zone, zoneAbbr: zoneAbbr(now(), zone), cohort: { id: cohortId, name: cohort.name ?? null } };
      const mine = await requestsBy(tx, cohortId, uid);
      if (me.role === 'facilitator') return { ...base, ...(await facilitatorView(tx, cohort, me, zone, mine)) };
      if (!CAN_VISIT.includes(me.status) || !me.groupId) return { ...base, state: 'notPlaced', status: me.status };
      const ctx = await readWeek(tx, cohortId, uid, { number });
      const names = Object.fromEntries(ctx.groups.map((g) => [g.id, g.name]));
      const track = (cohort.tracks || []).find((t) => t.id === me.trackId);
      const own = ctx.own;
      const targets = [];
      for (const g of ctx.groups) {
        if (g.id === me.groupId || !OPEN_GROUP.includes(g.status)) continue;
        const p = previewOf({ ...ctx, from: ctx.group, sessions: ctx.sessions }, g);
        if (p) targets.push({ ...p, cutoverAt: iso(p.cutoverAt), when: p.firstSession });
      }
      const tracks = (cohort.tracks || []).filter((t) => t.id !== me.trackId && t.active !== false && trackAllows(cohort, me.trackId, t.id)).map((t) => ({ id: t.id, name: t.name }));
      // groups of the tracks that take changes, with the same preview (always the team's decision)
      const trackTargets = [];
      for (const t of tracks) {
        const theirs = (await trackGroups(tx, cohortId, t.id)).filter((g) => OPEN_GROUP.includes(g.status));
        const more = await sessionsOf(tx, cohortId, theirs.map((g) => g.id));
        for (const g of theirs) {
          const p = previewOf({ ...ctx, from: ctx.group, sessions: [...ctx.sessions, ...more] }, g);
          if (p) trackTargets.push({ ...p, cutoverAt: iso(p.cutoverAt), when: p.firstSession, trackName: t.name });
        }
      }
      return {
        ...base,
        state: 'participant',
        track: track ? { id: track.id, name: track.name } : { id: me.trackId, name: null },
        group: ctx.group ? { id: ctx.group.id, name: ctx.group.name } : null,
        next: own ? { sessionId: own.id, number: own.number, when: when(ms(own.startsAt), zone, groupZoneOf(ctx.group, zone)), weekday: formatDateTime(ms(own.startsAt), zone).split(' ')[0], started: ms(own.startsAt) <= ctx.at } : null,
        week: { off: modeOf(cohort, me.trackId, AUTO.week) === 'off', booked: ctx.booked, credit: ctx.credit, hosts: hostsFor(ctx) },
        targets,
        tracks,
        trackTargets,
        nextCohort: { possible: CAN_ASK.includes(me.status), named: !!cohort.nextCohortId },
        requests: mine.map((r) => requestCard(r, zone, names)).sort((a, b) => Number(b.live) - Number(a.live)),
      };
    });
  }

  async function facilitatorView(tx, cohort, me, zone, mine) {
    const groups = await many(tx, col('groups').where('cohortId', '==', cohort.id).where('facilitatorUids', 'array-contains', me.uid));
    const sessions = await sessionsOf(tx, cohort.id, groups.map((g) => g.id));
    const at = now();
    const asked = (await many(tx, col('requests').where('cohortId', '==', cohort.id).where('kind', '==', KINDS.substitute))).filter(
      (r) => ['Open', 'PartlyCovered', 'Flagged'].includes(r.status) && (r.payload?.coUid === me.uid ? r.payload.stage === 'askCo' : Object.values(r.payload?.instances || {}).some((i) => i.status !== 'Assigned' && ((i.asked || []).includes(me.uid) || i.teamPick === me.uid))),
    );
    const names = Object.fromEntries(groups.map((g) => [g.id, g.name]));
    return {
      state: 'facilitator',
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        sessions: upcomingOf(sessions, g.id, at).map((s) => ({ sessionId: s.id, number: s.number, version: s.version, when: when(ms(s.startsAt), zone, groupZoneOf(g, zone)) })),
      })),
      asks: asked.map((r) => ({
        requestId: r.id,
        co: r.payload.coUid === me.uid && r.payload.stage === 'askCo',
        groupId: r.payload.groupId,
        sessions: Object.entries(r.payload.instances)
          .filter(([, i]) => i.status !== 'Assigned')
          .map(([sid, i]) => ({ sessionId: sid, number: i.number, when: formatDateTime(ms(i.startsAt), zone) })),
      })),
      requests: mine.map((r) => requestCard(r, zone, names)).sort((a, b) => Number(b.live) - Number(a.live)),
    };
  }

  // G-S1 alone: the preview the person sees before confirming a switch
  async function preview({ uid, cohortId, toGroupId }) {
    return db.runTransaction(async (tx) => {
      const ctx = await readSwitch(tx, cohortId, uid, toGroupId);
      checkTarget(ctx, { sameTrack: ctx.to?.trackId === ctx.member.trackId });
      const p = previewOf(ctx, ctx.to);
      if (!p) fail('failed-precondition', 'no-sessions-left');
      return { ...p, cutoverAt: iso(p.cutoverAt), trackChange: ctx.to.trackId !== ctx.member.trackId };
    });
  }

  // ----- callable bodies (index.js: onCall(..., (req) => rq.callables.x(req)); map RequestError to HttpsError) -----
  const signedIn = (req) => {
    const a = req?.auth;
    if (!a?.uid) fail('unauthenticated', 'sign-in');
    if (a.token?.email_verified !== true) fail('permission-denied', 'verify-email');
    return a;
  };
  const idArg = (v, what) => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(v)) fail('invalid-argument', what);
    return v;
  };
  const d = (req) => req?.data || {};
  const callables = {
    requestsView: async (req) => view({ uid: signedIn(req).uid, cohortId: idArg(d(req).cohortId, 'no-cohort'), number: Number.isInteger(d(req).number) ? d(req).number : null }),
    switchPreview: async (req) => preview({ uid: signedIn(req).uid, cohortId: idArg(d(req).cohortId, 'no-cohort'), toGroupId: idArg(d(req).toGroupId, 'no-group') }),
    bookWeekSwitch: async (req) => bookWeek({ uid: signedIn(req).uid, cohortId: idArg(d(req).cohortId, 'no-cohort'), hostSessionId: idArg(d(req).hostSessionId, 'no-host') }),
    cancelWeekSwitch: async (req) => cancelWeek({ uid: signedIn(req).uid, requestId: idArg(d(req).requestId, 'no-request') }),
    askGroupSwitch: async (req) => askSwitch({ uid: signedIn(req).uid, cohortId: idArg(d(req).cohortId, 'no-cohort'), toGroupId: idArg(d(req).toGroupId, 'no-group'), reason: d(req).reason, previewShown: d(req).previewShown === true }),
    askTrackChange: async (req) => askSwitch({ uid: signedIn(req).uid, cohortId: idArg(d(req).cohortId, 'no-cohort'), toGroupId: idArg(d(req).toGroupId, 'no-group'), reason: d(req).reason, previewShown: d(req).previewShown === true, trackChange: true }),
    askNextCohort: async (req) => askNextCohort({ uid: signedIn(req).uid, cohortId: idArg(d(req).cohortId, 'no-cohort'), reason: d(req).reason }),
    withdrawRequest: async (req) => withdraw({ uid: signedIn(req).uid, requestId: idArg(d(req).requestId, 'no-request') }),
    decideRequest: async (req) =>
      decide({ auth: signedIn(req), requestId: idArg(d(req).requestId, 'no-request'), decision: d(req).decision, version: d(req).version, groupId: d(req).groupId ?? null, overCapacity: d(req).overCapacity === true, toCohortId: d(req).toCohortId ?? null, overrideReason: d(req).overrideReason ?? null, note: d(req).note ?? null }),
    acceptRollover: async (req) => acceptRollover({ auth: signedIn(req), requestId: idArg(d(req).requestId, 'no-request'), version: d(req).version }),
    moveOptions: async (req) => moveOptions({ auth: signedIn(req), sessionId: idArg(d(req).sessionId, 'no-session'), date: d(req).date ?? null }),
    newSessionDate: async (req) => newSessionDate({ auth: signedIn(req), sessionId: idArg(d(req).sessionId, 'no-session'), startAt: d(req).startAt }),
    moveSession: async (req) => moveSession({ auth: signedIn(req), sessionId: idArg(d(req).sessionId, 'no-session'), startAt: d(req).startAt, version: d(req).version, confirmNotFree: d(req).confirmNotFree === true, reason: d(req).reason ?? null }),
    askSubstitute: async (req) => askSubstitute({ auth: signedIn(req), sessionIds: d(req).sessionIds, reason: d(req).reason ?? null }),
    substituteCoAnswer: async (req) => coAnswer({ uid: signedIn(req).uid, requestId: idArg(d(req).requestId, 'no-request'), yes: d(req).yes === true }),
    acceptSubstitute: async (req) => acceptSubstitute({ uid: signedIn(req).uid, requestId: idArg(d(req).requestId, 'no-request'), sessionId: idArg(d(req).sessionId, 'no-session') }),
    assignSubstitute: async (req) => assignSubstitute({ auth: signedIn(req), requestId: idArg(d(req).requestId, 'no-request'), sessionId: idArg(d(req).sessionId, 'no-session'), facilitatorUid: idArg(d(req).facilitatorUid, 'no-facilitator') }),
    cancelSubstitute: async (req) => cancelSubstitute({ uid: signedIn(req).uid, requestId: idArg(d(req).requestId, 'no-request') }),
  };

  const executors = {
    [UNDO_KINDS.cancelWeek]: (job) => runCancelWeek({ payload: job.payload, actor: job.actor }),
    [UNDO_KINDS.move]: (job) => runMove({ payload: job.payload, actor: job.actor }),
  };

  // The timers in the T04 shape (runner.register(job, { run(ctx) })): ctx.data is what arm() queued
  const jobSpecs = Object.freeze(Object.fromEntries(Object.values(JOBS).map((job) => [job, { run: (ctx) => onTimer({ ...(ctx.data || {}), job }) }])));

  return {
    jobSpecs,
    view,
    preview,
    bookWeek,
    cancelWeek,
    runCancelWeek,
    onHostFinal: ({ hostSessionId }) => hostOutcome(hostSessionId, 'Done'),
    onHostGone: ({ hostSessionId }) => hostOutcome(hostSessionId, 'Lapsed'),
    askSwitch,
    askNextCohort,
    acceptRollover,
    offerNextCohort,
    withdraw,
    decide,
    moveOptions,
    moveSession,
    newSessionDate,
    runMove,
    onSessionMoved,
    askSubstitute,
    coAnswer,
    acceptSubstitute,
    assignSubstitute,
    cancelSubstitute,
    onTimer,
    callables,
    executors,
  };
}
