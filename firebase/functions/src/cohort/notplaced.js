// The Not placed flow of the cohort system v2 (task T19; LOGIC.md 2.4, E22, E23, E24, E24a; DECISIONS-v3 R11, R2).
//
// A confirmed participant whose free hours fit no group of their track when groups are published (or anyone who
// confirms after publish: a late joiner) becomes Not placed. They get an email, and a page on their account
// (/account/choose-group), with every group OF THEIR OWN TRACK that still has a seat, each time written in their own
// zone. They pick one; the server checks the seat again inside a transaction and places them from that group's next
// session. Sessions of that group that started before count as not held for them (R2). With no pick after
// notPlaced.pickDays (3) the team gets a Needs you item: add to the closest group, ask for more hours, or offer the
// next cohort.
//
//   const np = createNotPlaced({ db, writeEvent, scheduler, ... })
//   np.start({ memberId, reason, actor? })      E20 (publish, T18) and E22 (late joiner, T14 and T15): Confirmed ->
//                                               NotPlaced, then the choice round (email or Ask me first item)
//   np.onPickDue({ key })                       the timer of E24a (T04 job runner): a stale key does nothing
//   np.callables                                bodies for index.js to wrap in onCall:
//     notPlacedChoices { cohortId }             the person's page: live choices in their zone, or where they stand
//     notPlacedPick { cohortId, groupId }       E24: the person picks (seat checked at write time)
//     notPlacedDecide { memberId, option, groupId?, overCapacity? }   the team: place, approve or decline a pick,
//                                               send held choices, ask for more hours, next cohort, not now
//
// Records (stage 1 shapes, shared/schemas/cohort.js):
//   members/{cohortId}_{uid}     status NotPlaced -> Placed, groupId (canMove on shared/logic participant, always)
//   groups/{groupId}             memberUids gains the person; capacity is the seat count (track groupMax by default)
//   sessions/{id}                read only: the next Scheduled session of a group is where the person starts
//   requests/notPlaced_{memberId} kind 'notPlaced', requesterUid = the person (so the rules let them read it), status:
//                                Submitted (choices sent, waiting for the pick, or a pick the team places by hand
//                                when auto.assignPick is Off), WaitingForTeam (Needs you), Effective (placed),
//                                Withdrawn (left or moved on). payload: round, choiceIds, sentAt, pickDueAt,
//                                pickedGroupId, fromSessionNumber, notHeldForThem, mode, why. version + 1 on every
//                                change, so an old timer never acts (keys.js isCurrent).
//   approvals/notPlaced_{memberId} the one Needs you item per person (I30), kind 'notPlaced', step: choiceEmail
//                                (Ask me first on the email), noSeat (no group of the track has a seat), noPick
//                                (E24a), pick (Ask me first on the assignment). state Waiting, Done, Declined, NotNow.
//   outbox/{dedupeKey}           the emails, created once (LOGIC 3.3 rule 4): notPlacedChoice, groupAnnounced,
//                                newGroupMember, moreHours. testMode is copied from the cohort; the mail sender sends
//                                a test mode message only to the team (T04, T22). Templates are T22's.
//   events/{id}                  one entry per change, through T02's writeEvent, in the same transaction.
//
// Automations (LOGIC 3.1): auto.notPlacedChoice (17) on the email, auto.assignPick (18) on the assignment. Automatic
// does it; Ask me first makes the Needs you item and waits; Off does nothing (the team sees the person in the Not
// placed list of Times and groups, T18, and places them by hand).
//
// Times: every time a person reads goes through shared/time.js in their zone, with the zone's name, and the group's own
// time beside it when the zones differ (LOGIC 3.3 rule 1). No date, zone or cohort id is written in this file.
//
// Nothing here talks to Google, Slack or a mail server: calendar and Slack are optional hooks (T20, T21) called after
// the commit with an idempotent key; the mail goes to the outbox.

// shared/ is copied into firebase/functions/shared/ by tools/bundle-shared.mjs (never edit the copy)
import { canMove, participant } from '../../shared/logic/index.js';
import { getSetting } from '../../shared/settings.js';
import { addDaysInZone, addDaysToDate, fitsBlocks, formatDateTime, formatForPerson, freeBlocks, isZone, localDate, zonedParts } from '../../shared/time.js';
import { dedupeKey, isCurrent, jobKey, nextVersion } from './keys.js';
import { testModeOn } from './jobs.js';
import { fullNameOf } from './names.js';
import { livePowers } from './team.js';

// ---------- names ----------

export const KIND = 'notPlaced';
export const JOB_PICK_DUE = 'notPlacedPickDue';
export const TEMPLATES = Object.freeze({
  choice: 'notPlacedChoice', // E23: the choice email (T22 "not placed")
  placed: 'groupAnnounced', // E20a: "Your group" (T22 "group announced")
  facilitator: 'newGroupMember', // E24: the group's facilitators are told (review facilitator F14)
  moreHours: 'moreHours', // E24a option: ask them for more free hours
});
// where the person picks (registered by the coordinator: INTEGRATION-T19.md)
export const CHOICE_PATH = '/account/choose-group';
// groups a person can still join: published, before or during their run (LOGIC 2.6)
export const OPEN_GROUP = Object.freeze(['Published', 'Running']);
// sessions still to come (LOGIC 2.7 instance states before the start)
export const UPCOMING = Object.freeze(['Scheduled']);
// the most choices one email lists; the page shows them all (R11: "2 or 3 or more")
export const EMAIL_MAX = 6;
// rounds where no choice went to the person: the team has it
const TEAM_HOLDS = Object.freeze(['choiceEmailHeld', 'choiceEmailOff', 'noSeat']);
// start() reasons that only ever begin a round: run again, they find it and do nothing
const ONCE_REASONS = new Set(['publish', 'lateJoiner']);
// a Firestore 'in' takes at most 30 values
const IN_MAX = 30;

export class NotPlacedError extends Error {
  // code: an HttpsError code for index.js; reason: a short word the page turns into words
  constructor(code, reason, message = reason) {
    super(message);
    this.name = 'NotPlacedError';
    this.code = code;
    this.reason = reason;
  }
}
const fail = (code, reason, message) => {
  throw new NotPlacedError(code, reason, message);
};

// ---------- small pure helpers ----------

// milliseconds from a number, a Date, a Firestore Timestamp, { seconds } or an ISO string with a zone; else NaN
export function ms(v) {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  if (v && typeof v.seconds === 'number') return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
  if (typeof v === 'string' && /(Z|[+-]\d\d:?\d\d)$/.test(v)) return Date.parse(v);
  return Number.NaN;
}
const iso = (t) => new Date(t).toISOString();

// The three modes, whichever way they are stored ('Automatic' | 'AskFirst' | 'Off', or the older lower case words)
export function normMode(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'automatic') return 'automatic';
  if (s === 'askfirst' || s === 'ask') return 'ask';
  if (s === 'off') return 'off';
  return null;
}
export const modeOf = (cohort, trackId, key) => normMode(getSetting(cohort, trackId, key)) ?? 'ask';

export const requestIdFor = (memberId) => `${KIND}_${memberId}`;
export const approvalIdFor = (memberId) => `${KIND}_${memberId}`;
export const memberIdOf = (cohortId, uid) => `${cohortId}_${uid}`;

// The seats a group has: its capacity, else the track's groupMax (LOGIC 5.4)
export function seatCount(group, cohort) {
  return Number.isInteger(group?.capacity) ? group.capacity : getSetting(cohort, group?.trackId, 'groupMax');
}
export const seatsLeft = (group, cohort) => seatCount(group, cohort) - (group?.memberUids?.length || 0);

const PLURAL = { mon: 'Mondays', tue: 'Tuesdays', wed: 'Wednesdays', thu: 'Thursdays', fri: 'Fridays', sat: 'Saturdays', sun: 'Sundays' };
const DAY_INDEX = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };

// The zone a person reads times in: their member record's zone, else the org's home zone (LOGIC 5.1). Never a guess.
export function zoneFor(member, homeZone) {
  if (isZone(member?.tz)) return member.tz;
  if (isZone(homeZone)) return homeZone;
  return null;
}

// The free blocks (UTC) of a person around one instant: their weekly slots in their own zone, for the week the instant
// falls in and the next (a late Sunday session runs into Monday)
function blocksAround(member, at) {
  const slots = Array.isArray(member?.availability) ? member.availability : [];
  if (!slots.length || !isZone(member?.tz)) return [];
  const p = zonedParts(at, member.tz);
  const monday = addDaysToDate(localDate(at, member.tz), -DAY_INDEX[p.weekday]);
  try {
    return freeBlocks(slots, member.tz, monday, 2);
  } catch {
    return [];
  }
}

// Minutes of [start, start + length) inside the person's free hours
export function overlapMinutes(member, startAt, minutes) {
  const s = ms(startAt);
  const e = s + minutes * 60000;
  let sum = 0;
  for (const b of blocksAround(member, s)) sum += Math.max(0, Math.min(e, b.end) - Math.max(s, b.start));
  return Math.round(sum / 60000);
}
export const fitsHours = (member, startAt, minutes) => fitsBlocks(blocksAround(member, ms(startAt)), ms(startAt), minutes);

// The sessions of one group still to come, first first
function upcomingOf(groupId, sessions, now) {
  return sessions
    .filter((s) => s.groupId === groupId && UPCOMING.includes(s.status) && ms(s.startsAt) > now)
    .sort((a, b) => ms(a.startsAt) - ms(b.startsAt) || a.number - b.number);
}

// Every group the person may pick (R11): same cohort and track, open, a seat free, a session still to come, not
// already theirs. Ranked: fits their free hours, then most of the session inside them, then most seats, then soonest.
// Each choice carries its times already written in the person's zone.
export function buildChoices({ member, cohort, groups, sessions, now, homeZone, max = 0 }) {
  const zone = zoneFor(member, homeZone);
  if (!zone) fail('failed-precondition', 'no-zone', 'the person has no zone and the org has no home zone');
  const out = [];
  for (const g of groups) {
    if (!g || g.cohortId !== member.cohortId || g.trackId !== member.trackId) continue;
    if (!OPEN_GROUP.includes(g.status)) continue;
    if ((g.memberUids || []).includes(member.uid)) continue;
    const left = seatsLeft(g, cohort);
    if (left <= 0) continue;
    const coming = upcomingOf(g.id, sessions, now);
    if (!coming.length) continue;
    const next = coming[0];
    const start = ms(next.startsAt);
    const minutes = next.durationMin ?? g.schedule?.durationMin ?? getSetting(cohort, g.trackId, 'sessionLengthMin');
    const groupZone = isZone(g.schedule?.tz) ? g.schedule.tz : zone;
    const p = zonedParts(start, zone);
    out.push({
      groupId: g.id,
      name: g.name,
      seatsLeft: left,
      fits: fitsHours(member, start, minutes),
      overlap: overlapMinutes(member, start, minutes),
      nextStartAt: iso(start),
      minutes,
      fromSessionNumber: next.number,
      sessionsLeft: new Set(coming.map((s) => s.number)).size,
      sessionCount: getSetting(cohort, g.trackId, 'sessionCount'),
      zone,
      groupZone,
      // "Tuesdays, 7:00 pm IST" and, when the group lives in another zone, its own time beside it
      when: `${PLURAL[p.weekday]}, ${formatForPerson(start, zone, groupZone)}`,
      firstSession: formatDateTime(start, zone),
    });
  }
  out.sort(
    (a, b) =>
      Number(b.fits) - Number(a.fits) ||
      b.overlap - a.overlap ||
      b.seatsLeft - a.seatsLeft ||
      ms(a.nextStartAt) - ms(b.nextStartAt) ||
      String(a.name).localeCompare(String(b.name)),
  );
  return max > 0 ? out.slice(0, max) : out;
}

// E24a "the closest group": the open same-track group with a seat whose next session lies most inside the person's
// free hours (the team then asks the person to confirm the time, DATA.md)
export const closestChoice = (choices) => choices?.[0] ?? null;

// What the person may see of a choice (no member lists, no uids beyond the group id)
const publicChoice = (c) => ({
  groupId: c.groupId,
  name: c.name,
  when: c.when,
  firstSession: c.firstSession,
  fits: c.fits,
  seatsLeft: c.seatsLeft,
  fromSessionNumber: c.fromSessionNumber,
  sessionsLeft: c.sessionsLeft,
  sessionCount: c.sessionCount,
});

// ---------- the service ----------

const SYSTEM = Object.freeze({ system: true });

export function createNotPlaced({
  db,
  writeEvent, // T02: writeEvent(tx, { cohortId, type, actor, object, before, after, reason }, { db })
  scheduler, // T04: { enqueue({ key, runAt, data }) }
  now = () => Date.now(),
  stamp = (t) => new Date(t), // what a time is stored as (firebase-admin turns a Date into a Timestamp)
  homeZoneOf = async (cohort) => cohort?.homeZone ?? null, // the org's home zone (LOGIC 1.1 Org.homeZone)
  actorFor = defaultActorFor, // who is calling: { uid, admin, powers }
  queueMail = defaultQueueMail, // (tx, mail): the outbox
  calendar = null, // T20, optional: { addGuest({ key, cohortId, groupId, uid, fromSessionNumber }) }
  slack = null, // T21, optional: { invite({ key, cohortId, groupId, uid }) }
  offerNextCohort = null, // T26, optional: ({ cohortId, memberId, uid, actor }) => the next cohort request
  log = console,
} = {}) {
  if (!db || typeof writeEvent !== 'function' || !scheduler || typeof scheduler.enqueue !== 'function') {
    throw new TypeError('createNotPlaced needs db, writeEvent and scheduler');
  }
  const ref = {
    cohort: (id) => db.collection('cohorts').doc(id),
    member: (id) => db.collection('members').doc(id),
    group: (id) => db.collection('groups').doc(id),
    request: (memberId) => db.collection('requests').doc(requestIdFor(memberId)),
    approval: (memberId) => db.collection('approvals').doc(approvalIdFor(memberId)),
  };
  const data = (snap) => (snap?.exists ? { id: snap.id, ...snap.data() } : null);

  async function readGroups(tx, cohortId, trackId) {
    const q = db.collection('groups').where('cohortId', '==', cohortId).where('trackId', '==', trackId);
    return (await tx.get(q)).docs.map(data);
  }
  async function readSessions(tx, cohortId, groupIds) {
    const out = [];
    for (let i = 0; i < groupIds.length; i += IN_MAX) {
      const q = db.collection('sessions').where('cohortId', '==', cohortId).where('groupId', 'in', groupIds.slice(i, i + IN_MAX));
      out.push(...(await tx.get(q)).docs.map(data));
    }
    return out;
  }
  // a member's zone from their member record in this cohort (facilitators are members too)
  async function readZones(tx, cohortId, uids) {
    const out = {};
    for (const uid of uids) out[uid] = data(await tx.get(ref.member(memberIdOf(cohortId, uid))))?.tz ?? null;
    return out;
  }
  // undefined fields are left out (Firestore refuses them)
  const event = (tx, cohortId, type, actor, object, before, after, reason) => {
    const input = { cohortId, type, actor: eventActor(actor), object, before, after, reason };
    for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k];
    return writeEvent(tx, input, { db });
  };

  // ----- the choice round (E20 Not placed side, E22, E23) -----

  // Read everything a round needs. Reads only: a transaction reads before it writes.
  async function readRound(tx, memberId) {
    const member = data(await tx.get(ref.member(memberId)));
    if (!member) fail('not-found', 'no-member');
    const cohort = data(await tx.get(ref.cohort(member.cohortId)));
    if (!cohort) fail('not-found', 'no-cohort');
    const request = data(await tx.get(ref.request(memberId)));
    const approval = data(await tx.get(ref.approval(memberId)));
    const groups = await readGroups(tx, member.cohortId, member.trackId);
    const sessions = groups.length ? await readSessions(tx, member.cohortId, groups.map((g) => g.id)) : [];
    const homeZone = await homeZoneOf(cohort);
    return { member, cohort, request, approval, groups, sessions, homeZone };
  }

  // Write one round: the choices (or none), the request, the email or the Needs you item, the timer.
  function writeRound(tx, ctx, { memberId, actor, reason, at }) {
    const { member, cohort, request, approval } = ctx;
    const choices = buildChoices({ ...ctx, now: at });
    const mode = modeOf(cohort, member.trackId, 'auto.notPlacedChoice');
    const version = nextVersion(request?.version);
    const round = (request?.payload?.round || 0) + 1;
    const zone = zoneFor(member, ctx.homeZone);
    const pickDays = getSetting(cohort, member.trackId, 'notPlaced.pickDays');
    const pickDueAt = addDaysInZone(at, pickDays, zone);
    const reqId = requestIdFor(memberId);

    let status;
    let why;
    let step = null;
    if (!choices.length) {
      status = 'WaitingForTeam';
      why = 'noSeat';
      step = 'noSeat';
    } else if (mode === 'automatic') {
      status = 'Submitted';
      why = 'choicesSent';
    } else if (mode === 'ask') {
      status = 'WaitingForTeam';
      why = 'choiceEmailHeld';
      step = 'choiceEmail';
    } else {
      status = 'Submitted';
      why = 'choiceEmailOff';
    }
    const sent = why === 'choicesSent';
    const payload = {
      round,
      choiceIds: choices.map((c) => c.groupId),
      mode,
      why,
      reason,
      sentAt: sent ? stamp(at) : null,
      pickDueAt: sent ? stamp(pickDueAt) : null,
      pickedGroupId: null,
    };
    const next = {
      cohortId: member.cohortId,
      kind: KIND,
      status,
      requesterUid: member.uid,
      memberId,
      payload,
      version,
      createdAt: request?.createdAt ?? stamp(at),
      updatedAt: stamp(at),
    };
    tx.set(ref.request(memberId), next);
    event(tx, member.cohortId, sent ? 'placement.choiceSent' : 'placement.choiceHeld', actor, `requests/${reqId}`, request ? { status: request.status, version: request.version } : null, { status, version, round, why, choices: payload.choiceIds });

    if (sent) {
      queueMail(tx, {
        db,
        dedupeKey: dedupeKey(TEMPLATES.choice, reqId, version),
        template: TEMPLATES.choice,
        cohortId: member.cohortId,
        toUid: member.uid,
        zone,
        testMode: testModeOn(cohort, 'auto.notPlacedChoice'),
        at: stamp(at),
        // facts, not finished text: T22 writes every time in the person's zone (INTEGRATION-T22 cohort-not-placed)
        data: {
          groups: choices.slice(0, EMAIL_MAX).map((c) => ({ name: c.name, facilitators: [], startAt: c.nextStartAt, sessionMinutes: c.minutes, groupZone: c.groupZone, pickPath: `${CHOICE_PATH}?cohort=${encodeURIComponent(member.cohortId)}&group=${encodeURIComponent(c.groupId)}`, fits: c.fits })),
          more: Math.max(0, choices.length - EMAIL_MAX),
          pickBy: iso(pickDueAt),
          choosePath: `${CHOICE_PATH}?cohort=${encodeURIComponent(member.cohortId)}`,
          hoursPath: `/account/confirm?cohort=${encodeURIComponent(member.cohortId)}`,
          trackId: member.trackId,
        },
      });
    }
    if (step) {
      writeApproval(tx, ctx, memberId, { step, at, version, choices, options: optionsFor(step, choices) });
    } else if (approval?.state === 'Waiting') {
      closeApproval(tx, memberId, approval, 'Done', at, 'superseded');
    }
    return { status, why, version, choices, pickDueAt: sent ? pickDueAt : null, mode };
  }

  async function armTimer(memberId, version, pickDueAt) {
    if (!pickDueAt) return null;
    const key = jobKey(requestIdFor(memberId), JOB_PICK_DUE, version);
    await scheduler.enqueue({ key, runAt: new Date(pickDueAt), data: { job: JOB_PICK_DUE, memberId, key } });
    return key;
  }

  // E20 (publish leaves them out) and E22 (late joiner): Confirmed -> NotPlaced, then a round. On a person already Not
  // placed (new seats, more free hours, the team asks again) it runs a new round.
  async function start({ memberId, reason = 'publish', actor = SYSTEM } = {}) {
    if (typeof memberId !== 'string' || !memberId) fail('invalid-argument', 'no-member');
    const at = now();
    const out = await db.runTransaction(async (tx) => {
      const ctx = await readRound(tx, memberId);
      const { member } = ctx;
      if (member.role !== 'participant') fail('failed-precondition', 'not-participant');
      if (member.status === 'Confirmed') {
        const c = { actor: { system: true }, event: 'publish', now: at };
        if (!canMove(participant, 'Confirmed', 'NotPlaced', c)) fail('failed-precondition', 'wrong-state');
        tx.set(ref.member(memberId), { status: 'NotPlaced', groupId: null, updatedAt: stamp(at) }, { merge: true });
        event(tx, member.cohortId, reason === 'lateJoiner' ? 'placement.lateJoiner' : 'placement.notPlaced', actor, `members/${memberId}`, { status: 'Confirmed' }, { status: 'NotPlaced' });
      } else if (member.status !== 'NotPlaced') {
        fail('failed-precondition', 'wrong-state');
      } else if (ONCE_REASONS.has(reason) && ctx.request?.kind === KIND) {
        // a retried publish or late joiner job: the round that is there stands, no second email (G19, M4)
        const r = ctx.request;
        return { already: true, status: r.status, why: r.payload?.why, version: r.version, mode: r.payload?.mode, choices: [], pickDueAt: ms(r.payload?.pickDueAt) };
      }
      return writeRound(tx, ctx, { memberId, actor, reason, at });
    });
    // arming again is safe: the timer's key holds the version, so the scheduler keeps one
    out.timer = await armTimer(memberId, out.version, out.pickDueAt);
    return out.already ? { ...summary(out), already: true } : summary(out);
  }

  // ----- E24a: no pick in time -----

  async function onPickDue({ key, memberId } = {}) {
    const id = memberId ?? null;
    if (!id || typeof key !== 'string') return { done: false, why: 'bad-job' };
    const at = now();
    return db.runTransaction(async (tx) => {
      const ctx = await readRound(tx, id);
      const { member, request } = ctx;
      if (!request || !isCurrent(key, request.version)) return { done: false, why: 'stale' };
      if (member.status !== 'NotPlaced' || request.status !== 'Submitted' || request.payload?.pickedGroupId) return { done: false, why: 'moved-on' };
      const choices = buildChoices({ ...ctx, now: at });
      const version = nextVersion(request.version);
      const { id: _drop, ...stored } = request;
      tx.set(ref.request(id), { ...stored, status: 'WaitingForTeam', version, payload: { ...request.payload, why: 'noPick' }, updatedAt: stamp(at) });
      writeApproval(tx, ctx, id, { step: 'noPick', at, version, choices, options: optionsFor('noPick', choices) });
      event(tx, member.cohortId, 'needsYou.add', SYSTEM, `requests/${requestIdFor(id)}`, { status: request.status }, { status: 'WaitingForTeam', step: 'noPick' });
      return { done: true, step: 'noPick', closest: closestChoice(choices)?.groupId ?? null };
    });
  }

  // ----- Needs you items -----

  function optionsFor(step, choices) {
    const closest = closestChoice(choices);
    if (step === 'choiceEmail') return [{ kind: 'sendChoices' }, { kind: 'place', groupId: closest?.groupId ?? null }];
    if (step === 'pick') return [{ kind: 'approvePick' }, { kind: 'declinePick' }];
    // noSeat and noPick: the three ways out of E24a (closest group only when one has a seat)
    const out = [];
    if (closest) out.push({ kind: 'place', groupId: closest.groupId });
    out.push({ kind: 'askMoreHours' }, { kind: 'nextCohort' });
    return out;
  }

  function writeApproval(tx, ctx, memberId, { step, at, version, choices, options, picked = null }) {
    const { member, approval } = ctx;
    tx.set(ref.approval(memberId), {
      cohortId: member.cohortId,
      kind: KIND,
      step,
      subject: { memberId, uid: member.uid, trackId: member.trackId, requestId: requestIdFor(memberId) },
      options,
      payload: { choices: choices.map(publicChoice), pickedGroupId: picked },
      state: 'Waiting',
      powerNeeded: 'groups',
      askAgainAt: null,
      version,
      lockedBy: null,
      lockedAt: null,
      createdAt: approval?.createdAt ?? stamp(at),
      updatedAt: stamp(at),
    });
  }
  function closeApproval(tx, memberId, approval, state, at, outcome) {
    tx.set(ref.approval(memberId), { state, outcome, updatedAt: stamp(at), lockedBy: null, lockedAt: null }, { merge: true });
  }

  // ----- the assignment (E24, and the team placing someone) -----

  async function readAssign(tx, memberId, groupId) {
    const ctx = await readRound(tx, memberId);
    const group = ctx.groups.find((g) => g.id === groupId) || data(await tx.get(ref.group(groupId)));
    const facZones = group ? await readZones(tx, ctx.member.cohortId, group.facilitatorUids || []) : {};
    // the facilitators' notice names the person (E24, cohort-facilitator-new-member needs memberName)
    const user = data(await tx.get(db.collection('users').doc(ctx.member.uid)));
    const memberName = fullNameOf(user, ctx.member);
    return { ...ctx, group, facZones, memberName };
  }

  // The checks every placement passes, by the person or the team. Returns the chosen group's choice.
  function checkPlace(ctx, { groupId, actor, overCapacity = false, at }) {
    const { member, group, cohort } = ctx;
    if (member.role !== 'participant') fail('failed-precondition', 'not-participant');
    if (member.status !== 'NotPlaced') fail('failed-precondition', 'wrong-state');
    if (!group || group.cohortId !== member.cohortId) fail('not-found', 'no-group');
    if (group.trackId !== member.trackId) fail('failed-precondition', 'other-track'); // R11: own track only
    if (!OPEN_GROUP.includes(group.status)) fail('failed-precondition', 'group-closed');
    const coming = upcomingOf(group.id, ctx.sessions, at);
    if (!coming.length) fail('failed-precondition', 'no-sessions-left');
    // I41: one seat over capacity only by a team decision, with a warning
    const room = seatsLeft(group, cohort) + (overCapacity && !actor.self ? 1 : 0);
    const seatFree = room > 0 && !(group.memberUids || []).includes(member.uid);
    const c = { actor, event: 'pick', now: at, seatFree };
    if (!seatFree) fail('failed-precondition', 'seat-gone');
    if (!canMove(participant, 'NotPlaced', 'Placed', c)) fail('permission-denied', 'not-permitted');
    // the pick must be a group the person was offered, by the same rules, now (a team placement may pick any)
    const choice = buildChoices({ ...ctx, now: at }).find((x) => x.groupId === group.id);
    if (actor.self && !choice) fail('failed-precondition', 'not-a-choice');
    return { coming, choice };
  }

  function writePlace(tx, ctx, { memberId, actor, at, how }) {
    const { member, group, cohort, request, approval, facZones } = ctx;
    const { coming } = checkPlace(ctx, { groupId: group.id, actor, overCapacity: ctx.overCapacity, at });
    const from = coming[0].number;
    // R2: sessions of this group before their first are not held for them
    const notHeldForThem = Array.from({ length: Math.max(0, from - 1) }, (_, i) => i + 1);
    const version = nextVersion(request?.version);
    const reqId = requestIdFor(memberId);
    const zone = zoneFor(member, ctx.homeZone);
    const groupZone = isZone(group.schedule?.tz) ? group.schedule.tz : zone;
    const start = ms(coming[0].startsAt);

    tx.set(ref.member(memberId), { status: 'Placed', groupId: group.id, updatedAt: stamp(at) }, { merge: true });
    tx.set(ref.group(group.id), { memberUids: [...(group.memberUids || []), member.uid], updatedAt: stamp(at) }, { merge: true });
    tx.set(ref.request(memberId), {
      cohortId: member.cohortId,
      kind: KIND,
      status: 'Effective',
      requesterUid: member.uid,
      memberId,
      payload: { ...(request?.payload || {}), pickedGroupId: group.id, fromSessionNumber: from, notHeldForThem, how },
      version,
      ...(actor.self ? {} : { decidedBy: actor.uid, decidedAt: stamp(at) }),
      createdAt: request?.createdAt ?? stamp(at),
      updatedAt: stamp(at),
    });
    if (approval?.state === 'Waiting') closeApproval(tx, memberId, approval, 'Done', at, how);
    event(tx, member.cohortId, actor.self ? 'placement.pick' : 'placement.team', actor, `members/${memberId}`, { status: 'NotPlaced', groupId: null }, { status: 'Placed', groupId: group.id, fromSessionNumber: from, notHeldForThem });

    // E20a to the person, in their zone; E24 notice to each facilitator, in theirs
    const mail = (template, toUid, z, extra) =>
      queueMail(tx, {
        db,
        dedupeKey: dedupeKey(template, reqId, version, toUid),
        template,
        cohortId: member.cohortId,
        toUid,
        zone: z,
        testMode: testModeOn(cohort, 'auto.notPlacedChoice'),
        at: stamp(at),
        // the G7 facts (instants, zones, paths): T22 writes the times in each reader's zone
        data: { groupName: group.name, firstStartAt: iso(start), fromSession: from, sessionMinutes, groupZone, groupPath: '/account/group', ...extra },
      });
    const sessionMinutes = coming[0].durationMin ?? group.schedule?.durationMin ?? getSetting(cohort, group.trackId, 'sessionLengthMin');
    mail(TEMPLATES.placed, member.uid, zone, { lateJoin: from > 1 });
    for (const fac of group.facilitatorUids || []) {
      const z = isZone(facZones[fac]) ? facZones[fac] : groupZone;
      mail(TEMPLATES.facilitator, fac, z, { memberUid: member.uid, memberName: ctx.memberName });
    }
    return { version, groupId: group.id, fromSessionNumber: from, notHeldForThem, firstSession: formatDateTime(start, zone) };
  }

  // After the commit: calendar guest from their first session (E24), Slack channel (E70). Idempotent keys; a failure is
  // logged for the team and never undoes the placement (the calendar sync job repairs it, T20).
  async function afterPlaced(member, placed) {
    const key = jobKey(requestIdFor(memberIdOf(member.cohortId, member.uid)), 'placementEffects', placed.version);
    const args = { key, cohortId: member.cohortId, groupId: placed.groupId, uid: member.uid, fromSessionNumber: placed.fromSessionNumber };
    for (const [name, fn] of [
      ['calendar', calendar?.addGuest],
      ['slack', slack?.invite],
    ]) {
      if (typeof fn !== 'function') continue;
      try {
        await fn(args);
      } catch (e) {
        log.warn?.(`[notplaced] ${name} after placement failed`, key, e?.message);
      }
    }
  }

  // The person picks (E24). auto.assignPick: Automatic places now; Ask me first holds the pick for the team; Off keeps
  // the pick on the request for the team to place by hand.
  async function pick({ uid, cohortId, groupId }) {
    if (typeof groupId !== 'string' || !groupId) fail('invalid-argument', 'no-group');
    const memberId = memberIdOf(cohortId, uid);
    const at = now();
    const actor = { self: true, uid, role: 'participant' };
    const out = await db.runTransaction(async (tx) => {
      const ctx = await readAssign(tx, memberId, groupId);
      if (ctx.member.uid !== uid) fail('permission-denied', 'not-yours');
      const { choice } = checkPlace(ctx, { groupId, actor, at });
      if (ctx.request?.status === 'WaitingForTeam' && ctx.request?.payload?.pickedGroupId) fail('failed-precondition', 'already-picked');
      // only after a round of choices went to them (not while the team holds the email, with the email Off, or when no
      // group had a seat). A late pick after E24a is still welcome: it closes the team's item.
      if (!ctx.request || ctx.request.status === 'Effective' || TEAM_HOLDS.includes(ctx.request.payload?.why)) {
        fail('failed-precondition', 'not-a-choice');
      }
      const mode = modeOf(ctx.cohort, ctx.member.trackId, 'auto.assignPick');
      if (mode === 'automatic') return { placed: writePlace(tx, ctx, { memberId, actor, at, how: 'pick' }) };
      // held: the request records the pick, the seat is checked again when the team places them
      const version = nextVersion(ctx.request?.version);
      const status = mode === 'ask' ? 'WaitingForTeam' : 'Submitted';
      tx.set(ref.request(memberId), {
        cohortId: ctx.member.cohortId,
        kind: KIND,
        status,
        requesterUid: uid,
        memberId,
        payload: { ...(ctx.request?.payload || {}), pickedGroupId: groupId, pickedAt: stamp(at), why: mode === 'ask' ? 'pickHeld' : 'pickOff' },
        version,
        createdAt: ctx.request?.createdAt ?? stamp(at),
        updatedAt: stamp(at),
      });
      if (mode === 'ask') {
        writeApproval(tx, ctx, memberId, { step: 'pick', at, version, choices: [choice], options: optionsFor('pick', [choice]), picked: groupId });
      }
      event(tx, ctx.member.cohortId, 'placement.pickHeld', actor, `requests/${requestIdFor(memberId)}`, { status: ctx.request?.status ?? null }, { status, pickedGroupId: groupId });
      return { held: { status, groupId, mode } };
    });
    if (out.placed) {
      await afterPlaced({ cohortId, uid }, out.placed);
      return { state: 'placed', groupId: out.placed.groupId, firstSession: out.placed.firstSession, fromSessionNumber: out.placed.fromSessionNumber };
    }
    return { state: 'waiting', groupId: out.held.groupId };
  }

  // The team decides. place: groups. Every Needs you answer: groups + approve (LOGIC 3.2, 4.3).
  async function decide({ auth, memberId, option, groupId = null, overCapacity = false }) {
    if (typeof memberId !== 'string' || !memberId) fail('invalid-argument', 'no-member');
    const at = now();
    // the cohort and person come from the record, never from splitting the id (uids and cohort ids may hold '_')
    const subject = data(await ref.member(memberId).get());
    if (!subject) fail('not-found', 'no-member');
    const cohortId = subject.cohortId;
    const who = await actorFor(db, auth, cohortId, now());
    if (!who) fail('permission-denied', 'not-team');
    const has = (p) => who.admin === true || (who.powers || []).includes(p);
    const needsApprove = option !== 'place';
    if (!has('groups') || (needsApprove && !has('approve'))) fail('permission-denied', 'not-team');
    // conflict(p, x): an operator never decides their own place (LOGIC 4.2; RULES-ATTACK C3)
    if (subject.uid === who.uid && who.admin !== true) fail('permission-denied', 'conflict');
    const actor = { uid: who.uid, admin: who.admin === true, powers: who.powers || [], role: who.admin ? 'admin' : 'operator', power: who.admin ? undefined : 'groups' };

    if (option === 'sendChoices') return start({ memberId, reason: 'team', actor }).then((r) => ({ option, ...r }));

    if (option === 'place' || option === 'approvePick') {
      const out = await db.runTransaction(async (tx) => {
        const first = await readRound(tx, memberId);
        const target = option === 'approvePick' ? first.request?.payload?.pickedGroupId : groupId;
        if (!target) fail('invalid-argument', 'no-group');
        const ctx = await readAssign(tx, memberId, target);
        ctx.overCapacity = overCapacity === true;
        return writePlace(tx, ctx, { memberId, actor, at, how: option === 'approvePick' ? 'pickApproved' : 'team' });
      });
      await afterPlaced(subject, out);
      return { option, state: 'placed', groupId: out.groupId, fromSessionNumber: out.fromSessionNumber };
    }

    if (option === 'declinePick') {
      // the pick is not kept; the person gets a fresh round of choices
      await db.runTransaction(async (tx) => {
        const ctx = await readRound(tx, memberId);
        if (ctx.request?.status !== 'WaitingForTeam' || !ctx.request?.payload?.pickedGroupId) fail('failed-precondition', 'no-pick');
        event(tx, ctx.member.cohortId, 'placement.pickDeclined', actor, `requests/${requestIdFor(memberId)}`, { pickedGroupId: ctx.request.payload.pickedGroupId }, { pickedGroupId: null });
      });
      return start({ memberId, reason: 'pickDeclined', actor }).then((r) => ({ option, ...r }));
    }

    if (option === 'askMoreHours' || option === 'notNow') {
      return db.runTransaction(async (tx) => {
        const ctx = await readRound(tx, memberId);
        const { member, cohort, approval } = ctx;
        if (member.status !== 'NotPlaced') fail('failed-precondition', 'wrong-state');
        if (approval?.state !== 'Waiting') fail('failed-precondition', 'nothing-waiting');
        if (option === 'notNow') {
          const days = getSetting(cohort, member.trackId, 'needsYou.snoozeDays');
          const again = at + days * 86400000;
          tx.set(ref.approval(memberId), { state: 'NotNow', askAgainAt: stamp(again), updatedAt: stamp(at) }, { merge: true });
          event(tx, member.cohortId, 'needsYou.notNow', actor, `approvals/${approvalIdFor(memberId)}`, { state: 'Waiting' }, { state: 'NotNow' });
          return { option, askAgainAt: iso(again) };
        }
        const zone = zoneFor(member, ctx.homeZone);
        queueMail(tx, {
          db,
          dedupeKey: dedupeKey(TEMPLATES.moreHours, requestIdFor(memberId), approval.version ?? 0),
          template: TEMPLATES.moreHours,
          cohortId: member.cohortId,
          toUid: member.uid,
          zone,
          testMode: testModeOn(cohort, 'auto.notPlacedChoice'),
          at: stamp(at),
          data: { hoursPath: `/account/confirm?cohort=${encodeURIComponent(member.cohortId)}`, link: `/account/confirm?cohort=${encodeURIComponent(member.cohortId)}` },
        });
        closeApproval(tx, memberId, approval, 'Done', at, 'askMoreHours');
        event(tx, member.cohortId, 'placement.askMoreHours', actor, `approvals/${approvalIdFor(memberId)}`, { state: 'Waiting' }, { state: 'Done' });
        return { option, sent: true };
      });
    }

    if (option === 'nextCohort') {
      if (typeof offerNextCohort !== 'function') fail('failed-precondition', 'not-wired');
      const uid = subject.uid;
      const offered = await offerNextCohort({ cohortId, memberId, uid, actor });
      await db.runTransaction(async (tx) => {
        const approval = data(await tx.get(ref.approval(memberId)));
        if (approval?.state === 'Waiting') closeApproval(tx, memberId, approval, 'Done', at, 'nextCohort');
        event(tx, cohortId, 'placement.nextCohortOffered', actor, `members/${memberId}`, null, { offered: true });
      });
      return { option, offered: offered ?? true };
    }
    fail('invalid-argument', 'bad-option');
  }

  // What the person's page shows (read only). Choices are worked out live, so a full group is never offered.
  async function choicesFor({ uid, cohortId }) {
    const memberId = memberIdOf(cohortId, uid);
    const at = now();
    return db.runTransaction(async (tx) => {
      const member = data(await tx.get(ref.member(memberId)));
      if (!member || member.uid !== uid || member.role !== 'participant') return { state: 'none' };
      if (member.status !== 'NotPlaced') return { state: member.groupId ? 'placed' : 'none', status: member.status };
      const ctx = await readRound(tx, memberId);
      const zone = zoneFor(member, ctx.homeZone);
      const req = ctx.request;
      const base = { zone, track: trackName(ctx.cohort, member.trackId) };
      if (req?.payload?.pickedGroupId && req.status !== 'Effective') return { ...base, state: 'waiting', pickedGroupId: req.payload.pickedGroupId };
      if (!req || TEAM_HOLDS.includes(req.payload?.why)) return { ...base, state: 'team' };
      const choices = buildChoices({ ...ctx, now: at }).map(publicChoice);
      if (!choices.length) return { ...base, state: 'team' };
      const due = ms(req.payload?.pickDueAt);
      return { ...base, state: 'choose', choices, pickBy: Number.isFinite(due) && due > at ? formatDateTime(due, zone) : null };
    });
  }

  // ----- callable bodies (index.js: onCall(..., (req) => np.callables.x(req)); map NotPlacedError to HttpsError) -----
  const signedIn = (req) => {
    const a = req?.auth;
    if (!a?.uid) fail('unauthenticated', 'sign-in');
    if (a.token?.email_verified !== true) fail('permission-denied', 'verify-email');
    return a;
  };
  const cohortArg = (d) => {
    const c = d?.cohortId;
    if (typeof c !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(c)) fail('invalid-argument', 'no-cohort');
    return c;
  };
  const callables = {
    notPlacedChoices: async (req) => choicesFor({ uid: signedIn(req).uid, cohortId: cohortArg(req.data) }),
    notPlacedPick: async (req) => pick({ uid: signedIn(req).uid, cohortId: cohortArg(req.data), groupId: req.data?.groupId }),
    notPlacedDecide: async (req) => {
      const auth = signedIn(req);
      const d = req.data || {};
      return decide({ auth, memberId: d.memberId, option: d.option, groupId: d.groupId ?? null, overCapacity: d.overCapacity === true });
    },
  };

  return { start, onPickDue, pick, decide, choicesFor, callables };
}

// ---------- defaults the coordinator may replace ----------

function trackName(cohort, trackId) {
  const t = Array.isArray(cohort?.tracks) ? cohort.tracks.find((x) => x?.id === trackId) : null;
  return t?.name ?? null;
}

// events.js actor: 'system', or { uid, role, power }
function eventActor(a) {
  if (!a || a.system) return 'system';
  const out = { uid: a.uid };
  if (a.role) out.role = a.role;
  if (a.power) out.power = a.power;
  return out;
}

// The outbox row of LOGIC 1.1 object 36, created once: a second create with the same key fails the transaction, so
// the same message about the same object version never goes twice (LOGIC 3.3 rule 4).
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

// Who is calling, for one cohort: admins (claim or staff role) and operators with their powers there (and '*').
// Replace with T10's helper when it lands; this reads the same staff/{uid} shape as the rules.
// An operator holds a power only with 2-step in this sign-in and before the cohort's accessEndsAt (team.js livePowers,
// LOGIC 4.2 has(p, power, c); G19, H6).
export async function defaultActorFor(db, auth, cohortId, at = Date.now()) {
  if (!auth?.uid) return null;
  // a verified email first, admins too (decisions.js resolveActor; RULES-ATTACK C1)
  if (auth.token?.email_verified !== true) return null;
  const staff = (await db.collection('staff').doc(auth.uid).get()).data?.() || null;
  if (auth.token?.admin === true || staff?.role === 'admin') return { uid: auth.uid, admin: true, powers: [] };
  if (staff?.role !== 'operator') return null;
  const cohort = (await db.collection('cohorts').doc(cohortId).get()).data?.() || null;
  return { uid: auth.uid, admin: false, powers: livePowers({ staff, auth, cohort, cohortId, now: at }) };
}

function summary(out) {
  return { status: out.status, why: out.why, version: out.version, mode: out.mode, choices: out.choices.map(publicChoice), timer: out.timer ?? null };
}
