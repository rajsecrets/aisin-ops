// Onboarding for the cohort system (task T14; LOGIC.md 2.2, 2.4, 3.1 automations 7, 8, 12 and events E11, E12,
// E12a, E22; 4.3 "Confirm a place", "Decline my place; Leave the course"; 5.1 deadlines; section 6 case 4).
//
//   confirmView      what /account/confirm shows: the offer, the deadline in the person's zone, or why it can not act
//   confirmPlace     Sent to Confirmed: the person, signed in as the offer's person, sends their free hours (E12)
//   saveFreeHours    a confirmed person changes their hours later (LOGIC 4.3 "Edit own free hours")
//   declinePlace     Decline my place, after the second screen: held for undo.seconds, then Sent to Declined
//   leaveCourse      Leave the course, after the second screen: held for undo.seconds, then the record goes to Withdrew
//   undoOnboarding   cancels a held decline or leave inside its window
//   scheduleNudges   E11: the nudge and the last call for a decision offer, one job each, at 09:00 their zone
//   jobs.*           the job handlers the runner calls: nudge, welcome (E12a), declineCommit, leaveCommit
//
// Everything outside this file is reached through `deps`, so nothing here talks to Google, Slack, email or Firebase
// on its own (BUILD-BRIEF): the coordinator passes the real Firestore and the T02, T04, T16 helpers, the tests pass
// fakes. The shape of deps:
//
//   db           Firestore-like: db.doc(path) -> ref; db.runTransaction(async (tx) => ...); tx.get(ref) ->
//                { exists, data() }; tx.set(ref, data); tx.update(ref, patch). The Admin SDK fits as it is.
//   now()        server time in ms (UTC). The browser clock is never trusted (LOGIC 0.1 "Now").
//   writeEvent(tx, { cohortId, type, actor, object, before, after, reason }, { db })   T02 events.js (the raw
//                writeEvent or writeEventWith(db)); one audit entry in the same transaction
//   jobs         T04: enqueue({ key, name, runAt, payload }) (idempotent by key), cancel(key). Names are runner job
//                names (no dots): JOB below
//   undo         T16 undo.js service: hold({ cohort, trackId, actor, kind, objectRef, payload, jobKey }) -> { holdId,
//                runAt, seconds }; cancel({ holdId, caller }) -> { ok }. Its executors are undoExecutors(deps) below.
//   queueMail    optional (tx, row): the outbox row, created once per dedupeKey (default: outbox/{dedupeKey}); the
//                row carries facts (instants, zones, paths), T22 writes them in the person's zone
//   approvals    add(tx, { kind, cohortId, subject, payload, powerNeeded }) for Ask me first
//   org          { homeZone } read from the org record (never written in code, R8)
//   anchor(cohort, key)          optional: the resolved instant of an anchor setting (defaults below)
//   groupsPublished(cohortId, trackId)   optional: true when the track's groups are published (defaults to a query)
//   hooks        optional: onConfirmed(tx, offer) for the waitlist entry (T15 waitlist.prepareJoined): called after our
//                reads and before our writes; when it returns a function, that runs after our writes
//
// Stored shapes this file reads and writes:
//   offers/{offerId}   { cohortId, personId, trackId, kind (decision, waitlist, rollover), state (LOGIC 2.2), sentAt,
//                       expiresAt, version, zone? } made by T12 (decision kind) and T15 (waitlist kind)
//   members/{cohortId}_{uid}   shared/schemas/cohort.js memberDoc; created here on confirm
//   groups/{groupId}           memberUids lose the person on Leave the course
//   cohorts/{cohortId}         name, tracks, settings, the anchors (confirmDeadlineAt, publishAt, ...), testMode,
//                               slackJoinUrl

import { canMove, check, offer as offerTable, participant as participantTable } from '../../shared/logic/index.js';
import { getSetting } from '../../shared/settings.js';
import {
  addDaysToDate,
  durationWords,
  formatDateTime,
  formatTime,
  freeBlocks,
  isZone,
  localDate,
  nudgeAt,
  parseSlotId,
  splitBlocks,
  zoneAbbr,
  zonedParts,
  WEEKDAYS,
} from '../../shared/time.js';
import { testModeOn } from './jobs.js';

// ---------- errors ----------

export class OnboardingError extends Error {
  constructor(code, message = code, details) {
    super(message);
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

// The HttpsError code each of ours becomes, for the coordinator's onCall wrapper (toHttpsError below)
const HTTPS = {
  unauthenticated: 'unauthenticated',
  'not-found': 'not-found',
  'wrong-person': 'permission-denied',
  'not-allowed': 'failed-precondition',
  ended: 'failed-precondition',
  facilitator: 'failed-precondition',
  'second-screen': 'failed-precondition',
  'invalid-hours': 'invalid-argument',
  'invalid-zone': 'invalid-argument',
  'no-usable-block': 'invalid-argument',
  'undo-ended': 'failed-precondition',
};

// Owner answer 2: the rule is one unbroken block as long as the cohort's session length (its setting, never a number
// here), and the refusal says so in plain words with that length.
export const noBlockText = (sessionMinutes) => `Mark at least ${durationWords(sessionMinutes)} in one go on one day to continue.`;

export function toHttpsError(e, HttpsError) {
  if (e instanceof OnboardingError) return new HttpsError(HTTPS[e.code] || 'failed-precondition', e.code === 'no-usable-block' ? e.message : e.code, { code: e.code, ...(e.details || {}) });
  return e;
}

// ---------- small helpers ----------

// An instant from what Firestore or a test hands back: ms, Date, Timestamp (toMillis) or an ISO string with a zone
export function ms(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(v)) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

// A job key: {objectId}:{job}:{version} (LOGIC 0.2 rule 5; the same format as T02 keys.js)
export const jobKey = (objectId, job, version = 1) => `${objectId}:${job}:${version}`;

// The automation mode, whichever spelling shared/settings.js hands back (automatic | ask | off before T03,
// Automatic | AskFirst | Off after it)
const MODES = { automatic: 'Automatic', Automatic: 'Automatic', ask: 'AskFirst', AskFirst: 'AskFirst', off: 'Off', Off: 'Off' };
export const modeOf = (cohort, trackId, key) => MODES[getSetting(cohort, trackId, key)] || 'Off';

const memberPath = (cohortId, uid) => `members/${cohortId}_${uid}`;

// The job names the runner routes (T04 job names: no dots). Handled here: nudge, welcome; the decline and leave
// commits run as T16 undo executors (UNDO_KIND). The rest are handled by T15, T19, T20, T21.
export const JOB = Object.freeze({
  nudge: 'onboardingNudge',
  welcome: 'onboardingWelcome',
  slackJoin: 'slackJoin',
  slackLeave: 'slackLeave',
  lateJoiner: 'notPlacedLateJoiner',
  seatFreed: 'waitlistSeatFreed',
  removeGuest: 'calendarRemoveGuest',
});
export const UNDO_KIND = Object.freeze({ decline: 'onboarding.declineCommit', leave: 'onboarding.leaveCommit' });

// T12 and T15 write the offer's person as personId (I34: only that person may act on it); an offer written before the
// field was settled (uid) still reads (INTEGRATION-ALL C15)
export const offerPerson = (offer) => offer?.personId ?? offer?.uid ?? null;

// Every event names its cohort (events.js eventDoc); the db goes along for events.js (G19, H7)
const logEvent = (deps, tx, cohortId, input) => deps.writeEvent(tx, { cohortId, ...input }, { db: deps.db });

// The outbox row of LOGIC 1.1 object 36. A Firestore id may not hold '/', so the template's slash becomes '-'.
export const outboxKey = (template, objectId, part, version) => [String(template).replace(/[^A-Za-z0-9_-]/g, '-'), objectId, part, version].join(':');
function defaultQueueMail(deps, tx, row) {
  tx.create(deps.db.doc(`outbox/${row.dedupeKey}`), row);
}
// reads first (a transaction reads before it writes): true when this email was already queued
async function mailQueued(deps, tx, key) {
  const snap = await tx.get(deps.db.doc(`outbox/${key}`));
  return snap.exists;
}
function queueMail(deps, tx, { dedupeKey, template, cohortId, toUid, zone, testMode, at, data }) {
  const row = { templateKey: template, cohortId, toPersonId: toUid, zoneUsed: zone, dedupeKey, scheduledAt: at, status: 'Queued', testMode: testMode !== false, data };
  return (deps.queueMail || ((t, r) => defaultQueueMail(deps, t, r)))(tx, row);
}
const isoOf = (t) => (t == null ? null : new Date(t).toISOString());
const trackOf = (cohort, trackId) => (Array.isArray(cohort?.tracks) ? cohort.tracks.find((t) => t?.id === trackId) : cohort?.tracks?.[trackId]) || null;

// The resolved instant of an anchor setting: deps.anchor first, then cohort.anchors[key], then the cohort field named
// after the key's last part (cohort.confirmDeadlineAt, cohort.publishAt, LOGIC 1.1 object 6)
function anchorAt(deps, cohort, key) {
  if (typeof deps.anchor === 'function') return ms(deps.anchor(cohort, key));
  return ms(cohort?.anchors?.[key]) ?? ms(cohort?.[key.split('.').pop()]);
}

function homeZone(deps, cohort) {
  const z = cohort?.homeZone || deps.org?.homeZone;
  if (!isZone(z)) throw new Error('onboarding: the org home zone is not set (org.homeZone)');
  return z;
}

// The person's zone in order (LOGIC 5.1): their saved one, the one the page sends (browser), the offer's, home
function personZone(deps, cohort, ...candidates) {
  for (const z of candidates) if (isZone(z)) return z;
  return homeZone(deps, cohort);
}

// "Tue 10 Nov" in a zone, through shared/time.js
const dateText = (at, zone) => formatDateTime(at, zone).split(', ')[0];

async function read(tx, deps, path) {
  const snap = await tx.get(deps.db.doc(path));
  return snap.exists ? snap.data() : null;
}

function needUid(caller) {
  const uid = caller?.uid;
  if (typeof uid !== 'string' || !uid) throw new OnboardingError('unauthenticated');
  return uid;
}

const actorSelf = (uid) => ({ uid, role: 'participant' });
const SYSTEM = { uid: 'system', role: 'system' };

// ---------- free hours ----------

// The Monday ("YYYY-MM-DD") of the week an instant falls in, in a zone
function mondayOf(instant, zone) {
  const back = WEEKDAYS.indexOf(zonedParts(instant, zone).weekday);
  return addDaysToDate(localDate(instant, zone), -back);
}

// Checks the slots and the zone the person marked them in; returns the blocks of one typical week (5.4 rule 1)
export function checkHours({ slots, zone, sessionMinutes, now }) {
  if (!isZone(zone)) throw new OnboardingError('invalid-zone');
  if (!Array.isArray(slots) || slots.length > 336 || new Set(slots).size !== slots.length) throw new OnboardingError('invalid-hours');
  for (const s of slots) {
    try {
      if (typeof s !== 'string') throw new Error('type');
      parseSlotId(s);
    } catch {
      throw new OnboardingError('invalid-hours');
    }
  }
  const blocks = freeBlocks(slots, zone, mondayOf(now, zone));
  const { usable, tooShort } = splitBlocks(blocks, sessionMinutes);
  return { blocks, usable, tooShort };
}

// One block as the page lists it: "Tue 19:00 to 22:00 IST", with its length in minutes
export function blockText({ start, end }, zone) {
  const a = zonedParts(start, zone);
  const b = zonedParts(end, zone);
  const hm = (p) => `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  const day = formatDateTime(start, zone).split(' ')[0];
  return { text: `${day} ${hm(a)} to ${hm(b)} ${zoneAbbr(start, zone)}`, minutes: Math.round((end - start) / 60000) };
}

// ---------- automations ----------

// Runs one side effect the way its automation mode says: Automatic enqueues the job, Ask me first makes an Approval
// (the job runs when the team taps), Off does nothing. Returns what happened.
async function byMode(deps, tx, { mode, job, approval }) {
  if (mode === 'Off') return 'off';
  if (mode === 'AskFirst') {
    await deps.approvals.add(tx, approval);
    return 'asked';
  }
  await deps.jobs.enqueue(job);
  return 'queued';
}

// ---------- the view ----------

// What /account/confirm shows. data: { offerId } for an offer, or { cohortId } for a confirmed person (change hours,
// Leave the course). zone: the browser's zone, used when no zone is saved. Nothing about an offer is shown to anyone
// but its person (I34).
export async function confirmView(deps, caller, data = {}) {
  const uid = needUid(caller);
  const now = deps.now();
  return deps.db.runTransaction(async (tx) => {
    let offer = null;
    let cohortId = data.cohortId;
    if (data.offerId) {
      offer = await read(tx, deps, `offers/${data.offerId}`);
      if (!offer) throw new OnboardingError('not-found');
      if (offerPerson(offer) !== uid) return { state: 'wrongPerson' };
      cohortId = offer.cohortId;
    }
    if (typeof cohortId !== 'string' || !cohortId) throw new OnboardingError('not-found');
    const cohort = await read(tx, deps, `cohorts/${cohortId}`);
    if (!cohort) throw new OnboardingError('not-found');
    const member = await read(tx, deps, memberPath(cohortId, uid));
    const trackId = member?.trackId || offer?.trackId;
    const track = trackOf(cohort, trackId);
    const home = homeZone(deps, cohort);
    // zoneChoice: the person picked a zone in the page's menu; zone: the browser's own, used when none is saved
    const zone = personZone(deps, cohort, data.zoneChoice, member?.tz, data.zone, offer?.zone);
    const sessionMinutes = getSetting(cohort, trackId, 'sessionLengthMin');
    const base = {
      cohort: { id: cohortId, name: cohort.name || '' },
      track: track ? { id: track.id ?? trackId, name: track.name || '' } : null,
      sessionMinutes,
      zone,
      zoneAbbr: zoneAbbr(now, zone),
      buttonLabel: `Confirm, times in ${zoneAbbr(now, zone)}`,
      undoSeconds: getSetting(cohort, trackId, 'undo.seconds'),
    };

    if (member) {
      if (member.role === 'facilitator') return { ...base, state: 'facilitator' };
      const publishAt = anchorAt(deps, cohort, 'cohort.publishAt');
      const state = member.status === 'Withdrew' ? 'left' : 'confirmed';
      return {
        ...base,
        state,
        status: member.status,
        slots: Array.isArray(member.availability) ? member.availability : [],
        canLeave: canMove(participantTable, member.status, 'Withdrew', { actor: { self: true }, confirmedTwice: true }),
        canEdit: !['Removed', 'Withdrew', 'MovedToNext'].includes(member.status),
        publishText: publishAt ? dateText(publishAt, zone) : null,
        slackUrl: typeof cohort.slackJoinUrl === 'string' ? cohort.slackJoinUrl : null,
      };
    }

    if (!offer) throw new OnboardingError('not-found');
    const expiresAt = ms(offer.expiresAt);
    const deadline = expiresAt == null ? null : { iso: new Date(expiresAt).toISOString(), text: formatDateTime(expiresAt, zone), home: formatDateTime(expiresAt, home) };
    if (offer.state === 'Declined') return { ...base, state: 'declined', deadline };
    if (offer.state !== 'Sent' || expiresAt == null || now >= expiresAt) {
      // section 6 case 4: "This offer ended at 11:59 pm IST (6:29 pm GMT)" and a write-to-us link
      const theirs = expiresAt == null ? '' : formatTime(expiresAt, zone);
      const ours = expiresAt == null ? '' : formatDateTime(expiresAt, home);
      const endedText = expiresAt == null ? '' : theirs === formatTime(expiresAt, home) ? ours : `${ours} (${theirs})`;
      return { ...base, state: 'ended', offerState: offer.state, endedText };
    }
    return { ...base, state: 'confirm', kind: offer.kind, deadline, slots: [] };
  });
}

// ---------- confirm (E12) ----------

export async function confirmPlace(deps, caller, data = {}) {
  const uid = needUid(caller);
  const now = deps.now();
  const { offerId, slots, zone } = data;
  if (typeof offerId !== 'string' || !offerId) throw new OnboardingError('not-found');

  const out = await deps.db.runTransaction(async (tx) => {
    const offerRef = deps.db.doc(`offers/${offerId}`);
    const snap = await tx.get(offerRef);
    if (!snap.exists) throw new OnboardingError('not-found');
    const offer = snap.data();
    if (offerPerson(offer) !== uid) throw new OnboardingError('wrong-person');
    const cohort = await read(tx, deps, `cohorts/${offer.cohortId}`);
    if (!cohort) throw new OnboardingError('not-found');
    const mRef = deps.db.doc(memberPath(offer.cohortId, uid));
    const mSnap = await tx.get(mRef);
    const existing = mSnap.exists ? mSnap.data() : null;

    // a second tap, or a retry after a lost answer: the same result, nothing written twice
    if (offer.state === 'Confirmed' && existing?.role === 'participant') return { already: true, offer, cohort, member: existing };

    const ctx = {
      actor: { self: true },
      event: 'confirm',
      now,
      expiresAt: ms(offer.expiresAt),
      isFacilitatorInCohort: existing?.role === 'facilitator',
    };
    const verdict = check(offerTable, offer.state, 'Confirmed', ctx);
    if (!verdict.ok) {
      if (ctx.isFacilitatorInCohort) throw new OnboardingError('facilitator');
      if (offer.state !== 'Sent' || verdict.reason === 'guard:canConfirm') throw new OnboardingError('ended');
      throw new OnboardingError('not-allowed', verdict.reason);
    }
    if (existing) throw new OnboardingError('not-allowed', 'member-exists');

    const sessionMinutes = getSetting(cohort, offer.trackId, 'sessionLengthMin');
    const hours = checkHours({ slots, zone, sessionMinutes, now });
    // (proposed) at least one block must fit one session, or no group can ever be found for the person
    if (!hours.usable.length) throw new OnboardingError('no-usable-block', noBlockText(sessionMinutes), { sessionMinutes });

    // T15's hook reads first (a transaction reads before it writes): prepareJoined(tx, offer) returns the write to
    // run after ours (the waitlist entry Offered to Joined)
    const joined = deps.hooks?.onConfirmed ? await deps.hooks.onConfirmed(tx, { id: offerId, ...offer }) : null;
    const stamp = deps.stamp ? deps.stamp(now) : new Date(now);
    const member = {
      cohortId: offer.cohortId,
      uid,
      role: 'participant',
      trackId: offer.trackId,
      status: 'Confirmed',
      groupId: null,
      onboarding: { freeHours: stamp },
      tz: zone,
      availability: [...slots],
      createdAt: stamp,
      updatedAt: stamp,
    };
    tx.update(offerRef, { state: 'Confirmed', confirmedAt: stamp, updatedAt: stamp });
    tx.set(mRef, member);
    const object = `offers/${offerId}`;
    await logEvent(deps, tx, offer.cohortId, { type: 'offer.confirm', actor: actorSelf(uid), object, before: { state: offer.state }, after: { state: 'Confirmed' } });
    await logEvent(deps, tx, offer.cohortId, { type: 'member.create', actor: actorSelf(uid), object: memberPath(offer.cohortId, uid), before: null, after: { status: 'Confirmed', trackId: offer.trackId, slots: slots.length, tz: zone } });
    if (typeof joined === 'function') await joined();

    // the side effects, each by its automation mode; the jobs run after the commit (T04 enqueues transactionally or
    // after it; the key keeps a retried transaction from sending twice)
    const trackId = offer.trackId;
    const effects = {};
    effects.welcome = await byMode(deps, tx, {
      mode: modeOf(cohort, trackId, 'auto.welcome'),
      job: { key: jobKey(offerId, JOB.welcome, offer.version ?? 1), name: JOB.welcome, runAt: now, payload: { offerId, cohortId: offer.cohortId, uid } },
      approval: { kind: 'welcome', cohortId: offer.cohortId, subject: object, payload: { offerId, uid }, powerNeeded: 'people' },
    });
    effects.slack = await byMode(deps, tx, {
      mode: modeOf(cohort, trackId, 'auto.slack'),
      job: { key: jobKey(memberId(offer.cohortId, uid), JOB.slackJoin, 1), name: JOB.slackJoin, runAt: now, payload: { cohortId: offer.cohortId, uid, trackId } },
      approval: { kind: 'slackInvite', cohortId: offer.cohortId, subject: memberPath(offer.cohortId, uid), payload: { uid }, powerNeeded: 'people' },
    });
    return { offer, cohort, member, effects };
  });

  // E22: confirmed after the track's groups were published: the Not placed flow (T19 runs it by its own mode)
  const { offer, cohort } = out;
  if (!out.already && (await published(deps, offer.cohortId, offer.trackId))) {
    await deps.jobs.enqueue({ key: jobKey(memberId(offer.cohortId, uid), JOB.lateJoiner, 1), name: JOB.lateJoiner, runAt: now, payload: { cohortId: offer.cohortId, uid, trackId: offer.trackId } });
    out.lateJoiner = true;
  }
  const z = out.member.tz;
  const publishAt = anchorAt(deps, cohort, 'cohort.publishAt');
  return {
    ok: true,
    already: out.already === true,
    state: 'confirmed',
    effects: out.effects || {},
    lateJoiner: out.lateJoiner === true,
    publishText: publishAt ? dateText(publishAt, z) : null,
    slackUrl: typeof cohort.slackJoinUrl === 'string' ? cohort.slackJoinUrl : null,
  };
}

const memberId = (cohortId, uid) => `${cohortId}_${uid}`;

async function published(deps, cohortId, trackId) {
  if (typeof deps.groupsPublished === 'function') return (await deps.groupsPublished(cohortId, trackId)) === true;
  const q = await deps.db.collection('groups').where('cohortId', '==', cohortId).where('trackId', '==', trackId).where('status', 'in', ['Published', 'Running']).limit(1).get();
  return !q.empty;
}

// ---------- change hours later ----------

export async function saveFreeHours(deps, caller, data = {}) {
  const uid = needUid(caller);
  const now = deps.now();
  const { cohortId, slots, zone } = data;
  if (typeof cohortId !== 'string' || !cohortId) throw new OnboardingError('not-found');
  return deps.db.runTransaction(async (tx) => {
    const ref = deps.db.doc(memberPath(cohortId, uid));
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OnboardingError('not-found');
    const m = snap.data();
    if (['Removed', 'Withdrew', 'MovedToNext', 'Ended', 'Past'].includes(m.status)) throw new OnboardingError('not-allowed', 'closed');
    const cohort = await read(tx, deps, `cohorts/${cohortId}`);
    const sessionMinutes = getSetting(cohort, m.trackId, 'sessionLengthMin');
    const hours = checkHours({ slots, zone, sessionMinutes, now });
    if (!hours.usable.length) throw new OnboardingError('no-usable-block', noBlockText(sessionMinutes), { sessionMinutes });
    const stamp = deps.stamp ? deps.stamp(now) : new Date(now);
    tx.update(ref, { availability: [...slots], tz: zone, updatedAt: stamp });
    await logEvent(deps, tx, cohortId, {
      type: 'member.freeHours',
      actor: actorSelf(uid),
      object: memberPath(cohortId, uid),
      before: { slots: (m.availability || []).length, tz: m.tz ?? null },
      after: { slots: slots.length, tz: zone },
    });
    return { ok: true };
  });
}

// ---------- Decline my place (2.2 Sent to Declined) ----------

// The person tapped Decline my place and then confirmed on the second screen (data.secondScreen === true). The decline
// is held for undo.seconds by T16's undo service (its own transaction, its own 'undo.hold' event); the executor
// UNDO_KIND.decline (undoExecutors below) makes it real when the hold ends.
export async function declinePlace(deps, caller, data = {}) {
  const uid = needUid(caller);
  const now = deps.now();
  if (data.secondScreen !== true) throw new OnboardingError('second-screen');
  const { offerId } = data;
  if (typeof offerId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(offerId)) throw new OnboardingError('not-found');
  const { offer, cohort } = await deps.db.runTransaction(async (tx) => {
    const o = await read(tx, deps, `offers/${offerId}`);
    if (!o) throw new OnboardingError('not-found');
    if (offerPerson(o) !== uid) throw new OnboardingError('wrong-person');
    const ctx = { actor: { self: true }, event: 'decline', now, expiresAt: ms(o.expiresAt) };
    if (!canMove(offerTable, o.state, 'Declined', ctx)) throw new OnboardingError('ended');
    return { offer: o, cohort: await read(tx, deps, `cohorts/${o.cohortId}`) };
  });
  const hold = await deps.undo.hold({
    cohort: { ...(cohort || {}), id: offer.cohortId },
    trackId: offer.trackId ?? null,
    actor: actorSelf(uid),
    kind: UNDO_KIND.decline,
    objectRef: `offers/${offerId}`,
    payload: { offerId, uid, requestedAt: now },
    jobKey: jobKey(offerId, 'decline', offer.version ?? 1),
  });
  return { ok: true, undoId: hold.holdId, until: ms(hold.runAt) ?? null, seconds: hold.seconds };
}

// ---------- Leave the course (2.4 to Withdrew) ----------

export async function leaveCourse(deps, caller, data = {}) {
  const uid = needUid(caller);
  const now = deps.now();
  if (data.secondScreen !== true) throw new OnboardingError('second-screen');
  const { cohortId } = data;
  if (typeof cohortId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(cohortId)) throw new OnboardingError('not-found');
  const { m, cohort } = await deps.db.runTransaction(async (tx) => {
    const rec = await read(tx, deps, memberPath(cohortId, uid));
    if (!rec || rec.role !== 'participant') throw new OnboardingError('not-found');
    if (!canMove(participantTable, rec.status, 'Withdrew', { actor: { self: true }, event: 'leave', confirmedTwice: true })) throw new OnboardingError('not-allowed', rec.status);
    return { m: rec, cohort: await read(tx, deps, `cohorts/${cohortId}`) };
  });
  // a leave that was undone and asked again gets a new hold (T16 makes a fresh one when the last is final)
  const hold = await deps.undo.hold({
    cohort: { ...(cohort || {}), id: cohortId },
    trackId: m.trackId ?? null,
    actor: actorSelf(uid),
    kind: UNDO_KIND.leave,
    objectRef: memberPath(cohortId, uid),
    payload: { cohortId, uid, requestedAt: now },
    jobKey: jobKey(memberId(cohortId, uid), 'leave', 1),
  });
  return { ok: true, undoId: hold.holdId, until: ms(hold.runAt) ?? null, seconds: hold.seconds };
}

// ---------- Undo ----------

// T16 checks the hold is the caller's and still held, and logs 'undo.cancel'; nothing else to write here
export async function undoOnboarding(deps, caller, data = {}) {
  const uid = needUid(caller);
  const { undoId } = data;
  if (typeof undoId !== 'string' || !undoId) throw new OnboardingError('undo-ended');
  let out;
  try {
    out = await deps.undo.cancel({ holdId: undoId, caller: { uid } });
  } catch (e) {
    if (e && (e.code === 'invalid-argument' || e.code === 'not-found')) throw new OnboardingError('undo-ended');
    if (e && e.code === 'permission-denied') throw new OnboardingError('wrong-person');
    throw e;
  }
  if (out?.ok !== true) throw new OnboardingError('undo-ended');
  return { ok: true };
}

// The T16 executors for the two holds: createUndoService({ executors: { ...undoExecutors(deps) } })
export function undoExecutors(deps) {
  return {
    [UNDO_KIND.decline]: ({ payload }) => jobs.declineCommit(deps, payload),
    [UNDO_KIND.leave]: ({ payload }) => jobs.leaveCommit(deps, payload),
  };
}

// ---------- E11: confirm nudges ----------

// The two reminders of a decision offer: a nudge at 09:00 their zone onboard.nudgeDays before the deadline date, and
// the last call at 09:00 their zone on their local deadline date, or the deadline minus 6 hours if earlier. Pure.
export function nudgePlan({ offerId, offer, cohort, zone, now }) {
  if (offer.kind !== 'decision') return [];
  const deadline = ms(offer.expiresAt);
  if (deadline == null) return [];
  const days = getSetting(cohort, offer.trackId, 'onboard.nudgeDays');
  const plan = [...new Set([...days.filter((d) => d > 0), 0])]
    .sort((a, b) => b - a)
    .map((d) => ({ days: d, kind: d === 0 ? 'lastCall' : 'nudge', runAt: nudgeAt({ deadline, days: d, zone }) }));
  return plan
    .filter((p) => p.runAt > now && p.runAt < deadline)
    .map((p) => ({
      key: jobKey(offerId, `${p.kind}-${p.days}`, offer.version ?? 1),
      name: JOB.nudge,
      runAt: p.runAt,
      payload: { offerId, kind: p.kind, days: p.days, version: offer.version ?? 1 },
    }));
}

// Called by T12 right after a decision offer is Sent (and by T15 for rollover offers when they ask for nudges)
export async function scheduleNudges(deps, offerId) {
  const now = deps.now();
  const snap = await deps.db.doc(`offers/${offerId}`).get();
  if (!snap.exists) return [];
  const offer = snap.data();
  const cohort = (await deps.db.doc(`cohorts/${offer.cohortId}`).get()).data();
  const zone = personZone(deps, cohort, offer.zone);
  const plan = nudgePlan({ offerId, offer, cohort, zone, now });
  for (const j of plan) await deps.jobs.enqueue(j);
  return plan;
}

// ---------- job handlers (the T04 runner calls these by name) ----------

export const jobs = {
  // onboardingNudge: still Sent, same version, mode allows it. Otherwise nothing (a job that fires late is safe).
  // The email is an outbox row created in the same transaction as its event, once per dedupe key (G19, M3): a
  // retried transaction or a re-run job never sends it twice, and a rolled back one sends nothing.
  async nudge(deps, { offerId, kind, days, version }) {
    const now = deps.now();
    return deps.db.runTransaction(async (tx) => {
      const offer = await read(tx, deps, `offers/${offerId}`);
      if (!offer || offer.state !== 'Sent' || (offer.version ?? 1) !== version) return { skipped: 'stale' };
      if (now >= ms(offer.expiresAt)) return { skipped: 'ended' };
      const template = kind === 'lastCall' ? 'cohort/lastCall' : 'cohort/nudge';
      const key = outboxKey(template, offerId, `${kind}-${days ?? 0}`, version);
      if (await mailQueued(deps, tx, key)) return { skipped: 'sent' };
      const cohort = await read(tx, deps, `cohorts/${offer.cohortId}`);
      const mode = modeOf(cohort, offer.trackId, 'auto.confirmNudges');
      if (mode === 'Off') return { skipped: 'off' };
      const uid = offerPerson(offer);
      const zone = personZone(deps, cohort, offer.zone);
      const track = trackOf(cohort, offer.trackId);
      // facts, not finished text: T22 writes the deadline in the person's zone (INTEGRATION-T22 "Caller changes")
      const data = { cohortName: cohort.name || '', trackName: track?.name || '', confirmDeadlineAt: isoOf(ms(offer.expiresAt)), confirmPath: `/account/confirm?offer=${encodeURIComponent(offerId)}` };
      if (mode === 'AskFirst') {
        // (proposed) one Approval per nudge run; LOGIC 3.2 has no kind for it yet
        await deps.approvals.add(tx, { kind: 'confirmNudges', cohortId: offer.cohortId, subject: `offers/${offerId}`, payload: { template, uid, zone, data }, powerNeeded: 'people' });
        return { asked: true };
      }
      queueMail(deps, tx, { dedupeKey: key, template, cohortId: offer.cohortId, toUid: uid, zone, testMode: testModeOn(cohort, 'auto.confirmNudges'), at: new Date(now), data });
      await logEvent(deps, tx, offer.cohortId, { type: 'email.nudge', actor: SYSTEM, object: `offers/${offerId}`, before: null, after: { template } });
      return { sent: template };
    });
  },

  // onboardingWelcome (E12a): "You are confirmed": groups come on publishAt, the date in their zone; the Slack link
  async welcome(deps, { offerId, cohortId, uid }) {
    const now = deps.now();
    return deps.db.runTransaction(async (tx) => {
      const m = await read(tx, deps, memberPath(cohortId, uid));
      if (!m || m.role !== 'participant' || m.status === 'Withdrew') return { skipped: 'gone' };
      const offer = await read(tx, deps, `offers/${offerId}`);
      const key = outboxKey('cohort/confirmed', offerId, uid, offer?.version ?? 1);
      if (await mailQueued(deps, tx, key)) return { skipped: 'sent' };
      const cohort = await read(tx, deps, `cohorts/${cohortId}`);
      const zone = personZone(deps, cohort, m.tz);
      const publishAt = anchorAt(deps, cohort, 'cohort.publishAt');
      const track = trackOf(cohort, m.trackId);
      const data = {
        cohortName: cohort.name || '',
        trackName: track?.name || '',
        publishAt: isoOf(publishAt),
        slackUrl: typeof cohort.slackJoinUrl === 'string' ? cohort.slackJoinUrl : null,
        hoursPath: `/account/confirm?cohort=${encodeURIComponent(cohortId)}`,
      };
      queueMail(deps, tx, { dedupeKey: key, template: 'cohort/confirmed', cohortId, toUid: uid, zone, testMode: testModeOn(cohort, 'auto.welcome'), at: new Date(now), data });
      await logEvent(deps, tx, cohortId, { type: 'email.confirmed', actor: SYSTEM, object: `offers/${offerId}`, before: null, after: { template: 'cohort/confirmed' } });
      return { sent: 'cohort/confirmed' };
    });
  },

  // the decline executor (UNDO_KIND.decline): the undo window passed. Sent to Declined if still allowed; then the
  // seat goes to the waitlist at once (E14; T15 checks waitlist.lastOfferAt and the mode)
  async declineCommit(deps, { offerId, uid, requestedAt }) {
    const now = deps.now();
    const res = await deps.db.runTransaction(async (tx) => {
      const ref = deps.db.doc(`offers/${offerId}`);
      const snap = await tx.get(ref);
      if (!snap.exists) return { skipped: 'gone' };
      const offer = snap.data();
      // judged at the moment the person asked, so a decline sent a second before the deadline still counts
      const ctx = { actor: { self: true }, event: 'decline', now: requestedAt, expiresAt: ms(offer.expiresAt) };
      if (offerPerson(offer) !== uid || !canMove(offerTable, offer.state, 'Declined', ctx)) return { skipped: 'state' };
      const stamp = deps.stamp ? deps.stamp(now) : new Date(now);
      tx.update(ref, { state: 'Declined', declinedAt: stamp, updatedAt: stamp });
      await logEvent(deps, tx, offer.cohortId, { type: 'offer.decline', actor: actorSelf(uid), object: `offers/${offerId}`, before: { state: offer.state }, after: { state: 'Declined' }, reason: 'Declined by the person' });
      return { offer };
    });
    if (!res.offer) return res;
    await deps.jobs.enqueue({ key: jobKey(offerId, JOB.seatFreed, res.offer.version ?? 1), name: JOB.seatFreed, runAt: now, payload: { cohortId: res.offer.cohortId, trackId: res.offer.trackId, offerId, freedBy: offerId, reason: 'declined' } });
    return { declined: true };
  },

  // the leave executor (UNDO_KIND.leave): to Withdrew; membership ends (out of the group), calendar and Slack
  // removal, the seat to the waitlist if now < waitlist.lastOfferAt. The follow-up jobs are keyed on this leave
  // (requestedAt), so a leave after an undone removal runs them again (G19, L5).
  async leaveCommit(deps, { cohortId, uid, requestedAt }) {
    const now = deps.now();
    const res = await deps.db.runTransaction(async (tx) => {
      const ref = deps.db.doc(memberPath(cohortId, uid));
      const snap = await tx.get(ref);
      if (!snap.exists) return { skipped: 'gone' };
      const m = snap.data();
      if (!canMove(participantTable, m.status, 'Withdrew', { actor: { self: true }, event: 'leave', confirmedTwice: true })) return { skipped: 'state' };
      const cohort = await read(tx, deps, `cohorts/${cohortId}`);
      let group = null;
      if (m.groupId) {
        const gRef = deps.db.doc(`groups/${m.groupId}`);
        const gSnap = await tx.get(gRef);
        group = gSnap.exists ? gSnap.data() : null;
        if (group) tx.update(gRef, { memberUids: (group.memberUids || []).filter((u) => u !== uid), updatedAt: deps.stamp ? deps.stamp(now) : new Date(now) });
      }
      const stamp = deps.stamp ? deps.stamp(now) : new Date(now);
      tx.update(ref, { status: 'Withdrew', groupId: null, updatedAt: stamp });
      await logEvent(deps, tx, cohortId, { type: 'member.statusChanged', actor: actorSelf(uid), object: memberPath(cohortId, uid), before: { status: m.status, groupId: m.groupId ?? null }, after: { status: 'Withdrew', groupId: null }, reason: 'Left the course' });
      if (group) await logEvent(deps, tx, cohortId, { type: 'group.memberRemoved', actor: actorSelf(uid), object: `groups/${m.groupId}`, before: { members: (group.memberUids || []).length }, after: { members: (group.memberUids || []).filter((u) => u !== uid).length }, reason: 'Left the course' });
      return { m, cohort };
    });
    if (!res.m) return res;
    const { m, cohort } = res;
    const key = memberId(cohortId, uid);
    const leave = Number.isSafeInteger(requestedAt) && requestedAt >= 0 ? requestedAt : now;
    const out = { withdrew: true, jobs: [] };
    const add = async (j) => {
      await deps.jobs.enqueue(j);
      out.jobs.push(j.name);
    };
    if (m.groupId) await add({ key: jobKey(key, JOB.removeGuest, leave), name: JOB.removeGuest, runAt: now, payload: { cohortId, uid, groupId: m.groupId, from: now } });
    if (m.groupId && modeOf(cohort, m.trackId, 'auto.slack') !== 'Off') await add({ key: jobKey(key, JOB.slackLeave, leave), name: JOB.slackLeave, runAt: now, payload: { cohortId, uid, groupId: m.groupId } });
    const last = anchorAt(deps, cohort, 'waitlist.lastOfferAt');
    if (last == null || now < last) await add({ key: jobKey(key, JOB.seatFreed, leave), name: JOB.seatFreed, runAt: now, payload: { cohortId, trackId: m.trackId, uid, freedBy: key, reason: 'withdrew' } });
    return out;
  },
};

// ---------- the callables, for the coordinator's onCall wrapper ----------

// Each takes the onCall request ({ auth, data }) and returns plain data; errors are OnboardingError (toHttpsError).
export function callables(deps) {
  const wrap = (fn) => (request) => fn(deps, request?.auth, request?.data || {});
  return {
    confirmView: wrap(confirmView),
    confirmPlace: wrap(confirmPlace),
    saveFreeHours: wrap(saveFreeHours),
    declinePlace: wrap(declinePlace),
    leaveCourse: wrap(leaveCourse),
    undoOnboarding: wrap(undoOnboarding),
  };
}
