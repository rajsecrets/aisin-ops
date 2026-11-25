// Decisions in batches by track (task T12; LOGIC 2.1 last rows, 2.2, 2.3, 2.5, E7, G-B1, 3.3 rules 4 and 5, 4.4).
//
// The team marks each application Accepted, Waitlisted, Rejected or Interview (no email yet). Then, one track at a
// time, someone holding `decide` and `approve` checks the batch and sends it:
//
//   preview   counts per outcome, what blocks the send (G-B1: anything still to score, Off, no deadline ...), the
//             people in it, the confirm deadline in the home zone, and a previewKey that pins exactly what was seen
//   send      the sender types the track name and sends the previewKey back. Nothing goes yet: the batch is Held for
//             undo.seconds (10) with an Undo toast (3.3 rule 5), and a job is scheduled for runAt
//   undo      while Held and before runAt: the batch is Undone, nothing was written to any application, no email
//   run       the job (system): Held -> Sending -> Sent. Item by item, in small transactions: the application moves
//             (Interview stays Interview with interviewInviteSentAt, so its final decision can go in a later batch),
//             a decision offer (Accepted), a waitlist entry in rank order (Waitlisted), a facilitator record Invited
//             (Accepted facilitator application), one email per person in their zone, one event per state change.
//             An item whose application moved since the preview is skipped, never sent (I42). Safe to run again: every
//             id is deterministic and every email has a dedupeKey (3.3 rule 4), so nothing is done twice.
//
// Modes (auto.decisionEmails, Ask me first or Off, never Automatic): Ask me first = this flow, and the send is the
// approval (an approvals/{id} item of kind decisionBatch sits on Needs you while a track is ready). Off = the batch
// can not be sent (proposed: nothing silent happens; the screen says how to turn it on).
// Test mode (T04 testModeOn: on unless the cohort turned it off): records move as usual; the outbox row says testMode,
// and the sender (T04) writes to the team only, marked TEST.
//
// Documents this file writes (server only; firestore rules deny every client write, see INTEGRATION-T12.md):
//   decisionBatches/{batchId}        the held or sent batch: items, counts, state, cursor
//   decisionLocks/{cohortId}__{trackId}  one open batch per track at a time, and the last one sent
//   approvals/{cohortId}__decisionBatch__{trackId}  the Needs you item (I30: one per subject and kind)
//   applications/{id}                status, decision, decisionSentAt, batchId, version (+1 on every change)
//   offers/{cohortId}__{appId}__decision, waitlists/{cohortId}_{trackId}/entries/{appId}, facilitators/{cohortId}_{uid}
//   outbox/{dec_<hash of dedupeKey>} one per person: the decision template name and its facts (instants, zones,
//                                    paths); the outbox sender resolves the name and writes it in their zone (T22)
//
// Nothing here reads a clock or writes a date or a zone: now comes from deps.now(), dates from the cohort record,
// zones from the cohort (homeZone) and the person (tz).

import { createHash } from 'node:crypto';
import { HttpsError } from 'firebase-functions/https';
import { actorMatches, application, check, cohort as cohortTable, facilitator as facilitatorTable, offer as offerTable, waitlist as waitlistTable } from '../../shared/logic/index.js';
import { cohortSystem, powersIn } from '../../shared/schemas/cohort.js';
import { getSetting } from '../../shared/settings.js';
import { formatDateTime, isZone, nightRule } from '../../shared/time.js';
import { SITE, isOwnerEmail } from '../config.js';
import { testModeOn } from './jobs.js';
import { defaultTwoStep } from './team.js';
import { resolveAnchor } from './waitlist.js';

// the org's home zone when neither the cohort nor settings/org names one (LOGIC 1.1 Org.homeZone)
export const FALLBACK_ZONE = 'Asia/Kolkata';
const HOUR = 3600e3;

// ---------- constants ----------

export const OUTCOMES = Object.freeze(['accepted', 'waitlisted', 'rejected', 'interview']);
const STATUS_OF = Object.freeze({ Accepted: 'accepted', Waitlisted: 'waitlisted', Rejected: 'rejected', Interview: 'interview' });
const EXCLUDED = new Set(['Draft', 'NotSent', 'Withdrawn', 'Duplicate']);
const UNSCORED = new Set(['Submitted', 'InReview', 'SecondRead']);
export const CHUNK = 40; // items per transaction: about 5 writes each, well under Firestore's 500
const MAX_ITEMS = 5000; // one batch doc holds the items as short arrays (about 60 bytes each), far below 1 MiB
const SEND_POWERS = ['team:decide+approve'];
const VIEW_POWERS = ['team:decide'];

// Blocks: the send is refused while any is present. overSeats alone can be confirmed by the sender.
export const BLOCKS = Object.freeze([
  'v1', 'off', 'noZone', 'unscored', 'unknownStatus', 'bothRoles', 'noDeadline', 'deadlinePassed', 'noBookingLink', 'held', 'empty', 'tooMany', 'overSeats',
]);

export class DecisionError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    if (details) this.details = details;
  }
}
const fail = (code, message, details) => {
  throw new DecisionError(code, message, details);
};

// ---------- small helpers ----------

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const hash = (v, n = 16) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, n);
export const normName = (s) => str(s, 200).replace(/\s+/g, ' ').toLowerCase();
export const firstName = (name) => str(name, 100).split(/\s+/)[0] || 'there';

// Milliseconds from a Firestore Timestamp, a Date, an ISO string with a zone, or a number; null when it is none of them.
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

// The mode of auto.decisionEmails for a track, read through getSetting (track override > cohort > default). Both spellings
// are read ('ask' and 'AskFirst', task T03 moves to the second). Anything but Off is Ask me first: E7 is never Automatic.
export function decisionMode(cohort, trackId) {
  let v;
  try {
    v = getSetting(cohort, trackId, 'auto.decisionEmails');
  } catch {
    v = undefined;
  }
  return String(v || '').toLowerCase() === 'off' ? 'off' : 'ask';
}

export function tracksOf(cohort) {
  const t = cohort?.tracks;
  if (Array.isArray(t)) return t.filter((x) => x && typeof x.id === 'string').map((x) => ({ ...x, name: str(x.name, 80) || x.id }));
  if (t && typeof t === 'object') return Object.entries(t).map(([id, x]) => ({ ...(x || {}), id, name: str(x?.name, 80) || id }));
  return [];
}

// An application's track: trackId (v2), else trackInterest matched to a track name (applications made before v2).
export function trackOf(app, tracks) {
  if (typeof app.trackId === 'string' && app.trackId) return app.trackId;
  const want = normName(app.trackInterest);
  return want ? tracks.find((t) => normName(t.name) === want)?.id || null : null;
}

export function roleOf(app) {
  const r = String(app.role || app.applyingAs || '').toLowerCase();
  return r === 'facilitator' ? 'facilitator' : 'participant';
}

const personOf = (app) => str(app.personId || app.userId, 128);
const seatsOf = (track) => {
  const n = track?.seats ?? track?.overrides?.seats;
  return Number.isInteger(n) && n >= 0 ? n : null;
};
const bookingUrlOf = (cohort, track) => str(track?.interviewBookingUrl || track?.overrides?.interviewBookingUrl || cohort?.interviewBookingUrl, 500);
const version = (app) => (Number.isInteger(app.version) ? app.version : 0);
const score = (app) => (typeof app.score === 'number' && Number.isFinite(app.score) ? app.score : null);

// The waitlist order: the rank the team set (waitlistRank), then score high to low, then who sent first, then id.
export function waitlistOrder(a, b) {
  const ra = Number.isInteger(a.waitlistRank) ? a.waitlistRank : Infinity;
  const rb = Number.isInteger(b.waitlistRank) ? b.waitlistRank : Infinity;
  if (ra !== rb) return ra - rb;
  const sa = score(a) ?? -Infinity;
  const sb = score(b) ?? -Infinity;
  if (sa !== sb) return sb - sa;
  const ta = ms(a.submittedAt) ?? Infinity;
  const tb = ms(b.submittedAt) ?? Infinity;
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// ---------- the batch, worked out from the applications (pure) ----------

// summarise({ cohort, cohortId, trackId, apps: [{id, ...data}], now, lock?, rankBase? })
//   -> { track, mode, testMode, counts, total, blocks, warnings, items, people, seats, acceptedTotal, deadlineAt, previewKey }
// apps are every application of the cohort (any track): the I7 check needs the other track too.
// homeZone: the org's home zone (settings/org, C12); the cohort's own homeZone wins when it names one.
export function summarise({ cohort, cohortId, trackId, apps, now, lock = null, rankBase = 0, homeZone: orgZone = null }) {
  const tracks = tracksOf(cohort);
  const track = tracks.find((t) => t.id === trackId);
  if (!track) fail('not-found', 'There is no such track in this cohort.');
  const mode = decisionMode(cohort, trackId);
  const blocks = [];
  const warnings = [];
  const add = (list, code, n = 1) => n > 0 && list.push({ code, n });

  // I7: one person accepted both as participant and as facilitator in this cohort (any track)
  const acceptedRoles = new Map();
  for (const a of apps) {
    const accepted = a.status === 'Accepted' || (a.status === 'DecisionSent' && a.decision === 'accepted');
    const p = personOf(a);
    if (!accepted || !p) continue;
    const set = acceptedRoles.get(p) || new Set();
    set.add(roleOf(a));
    acceptedRoles.set(p, set);
  }
  const both = new Set([...acceptedRoles].filter(([, s]) => s.size > 1).map(([p]) => p));

  const counts = { participant: { accepted: 0, waitlisted: 0, rejected: 0, interview: 0 }, facilitator: { accepted: 0, waitlisted: 0, rejected: 0, interview: 0 } };
  const inBatch = [];
  let unscored = 0;
  let undecided = 0;
  let unknown = 0;
  let waitingInterview = 0;
  let sentAccepted = 0;
  let bothRoles = 0;
  for (const a of apps) {
    if (trackOf(a, tracks) !== trackId) continue;
    const s = a.status;
    if (EXCLUDED.has(s)) continue;
    if (UNSCORED.has(s)) unscored++;
    else if (s === 'Scored') undecided++;
    else if (s === 'DecisionSent') {
      if (a.decision === 'accepted' && roleOf(a) === 'participant') sentAccepted++;
    } else if (s === 'Interview' && ms(a.interviewInviteSentAt) != null) waitingInterview++;
    else if (STATUS_OF[s]) {
      if (s === 'Accepted' && both.has(personOf(a))) bothRoles++;
      inBatch.push(a);
    } else unknown++;
  }

  const waitlisted = inBatch.filter((a) => STATUS_OF[a.status] === 'waitlisted' && roleOf(a) === 'participant').sort(waitlistOrder);
  const rank = new Map(waitlisted.map((a, i) => [a.id, rankBase + i + 1]));
  const items = inBatch
    .map((a) => {
      const outcome = STATUS_OF[a.status];
      const role = roleOf(a);
      counts[role][outcome]++;
      return { id: a.id, status: a.status, version: version(a), outcome, role, ...(rank.has(a.id) ? { rank: rank.get(a.id) } : {}) };
    })
    .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const people = inBatch
    .map((a) => ({ id: a.id, name: str(a.name, 100) || 'No name', role: roleOf(a), outcome: STATUS_OF[a.status], ...(rank.has(a.id) ? { rank: rank.get(a.id) } : {}), score: score(a) }))
    .sort((x, y) => OUTCOMES.indexOf(x.outcome) - OUTCOMES.indexOf(y.outcome) || (x.rank ?? 0) - (y.rank ?? 0) || x.name.localeCompare(y.name, 'en'));

  const acceptedParticipants = counts.participant.accepted;
  const interviews = counts.participant.interview + counts.facilitator.interview;
  const seats = seatsOf(track);
  const acceptedTotal = sentAccepted + acceptedParticipants;
  const homeZone = [cohort.homeZone, orgZone, FALLBACK_ZONE].find((z) => isZone(z));
  // Week 1 late acceptance (B9, E22): after the confirm deadline and before waitlist.lastOfferAt (end of week 1) an
  // accepted person gets the waitlist reply time (sentAt + waitlist.replyHours) to confirm, then joins late.
  const cohortDeadline = ms(cohort.confirmDeadlineAt);
  const lastOfferAt = resolveAnchor(cohort, trackId, 'waitlist.lastOfferAt', homeZone);
  const late = cohortDeadline != null && cohortDeadline <= now && lastOfferAt != null && now < lastOfferAt;
  const deadlineAt = late ? now + getSetting(cohort, trackId, 'waitlist.replyHours') * HOUR : cohortDeadline;

  if (cohortSystem(cohort) !== 'v2') add(blocks, 'v1');
  if (mode === 'off') add(blocks, 'off');
  if (!isZone(homeZone)) add(blocks, 'noZone');
  add(blocks, 'unscored', unscored);
  add(blocks, 'unknownStatus', unknown);
  add(blocks, 'bothRoles', bothRoles);
  if (acceptedParticipants > 0 && deadlineAt == null) add(blocks, 'noDeadline');
  if (acceptedParticipants > 0 && deadlineAt != null && deadlineAt <= now) add(blocks, 'deadlinePassed');
  if (interviews > 0 && !/^https:\/\//.test(bookingUrlOf(cohort, track))) add(blocks, 'noBookingLink');
  if (lock?.heldBatchId) add(blocks, 'held');
  if (!items.length) add(blocks, 'empty');
  if (items.length > MAX_ITEMS) add(blocks, 'tooMany', items.length);
  if (seats != null && acceptedTotal > seats) add(blocks, 'overSeats', acceptedTotal - seats);
  add(warnings, 'undecided', undecided);
  add(warnings, 'waitingInterview', waitingInterview);
  const testMode = testModeOn(cohort, 'auto.decisionEmails');
  if (testMode) add(warnings, 'testMode');
  if (late && acceptedParticipants > 0) add(warnings, 'lateAcceptance', acceptedParticipants);

  const total = items.length;
  const previewKey = hash({ c: cohortId, t: trackId, mode, b: blocks, i: items.map((x) => [x.id, x.status, x.version, x.rank ?? 0]) });
  return {
    track: { id: track.id, name: track.name },
    mode,
    testMode,
    counts,
    total,
    blocks,
    warnings,
    items,
    people,
    seats,
    acceptedTotal,
    deadlineAt,
    homeZone: isZone(homeZone) ? homeZone : null,
    previewKey,
  };
}

// The blocks that stop a send: all of them, except overSeats once the sender confirmed it.
export const hardBlocks = (s, overSeatsConfirmed) => s.blocks.filter((b) => !(b.code === 'overSeats' && overSeatsConfirmed === true));

// ---------- who is asking (LOGIC 4.2) ----------

// { uid, email, name, admin, powers, role } for the caller in this cohort. Admins: the admin claim, an owner email, or
// staff/{uid}.role 'admin' (as firestore.rules isAdmin). Operators: staff/{uid}.role 'operator', powers for the cohort
// or '*', only with a second factor in this sign-in (twoStep) and only until the cohort's accessEndsAt (open(c)).
export async function resolveActor(db, auth, cohort, cohortId, now) {
  if (!auth?.uid) fail('unauthenticated', 'Sign in first.');
  const t = auth.token || {};
  if (t.email_verified !== true) fail('permission-denied', 'Verify your email first.');
  const email = String(t.email || '').toLowerCase();
  const base = { uid: auth.uid, email, name: str(t.name, 100) };
  if (t.admin === true || isOwnerEmail(email)) return { ...base, admin: true, role: 'admin', powers: [] };
  const s = await db.doc(`staff/${auth.uid}`).get();
  const staff = s.exists ? s.data() : null;
  if (staff?.role === 'admin') return { ...base, admin: true, role: 'admin', powers: [] };
  if (staff?.role !== 'operator') return { ...base, admin: false, role: 'none', powers: [] };
  const twoStep = defaultTwoStep(auth); // one 2-step rule for every module (team.js, LOGIC 4.2)
  const accessEnds = ms(cohort?.accessEndsAt);
  const open = accessEnds == null || now < accessEnds;
  return { ...base, name: base.name || str(staff.name, 100), admin: false, role: 'operator', powers: twoStep && open ? powersIn(staff, cohortId) : [], twoStep, open };
}

const machineActor = (a) => ({ admin: a.admin === true, powers: a.powers || [] });

function needPowers(actor, who, what) {
  if (actorMatches(who, machineActor(actor))) return;
  if (actor.role === 'operator' && actor.twoStep === false) fail('permission-denied', 'Sign in again with your second step to do this.');
  fail('permission-denied', `You need the ${what} power for this cohort.`);
}

// ---------- the service ----------

// createDecisions(deps)
//   db          Firestore (Admin SDK): doc(), collection().where().get(), runTransaction()
//   now()       milliseconds; the server clock
//   writeEvent  (tx, {type, actor, object, before, after, reason, cohortId}) from ./events.js (task T02)
//   schedule    async ({ key, runAt, task, payload }) -> void: run task at runAt, once per key (tasks T04 and T16)
//   cancel      async (key) -> void: drop a scheduled run (best effort; run() checks the state anyway)
//   site        the site origin for links (default SITE)
//   logger      { info, warn, error }
export function createDecisions(deps) {
  const { db, schedule } = deps;
  if (!db || typeof deps.writeEvent !== 'function' || typeof schedule !== 'function') throw new Error('createDecisions: db, writeEvent and schedule are required');
  // events.js needs the db (G19, H7)
  const writeEvent = (tx, input) => deps.writeEvent(tx, input, { db });
  const now = deps.now || (() => Date.now());
  const cancel = deps.cancel || (async () => {});
  const site = deps.site || SITE;
  const log = deps.logger || console;

  const lockRef = (c, t) => db.doc(`decisionLocks/${c}__${t}`);
  const approvalRef = (c, t) => db.doc(`approvals/${c}__decisionBatch__${t}`);
  const batchRef = (id) => db.doc(`decisionBatches/${id}`);
  const jobKey = (batchId) => `${RUN_JOB}:${batchId}`;

  // settings/org.homeZone (C12), where the setup screens write it
  async function orgZone() {
    if (typeof deps.homeZone === 'function') return deps.homeZone();
    try {
      const s = await db.doc('settings/org').get();
      return s.exists ? s.data()?.homeZone ?? null : null;
    } catch (e) {
      log.warn('decisions: settings/org not read', e?.message);
      return null;
    }
  }
  async function loadCohort(cohortId) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(cohortId || ''))) fail('invalid-argument', 'Pick a cohort.');
    const s = await db.doc(`cohorts/${cohortId}`).get();
    if (!s.exists) fail('not-found', 'There is no such cohort.');
    return s.data();
  }
  async function loadApps(cohortId) {
    const q = await db.collection('applications').where('cohortId', '==', cohortId).get();
    return q.docs.map((d) => ({ ...d.data(), id: d.id }));
  }
  async function loadLock(cohortId, trackId) {
    const s = await lockRef(cohortId, trackId).get();
    return s.exists ? s.data() : null;
  }
  async function waitlistSize(cohortId, trackId) {
    const q = await db.collection(`waitlists/${cohortId}_${trackId}/entries`).get();
    return q.size;
  }

  function publicPreview(s, cohortId, cohort, lock, actor, { people = true } = {}) {
    const zoneFor = actor?.tz && isZone(actor.tz) ? actor.tz : s.homeZone;
    return {
      cohort: { id: cohortId, name: str(cohort.name, 100) || cohortId },
      track: s.track,
      mode: s.mode,
      testMode: s.testMode,
      counts: s.counts,
      total: s.total,
      blocks: s.blocks,
      warnings: s.warnings,
      seats: s.seats,
      acceptedTotal: s.acceptedTotal,
      deadline: s.deadlineAt != null && s.homeZone ? { at: s.deadlineAt, home: formatDateTime(s.deadlineAt, s.homeZone), mine: formatDateTime(s.deadlineAt, zoneFor) } : null,
      held: lock?.heldBatchId ? { batchId: lock.heldBatchId, runAt: lock.heldRunAt ?? null, by: lock.heldBy ?? null } : null,
      lastSent: lock?.lastSent || null,
      undoSeconds: getSetting(cohort, s.track.id, 'undo.seconds'),
      previewKey: s.previewKey,
      ...(people ? { people: s.people } : {}),
    };
  }

  // ----- preview: one track, or every track of the cohort for the screen's cards -----
  async function preview({ auth, cohortId, trackId, people }) {
    const withPeople = people ?? !!trackId;
    const cohort = await loadCohort(cohortId);
    const t = now();
    const actor = await resolveActor(db, auth, cohort, cohortId, t);
    needPowers(actor, VIEW_POWERS, 'Decide places');
    const apps = await loadApps(cohortId);
    const ids = trackId ? [trackId] : tracksOf(cohort).map((x) => x.id);
    const out = [];
    for (const id of ids) {
      const lock = await loadLock(cohortId, id);
      const s = summarise({ cohort, cohortId, trackId: id, apps, now: t, lock, homeZone: await orgZone() });
      out.push(publicPreview(s, cohortId, cohort, lock, actor, { people: withPeople }));
    }
    return trackId ? out[0] : { cohort: { id: cohortId, name: str(cohort.name, 100) || cohortId }, tracks: out, canSend: actorMatches(SEND_POWERS, machineActor(actor)) };
  }

  // ----- send: hold the batch for undo.seconds, then the job runs it -----
  async function send({ auth, cohortId, trackId, typedTrackName, previewKey, overSeatsConfirmed = false }) {
    const cohort = await loadCohort(cohortId);
    const t = now();
    const actor = await resolveActor(db, auth, cohort, cohortId, t);
    needPowers(actor, SEND_POWERS, 'Decide places and the Approve');
    const apps = await loadApps(cohortId);
    const base = await waitlistSize(cohortId, trackId);
    const lock0 = await loadLock(cohortId, trackId);
    // a second click on the same preview while it is held gets the same batch back (idempotent)
    if (lock0?.heldBatchId && lock0.heldPreviewKey === previewKey && lock0.heldBy?.uid === actor.uid) {
      return { batchId: lock0.heldBatchId, runAt: lock0.heldRunAt, undoSeconds: getSetting(cohort, trackId, 'undo.seconds'), again: true };
    }
    const s = summarise({ cohort, cohortId, trackId, apps, now: t, lock: lock0, rankBase: base, homeZone: await orgZone() });
    if (normName(typedTrackName) !== normName(s.track.name)) fail('failed-precondition', `Type the track name, ${s.track.name}, to send.`, { code: 'typedName' });
    if (str(previewKey, 64) !== s.previewKey) fail('aborted', 'Something changed since you opened the preview. Check it again.', { code: 'stale' });
    const hard = hardBlocks(s, overSeatsConfirmed);
    if (hard.length) fail('failed-precondition', 'This batch can not be sent yet.', { code: 'blocked', blocks: hard });
    // conflict(p, x): nobody decides their own application (LOGIC 4.2)
    const mine = new Set(apps.filter((a) => personOf(a) === actor.uid).map((a) => a.id));
    if (s.items.some((i) => mine.has(i.id))) fail('permission-denied', 'Your own application is in this batch. Someone else on the team must send it.', { code: 'conflict' });
    // the table row: every item may move to DecisionSent for this sender (G-B1 guard, team:decide+approve)
    const gctx = { actor: machineActor(actor), event: 'sendBatch', previewShown: true, unscoredInTrack: 0, trackName: s.track.name, typedTrackName: s.track.name };
    for (const i of s.items) {
      if (i.outcome !== 'interview' && !check(application, i.status, 'DecisionSent', gctx).ok) fail('failed-precondition', 'This batch can not be sent yet.', { code: 'table' });
    }

    const undoSeconds = getSetting(cohort, trackId, 'undo.seconds');
    const runAt = t + undoSeconds * 1000;
    const by = { uid: actor.uid, email: actor.email, name: actor.name, role: actor.role };
    const out = await db.runTransaction(async (tx) => {
      const ls = await tx.get(lockRef(cohortId, trackId));
      const lock = ls.exists ? ls.data() : {};
      if (lock.heldBatchId) fail('failed-precondition', 'Another batch for this track is waiting to send. Undo it or wait for it to finish.', { code: 'held' });
      const seq = (Number.isInteger(lock.seq) ? lock.seq : 0) + 1;
      const batchId = `${cohortId}__${trackId}__${seq}`;
      const batch = {
        cohortId,
        trackId,
        trackName: s.track.name,
        state: 'Held',
        mode: s.mode,
        testMode: s.testMode,
        previewKey: s.previewKey,
        overSeatsConfirmed: overSeatsConfirmed === true,
        counts: s.counts,
        total: s.total,
        items: s.items.map((i) => [i.id, i.status, i.version, i.outcome, i.role, i.rank ?? 0]),
        deadlineAt: s.deadlineAt,
        homeZone: s.homeZone,
        by,
        actor: machineActor(actor),
        createdAt: new Date(t),
        runAt: new Date(runAt),
        cursor: 0,
        done: 0,
        skipped: [],
        version: 1,
      };
      tx.set(batchRef(batchId), batch);
      tx.set(lockRef(cohortId, trackId), { cohortId, trackId, seq, heldBatchId: batchId, heldRunAt: runAt, heldPreviewKey: s.previewKey, heldBy: by, updatedAt: new Date(t) }, { merge: true });
      writeEvent(tx, {
        cohortId,
        type: 'decision.batchHeld',
        actor: { uid: actor.uid, role: actor.role, power: 'decide' },
        object: `decisionBatches/${batchId}`,
        before: null,
        after: { state: 'Held', trackId, total: s.total, counts: s.counts, runAt },
        reason: overSeatsConfirmed ? 'over seats, confirmed by the sender' : undefined,
      });
      return { batchId, runAt };
    });
    await schedule({ key: jobKey(out.batchId), runAt: out.runAt, task: RUN_JOB, payload: { batchId: out.batchId } });
    return { ...out, undoSeconds, total: s.total, counts: s.counts };
  }

  // ----- undo: only while Held and before runAt (server time) -----
  async function undo({ auth, batchId }) {
    if (!/^[A-Za-z0-9_-]{1,250}$/.test(String(batchId || ''))) fail('invalid-argument', 'No such batch.');
    const b0 = await batchRef(batchId).get();
    if (!b0.exists) fail('not-found', 'No such batch.');
    const { cohortId, trackId } = b0.data();
    const cohort = await loadCohort(cohortId);
    const t = now();
    const actor = await resolveActor(db, auth, cohort, cohortId, t);
    // the sender may always undo their own batch in the window; anyone else needs decide
    if (b0.data().by?.uid !== actor.uid) needPowers(actor, VIEW_POWERS, 'Decide places');
    const res = await db.runTransaction(async (tx) => {
      const bs = await tx.get(batchRef(batchId));
      const b = bs.data();
      if (b.state === 'Undone') return { state: 'Undone', again: true };
      if (b.state !== 'Held' || t >= ms(b.runAt)) fail('failed-precondition', 'Too late to undo: the emails have started to go.', { code: 'tooLate' });
      tx.set(batchRef(batchId), { state: 'Undone', undoneAt: new Date(t), undoneBy: { uid: actor.uid, name: actor.name }, version: b.version + 1 }, { merge: true });
      tx.set(lockRef(cohortId, trackId), { heldBatchId: null, heldRunAt: null, heldPreviewKey: null, heldBy: null, updatedAt: new Date(t) }, { merge: true });
      writeEvent(tx, { cohortId, type: 'decision.batchUndone', actor: { uid: actor.uid, role: actor.role, power: 'decide' }, object: `decisionBatches/${batchId}`, before: { state: 'Held' }, after: { state: 'Undone' } });
      return { state: 'Undone' };
    });
    try {
      await cancel(jobKey(batchId));
    } catch (e) {
      log.warn('decisions: cancel failed, run() will see Undone', e?.message);
    }
    return { batchId, ...res };
  }

  // ----- run: the job at runAt (system) -----
  async function run({ batchId }) {
    const ref = batchRef(batchId);
    const t0 = now();
    const start = await db.runTransaction(async (tx) => {
      const bs = await tx.get(ref);
      if (!bs.exists) return { stop: 'missing' };
      const b = bs.data();
      if (b.state === 'Sent' || b.state === 'Undone' || b.state === 'Stopped') return { stop: b.state };
      if (b.state === 'Held' && t0 < ms(b.runAt)) return { stop: 'early', runAt: ms(b.runAt) };
      if (b.state === 'Held') {
        tx.set(ref, { state: 'Sending', startedAt: new Date(t0), version: b.version + 1 }, { merge: true });
        writeEvent(tx, { cohortId: b.cohortId, type: 'decision.batchSending', actor: { uid: 'system', role: 'system' }, object: `decisionBatches/${batchId}`, before: { state: 'Held' }, after: { state: 'Sending' } });
      }
      return { b };
    });
    if (start.stop === 'early') {
      await schedule({ key: jobKey(batchId), runAt: start.runAt, task: RUN_JOB, payload: { batchId } });
      return { state: 'Held', early: true };
    }
    if (start.stop) return { state: start.stop };
    const b = start.b;

    // 4.4 rule 5: a power removed after the send stops the batch before anything goes
    if (b.by?.role === 'operator') {
      const s = await db.doc(`staff/${b.by.uid}`).get();
      const powers = s.exists ? powersIn(s.data(), b.cohortId) : [];
      if (!(powers.includes('decide') && powers.includes('approve'))) return stop(b, batchId, 'powerRemoved');
    }
    const cs = await db.doc(`cohorts/${b.cohortId}`).get();
    const cohort = cs.data();
    if (decisionMode(cohort, b.trackId) === 'off') return stop(b, batchId, 'off');
    const track = tracksOf(cohort).find((x) => x.id === b.trackId) || { id: b.trackId, name: b.trackName };

    let cursor = b.cursor || 0;
    while (cursor < b.items.length) {
      const slice = b.items.slice(cursor, cursor + CHUNK);
      Object.assign(b, await db.runTransaction(async (tx) => chunk(tx, b, batchId, slice, cursor, cohort, track)));
      cursor += slice.length;
    }
    return finish(b, batchId, cohort);
  }

  async function stop(b, batchId, reason) {
    const t = now();
    await db.runTransaction(async (tx) => {
      tx.set(batchRef(batchId), { state: 'Stopped', stoppedAt: new Date(t), stopReason: reason }, { merge: true });
      tx.set(lockRef(b.cohortId, b.trackId), { heldBatchId: null, heldRunAt: null, heldPreviewKey: null, heldBy: null, updatedAt: new Date(t) }, { merge: true });
      writeEvent(tx, { cohortId: b.cohortId, type: 'decision.batchStopped', actor: { uid: 'system', role: 'system' }, object: `decisionBatches/${batchId}`, before: { state: 'Sending' }, after: { state: 'Stopped' }, reason });
    });
    log.warn('decisions: batch stopped', batchId, reason);
    return { state: 'Stopped', reason };
  }

  // One transaction: every read first (applications, their side documents and mail), then every write.
  async function chunk(tx, b, batchId, slice, cursor, cohort, track) {
    const t = now();
    const reads = [];
    for (const [id, , , outcome, role] of slice) {
      const appRef = db.doc(`applications/${id}`);
      const side = sideRef(b, id, outcome, role);
      reads.push({ appRef, app: await tx.get(appRef), side });
    }
    for (const r of reads) {
      const a = r.app.exists ? r.app.data() : null;
      const person = a ? personOf(a) : '';
      // the person's own zone (users/{uid}.tz) for the deadline in their email, when the application has none
      r.tz = a && !isZone(a.tz) && person ? (await tx.get(db.doc(`users/${person}`))).data()?.tz ?? null : null;
      const i = slice[reads.indexOf(r)];
      const outcome = i[3];
      const role = i[4];
      if (role === 'facilitator' && outcome === 'accepted' && person) r.side = db.doc(`facilitators/${b.cohortId}_${person}`);
      r.sideSnap = r.side ? await tx.get(r.side) : null;
      r.mailRef = db.doc(`outbox/dec_${hash(dedupeKey(i), 40)}`);
      r.mailSnap = await tx.get(r.mailRef);
    }
    const skipped = [];
    let done = 0;
    slice.forEach((i, n) => {
      const [id, status, ver, outcome, role, rank] = i;
      const r = reads[n];
      if (!r.app.exists) return skipped.push([id, 'missing']);
      const a = r.app.data();
      const already = a.batchId === batchId || a.interviewBatchId === batchId;
      if (already) return void done++;
      if (a.status !== status || version(a) !== ver) return skipped.push([id, 'changed']);
      const person = personOf(a);
      const actorRef = { uid: b.by.uid, role: b.by.role, power: 'decide' };
      if (outcome === 'interview') {
        tx.set(r.appRef, { interviewInviteSentAt: new Date(t), interviewBatchId: batchId, version: ver + 1, updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, { cohortId: b.cohortId, type: 'application.interviewInvited', actor: actorRef, object: `applications/${id}`, before: { status, version: ver }, after: { status, version: ver + 1, batchId } });
      } else {
        const g = check(application, status, 'DecisionSent', { actor: b.actor, event: 'sendBatch', previewShown: true, unscoredInTrack: 0, trackName: b.trackName, typedTrackName: b.trackName });
        if (!g.ok) return skipped.push([id, g.reason]);
        tx.set(r.appRef, { status: 'DecisionSent', decision: outcome, decisionSentAt: new Date(t), batchId, version: ver + 1, updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, { cohortId: b.cohortId, type: 'application.decisionSent', actor: actorRef, object: `applications/${id}`, before: { status, version: ver }, after: { status: 'DecisionSent', decision: outcome, version: ver + 1, batchId } });
        if (!sideEffects(tx, b, batchId, id, a, outcome, role, rank, r, t)) return skipped.push([id, 'side']);
      }
      const mail = mailFor(b, batchId, i, a, cohort, track, r.side?.id, t, r.tz);
      if (mail && !r.mailSnap.exists) tx.set(r.mailRef, mail);
      if (!mail) skipped.push([id, 'noEmail']);
      done++;
      if (!person) log.warn('decisions: application without a person', id);
    });
    const out = { done: (b.done || 0) + done, skipped: [...(b.skipped || []), ...skipped.map(([id, why]) => `${id}:${why}`)].slice(-500) };
    tx.set(batchRef(batchId), { cursor: cursor + slice.length, ...out, updatedAt: new Date(t) }, { merge: true });
    return out; // the caller keeps it only once the transaction committed (a retried transaction runs this again)
  }

  function sideRef(b, appId, outcome, role) {
    if (role === 'participant' && outcome === 'accepted') return db.doc(`offers/${b.cohortId}__${appId}__decision`);
    if (role === 'participant' && outcome === 'waitlisted') return db.doc(`waitlists/${b.cohortId}_${b.trackId}/entries/${appId}`);
    return null; // facilitators: the record id needs the person, set after the application is read
  }

  // The record a decision makes (2.2, 2.3, 2.5). Returns false when the table refuses it.
  function sideEffects(tx, b, batchId, appId, a, outcome, role, rank, r, t) {
    const person = personOf(a);
    const sys = { system: true };
    if (!r.side || r.sideSnap?.exists) return true; // nothing to make, or made by an earlier run
    if (role === 'participant' && outcome === 'accepted') {
      if (!check(offerTable, null, 'Sent', { actor: sys, kind: 'decision' }).ok) return false;
      tx.set(r.side, { cohortId: b.cohortId, trackId: b.trackId, personId: person, applicationId: appId, kind: 'decision', state: 'Sent', sentAt: new Date(t), expiresAt: new Date(b.deadlineAt), batchId, version: 1, createdAt: new Date(t), updatedAt: new Date(t) });
      writeEvent(tx, { cohortId: b.cohortId, type: 'offer.sent', actor: { uid: 'system', role: 'system' }, object: `offers/${r.side.id}`, before: null, after: { state: 'Sent', kind: 'decision', expiresAt: b.deadlineAt } });
    } else if (role === 'participant' && outcome === 'waitlisted') {
      if (!check(waitlistTable, null, 'Waiting', { actor: sys }).ok) return false;
      // T15's entry shape exactly (shared/schemas waitlistEntryDoc), so fillSeats offers it
      tx.set(r.side, { applicationId: appId, personId: person, cohortId: b.cohortId, trackId: b.trackId, rank, state: 'Waiting', offeredCount: 0, lastOfferId: null, createdAt: new Date(t), updatedAt: new Date(t) });
      writeEvent(tx, { cohortId: b.cohortId, type: 'waitlist.entryCreated', actor: { uid: 'system', role: 'system' }, object: `waitlistEntries/${b.cohortId}_${b.trackId}_${appId}`, before: null, after: { state: 'Waiting', rank } });
    } else if (role === 'facilitator' && outcome === 'accepted') {
      // I7 was checked in the preview (bothRoles blocks); G-F1 needs no typo check for the applicant's own sign-in email
      if (!check(facilitatorTable, null, 'Invited', { actor: sys, domainChecked: true, isParticipantInCohort: false }).ok) return false;
      tx.set(r.side, { cohortId: b.cohortId, trackId: b.trackId, personId: person, applicationId: appId, state: 'Invited', invitedEmail: str(a.email, 254).toLowerCase(), batchId, version: 1, createdAt: new Date(t), updatedAt: new Date(t) });
      writeEvent(tx, { cohortId: b.cohortId, type: 'facilitator.invited', actor: { uid: 'system', role: 'system' }, object: `facilitators/${r.side.id}`, before: null, after: { state: 'Invited' } });
    }
    return true;
  }

  // The outbox row (LOGIC 1.1 object 36): the template name (T22 resolves the cohort-decision-* aliases) and facts,
  // never finished text: T22's build() writes the deadline in the person's zone. The outbox sender (T04, wire.js)
  // reads the address from the person and applies test mode (team only, TEST). Not mail/ directly (C16, C17).
  function mailFor(b, batchId, i, a, cohort, track, sideId, t, personTz = null) {
    const [id, , ver, outcome, role] = i;
    const email = str(a.email, 254);
    const person = personOf(a);
    if (!person && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    const zone = [a.tz, personTz, b.homeZone].find((z) => isZone(z));
    const name = templateName(outcome, role);
    const data = { firstName: firstName(a.name), cohortName: str(cohort.name, 100), trackName: track.name, role };
    if (outcome === 'accepted' && role === 'participant') {
      data.confirmDeadlineAt = new Date(b.deadlineAt).toISOString();
      data.confirmPath = `/account/confirm?offer=${encodeURIComponent(sideId || '')}`;
    }
    if (outcome === 'accepted' && role === 'facilitator') data.accountPath = '/account';
    if (outcome === 'interview') data.bookingUrl = bookingUrlOf(cohort, track);
    // 3.3 rule 2 (proposed): a decision is not urgent, so one that would land in the night waits for the morning
    let notBefore = t;
    try {
      notBefore = nightRule({ sendAt: t, zone, quietStart: getSetting(cohort, b.trackId, 'email.quietStart'), quietEnd: getSetting(cohort, b.trackId, 'email.quietEnd'), sendAtTime: getSetting(cohort, b.trackId, 'email.quietSendAt') });
    } catch {}
    return {
      templateKey: name,
      cohortId: b.cohortId,
      toPersonId: person || null,
      ...(email ? { toEmail: email } : {}),
      zoneUsed: zone,
      dedupeKey: dedupeKey(i),
      scheduledAt: new Date(Math.max(t, notBefore)),
      status: 'Queued',
      testMode: b.testMode !== false,
      data,
      appId: id,
      batchId,
      version: ver,
      createdAt: new Date(t),
    };
  }

  async function finish(b, batchId, cohort) {
    const t = now();
    return db.runTransaction(async (tx) => {
      const bs = await tx.get(batchRef(batchId));
      const cur = bs.data();
      if (cur.state === 'Sent') return { state: 'Sent', again: true };
      const cref = db.doc(`cohorts/${b.cohortId}`);
      const cs = await tx.get(cref);
      const status = cs.data()?.status;
      const aref = approvalRef(b.cohortId, b.trackId);
      const as = await tx.get(aref);
      const skipped = cur.skipped || [];
      tx.set(batchRef(batchId), { state: 'Sent', sentAt: new Date(t), version: cur.version + 1 }, { merge: true });
      tx.set(lockRef(b.cohortId, b.trackId), { heldBatchId: null, heldRunAt: null, heldPreviewKey: null, heldBy: null, lastSent: { batchId, at: t, by: b.by.name || b.by.email, total: b.total, done: cur.done || 0, skipped: skipped.length }, updatedAt: new Date(t) }, { merge: true });
      // E7's audit row: decision.send (counts, track)
      writeEvent(tx, { cohortId: b.cohortId, type: 'decision.send', actor: { uid: b.by.uid, role: b.by.role, power: 'decide' }, object: `decisionBatches/${batchId}`, before: { state: 'Sending' }, after: { state: 'Sent', trackId: b.trackId, counts: b.counts, done: cur.done || 0, skipped: skipped.length, testMode: b.testMode } });
      if (status === 'Reviewing' && check(cohortTable, 'Reviewing', 'Onboarding', { actor: { system: true }, event: 'firstBatch', firstBatchSent: true }).ok) {
        tx.set(cref, { status: 'Onboarding', updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, { cohortId: b.cohortId, type: 'cohort.status', actor: { uid: 'system', role: 'system' }, object: `cohorts/${b.cohortId}`, before: { status: 'Reviewing' }, after: { status: 'Onboarding' }, reason: 'first decision batch sent' });
      }
      if (as.exists && as.data().state === 'Waiting') {
        tx.set(aref, { state: 'Done', decidedBy: b.by.uid, decidedAt: new Date(t), version: (as.data().version || 1) + 1, updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, { cohortId: b.cohortId, type: 'approval.done', actor: { uid: b.by.uid, role: b.by.role, power: 'approve' }, object: `approvals/${aref.id}`, before: { state: 'Waiting' }, after: { state: 'Done' } });
      }
      return { state: 'Sent', done: cur.done || 0, skipped: skipped.length };
    });
  }

  // ----- the Needs you item (approvals, kind decisionBatch). Call it after any decision is marked (an applications
  // trigger) and after a send. Waiting while the track has decisions to send and nothing blocks them; Done otherwise.
  async function syncApproval({ cohortId, trackId }) {
    const cohort = await loadCohort(cohortId);
    const t = now();
    const apps = await loadApps(cohortId);
    const lock = await loadLock(cohortId, trackId);
    const s = summarise({ cohort, cohortId, trackId, apps, now: t, lock, homeZone: await orgZone() });
    const ready = s.total > 0 && s.mode === 'ask' && !hardBlocks(s, false).some((x) => x.code !== 'overSeats');
    return db.runTransaction(async (tx) => {
      const ref = approvalRef(cohortId, trackId);
      const cur = await tx.get(ref);
      const was = cur.exists ? cur.data() : null;
      if (ready) {
        const payload = { trackName: s.track.name, counts: s.counts, total: s.total, previewKey: s.previewKey, overSeats: s.blocks.some((x) => x.code === 'overSeats') };
        if (was?.state === 'Waiting' && was.payload?.previewKey === s.previewKey) return { state: 'Waiting', changed: false };
        tx.set(ref, { kind: 'decisionBatch', cohortId, subject: { trackId }, payload, state: 'Waiting', powerNeeded: 'decide', version: (was?.version || 0) + 1, createdAt: was?.createdAt || new Date(t), updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, { cohortId, type: was?.state === 'Waiting' ? 'approval.updated' : 'approval.created', actor: { uid: 'system', role: 'system' }, object: `approvals/${ref.id}`, before: was ? { state: was.state } : null, after: { state: 'Waiting', total: s.total } });
        return { state: 'Waiting', changed: true };
      }
      if (was?.state === 'Waiting') {
        tx.set(ref, { state: 'Done', version: (was.version || 1) + 1, updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, { cohortId, type: 'approval.done', actor: { uid: 'system', role: 'system' }, object: `approvals/${ref.id}`, before: { state: 'Waiting' }, after: { state: 'Done' }, reason: s.total ? 'blocked' : 'nothing to send' });
        return { state: 'Done', changed: true };
      }
      return { state: was?.state || 'None', changed: false };
    });
  }

  return { preview, send, undo, run, syncApproval };
}

// the T04 job name (no dots) that runs a held batch
export const RUN_JOB = 'decisionsRun';

export const templateName = (outcome, role) => (role === 'facilitator' ? `cohort-decision-facilitator-${outcome}` : `cohort-decision-${outcome}`);
// 3.3 rule 4: template + object id + object version
export const dedupeKey = (i) => `${templateName(i[3], i[4])}:${i[0]}:v${i[2]}`;

// ---------- the callables (index.js wraps each with onCall, region asia-south1) ----------

const HTTPS_CODES = new Set(['invalid-argument', 'failed-precondition', 'permission-denied', 'unauthenticated', 'not-found', 'aborted']);
const toHttps = (e) => {
  if (e instanceof DecisionError) return new HttpsError(HTTPS_CODES.has(e.code) ? e.code : 'internal', e.message, e.details);
  return new HttpsError('internal', 'Something went wrong. Nothing was sent.');
};

// handlers(service) -> { decisionsOverview, previewDecisionBatch, sendDecisionBatch, undoDecisionBatch }: each (request) => result
export function handlers(service, logger = console) {
  const wrap = (fn) => async (request) => {
    try {
      return await fn(request.auth, request.data || {});
    } catch (e) {
      if (!(e instanceof DecisionError)) logger.error('decisions', e?.message);
      throw toHttps(e);
    }
  };
  return {
    decisionsOverview: wrap((auth, d) => service.preview({ auth, cohortId: d.cohortId, people: false })),
    previewDecisionBatch: wrap((auth, d) => service.preview({ auth, cohortId: d.cohortId, trackId: str(d.trackId, 40) })),
    sendDecisionBatch: wrap((auth, d) =>
      service.send({ auth, cohortId: d.cohortId, trackId: str(d.trackId, 40), typedTrackName: str(d.typedTrackName, 200), previewKey: str(d.previewKey, 64), overSeatsConfirmed: d.overSeatsConfirmed === true }),
    ),
    undoDecisionBatch: wrap((auth, d) => service.undo({ auth, batchId: str(d.batchId, 250) })),
  };
}
