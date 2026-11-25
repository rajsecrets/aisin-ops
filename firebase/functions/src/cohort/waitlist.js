// Ranked waitlist and automatic offers in week 1 (task T15; LOGIC 2.2, 2.3, E13 to E16, I19, I34; owner B9, R10).
//
// One waitlist per track: waitlists/{cohortId}_{trackId} (the list record: releasedAt, closedAt, pausedAt) with its
// entries in waitlists/{cohortId}_{trackId}/entries/{entryId} (rank 1 is first). Offers live in offers/{offerId}.
// Every rule comes from the shared tables (shared/logic waitlist and offer), every number and anchor from
// shared/settings.js getSetting, every time a person reads from shared/time.js in their own zone. Nothing here holds
// a date or a cohort id.
//
// What happens, in order:
//   1. A Waitlist decision email is sent (T12): addEntries() writes Waiting entries in the order the team ranked them.
//   2. A seat frees in the track (a decision offer declined or withdrawn, a participant leaves, places released at
//      waitlist.firstOfferAt): fillSeats() offers it to the lowest rank Waiting entry, while now < waitlist.lastOfferAt.
//      Automatic sends at once; Ask me first makes one Approval per track (Needs you); Off does nothing.
//   3. The offer expires at sentAt + waitlist.replyHours, with up to waitlist.offerReminders reminders (email and
//      push) at sentAt + 24 hours and expiresAt minus 6 hours. Declined, expired or withdrawn: the entry is Passed
//      and the next one is offered (auto.waitlistPassOn), still only before waitlist.lastOfferAt.
//   4. At waitlist.lastOfferAt (end of week 1) every Waiting entry is Closed with one short email (auto.waitlistClose).
//      An Offered entry keeps its offer until the offer ends; after that the seat stays empty.
//
// Places from unconfirmed decision offers are released only at waitlist.firstOfferAt and only after the sanity check
// G-W3 (confirmed share >= waitlist.sanityConfirmShare and bounces <= 10 percent); otherwise the release pauses and a
// lowConfirmRate Approval waits for the team. Until the release, an Expired decision offer still holds its seat.
//
// Seats in a track (I19): the track's own number when the setup gives one (track.overrides.seats or track.seats),
// otherwise the number of decision offers made in the track (one per Accepted person). Taken: participant records of
// the track that are not closed, plus every offer still Sent, plus Expired decision offers before the release.
//
// The offer link only identifies the offer. openOffer() acts only for the offer's own person, signed in (I34).
//
// Everything that touches the outside goes through deps, so the tests run on fakes:
//   db          Firestore (Admin SDK) or a fake with the same calls
//   now()       the clock, milliseconds
//   writeEvent  (tx, { cohortId, type, actor, object, before, after, reason }, { db }), T02's helper (the raw one or
//               writeEventWith(db)); one event per state change. Entries are logged as waitlistEntries/{c}_{t}_{id}.
//   jobs        { schedule({ key, at, name, payload }), cancel(key) }, T04's runner (unique keys, so idempotent)
//   notify      (message) queues one email (plus push when message.push) through T04 and T22; message.dedupeKey is
//               unique per email, and test mode (emails to the team only) is the runner's job
//   people      { get(uid) -> { name, email, tz } }
//   actorFor    (auth, cohortId) -> { uid, admin, powers } (T10); the default reads staff/{uid} and gives an operator
//               no power without 2-step or after the cohort's accessEndsAt (team.js livePowers, LOGIC 4.2)
//   homeZone    the org home zone (string) or (cohort) => zone; cohort.homeZone wins
//   links       { offer(offerId), nextCohort(cohort) } absolute URLs for the emails

import { actorMatches, check, offer as offerTable, waitlist as waitlistTable } from '../../shared/logic/index.js';
import { MEMBER } from '../../shared/schemas/cohort-limits.js';
import { getSetting } from '../../shared/settings.js';
import { livePowers } from './team.js';
import {
  addDaysInZone,
  addDaysToDate,
  atLocalTime,
  deadlineFor,
  formatDateTime,
  isZone,
  localDate,
  offerExpiresAt,
  waitlistReminders,
  zonedParts,
  zonedToInstant,
} from '../../shared/time.js';

const HOUR = 60 * 60 * 1000;
const BOUNCE_LIMIT = 10; // percent, G-W3 (LOGIC E13); not a setting in 5.3
const SYSTEM = Object.freeze({ system: true });
const CLOSED_MEMBER = new Set(MEMBER.closedStatuses);

export class WaitlistError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // 'permission-denied' | 'not-found' | 'failed-precondition' | 'invalid-argument'
  }
}
const fail = (code, message) => {
  throw new WaitlistError(code, message);
};

// ---------- pure helpers (exported for the tests and the screen) ----------

// Milliseconds from a Firestore Timestamp, a Date, a number or an ISO string; null when it is none of those
export function toMs(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'string') {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

// The three modes as the shared guards read them: 'automatic', 'ask', 'off' (stored as Automatic, AskFirst, Off)
export function normMode(v) {
  const m = String(v ?? '').toLowerCase();
  if (m === 'automatic') return 'automatic';
  if (m === 'askfirst' || m === 'ask') return 'ask';
  return 'off'; // anything unknown fails closed
}

const WEEKDAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

// An anchor setting (LOGIC 5.3) as an instant: a fixed ISO instant, or { from, days, at?, weekday? } from another
// anchor, days counted on the wall clock of the home zone. null while any anchor up the chain is not set yet.
export function resolveAnchor(cohort, trackId, key, zone, depth = 0) {
  if (depth > 10) return null; // a loop in the settings never resolves
  const v = getSetting(cohort, trackId, key);
  if (v == null) return null;
  // an instant must say its zone (Z or an offset): "2026-12-22T23:59" alone is refused, not read as UTC (G19, L2)
  if (typeof v === 'string') return /(Z|[+-]\d\d:?\d\d)$/.test(v) ? toMs(v) : null;
  const base = resolveAnchor(cohort, trackId, v.from, zone, depth + 1);
  if (base == null) return null;
  const days = Number.isInteger(v.days) ? v.days : 0;
  if (!v.at && !v.weekday) return addDaysInZone(base, days, zone);
  let date = addDaysToDate(localDate(base, zone), days);
  if (v.weekday && Object.hasOwn(WEEKDAY_INDEX, v.weekday)) {
    const want = WEEKDAY_INDEX[v.weekday];
    while (new Date(`${date}T00:00:00Z`).getUTCDay() !== want) date = addDaysToDate(date, 1);
  }
  if (v.at) return atLocalTime(date, v.at, zone);
  const p = zonedParts(base, zone);
  const [y, m, d] = date.split('-').map(Number);
  return zonedToInstant({ year: y, month: m, day: d, hour: p.hour, minute: p.minute }, zone);
}

// The waitlist numbers for one track
export function windowsFor(cohort, trackId, zone) {
  return {
    firstOfferAt: resolveAnchor(cohort, trackId, 'waitlist.firstOfferAt', zone),
    lastOfferAt: resolveAnchor(cohort, trackId, 'waitlist.lastOfferAt', zone),
    replyHours: getSetting(cohort, trackId, 'waitlist.replyHours'),
    reminders: getSetting(cohort, trackId, 'waitlist.offerReminders'),
    sanityShare: getSetting(cohort, trackId, 'waitlist.sanityConfirmShare'),
  };
}

export function trackOf(cohort, trackId) {
  const tracks = cohort?.tracks;
  if (Array.isArray(tracks)) return tracks.find((t) => t && t.id === trackId) || null;
  if (tracks && typeof tracks === 'object' && Object.hasOwn(tracks, trackId)) return { id: trackId, ...tracks[trackId] };
  return null;
}

export function trackIds(cohort) {
  const tracks = cohort?.tracks;
  const list = Array.isArray(tracks) ? tracks : tracks && typeof tracks === 'object' ? Object.entries(tracks).map(([id, t]) => ({ id, ...t })) : [];
  return list.filter((t) => t && t.id && t.active !== false && t.on !== false).map((t) => t.id);
}

// I19: seats in the track, how many are taken, how many are free
export function seatPlan({ track, offers, members, released }) {
  const explicit = [track?.overrides?.seats, track?.seats].find((n) => Number.isInteger(n) && n >= 0);
  const decision = offers.filter((o) => o.kind === 'decision');
  const capacity = explicit ?? decision.length;
  const active = members.filter((m) => m.role === 'participant' && !CLOSED_MEMBER.has(m.status)).length;
  const sent = offers.filter((o) => o.state === 'Sent').length;
  const held = released ? 0 : decision.filter((o) => o.state === 'Expired').length;
  const taken = active + sent + held;
  return { capacity, taken, free: Math.max(0, capacity - taken) };
}

// The next Waiting entries by rank. An entry is offered once automatically (LOGIC 2.3 "Impossible"); a team
// approval may offer an entry that was put back.
export function pickNext(entries, { allowRepeat = false, exclude = new Set() } = {}) {
  return entries
    .filter((e) => e.state === 'Waiting' && !exclude.has(e.personId) && (allowRepeat || !(e.offeredCount > 0)))
    .sort((a, b) => a.rank - b.rank || String(a.id).localeCompare(String(b.id)));
}

// A new order for the Waiting entries. order must hold every Waiting entry id once. The Waiting entries take the
// rank numbers they held between them, in the new order, so entries in other states keep their own ranks.
export function reorderPlan(entries, order) {
  const waiting = entries.filter((e) => e.state === 'Waiting').sort((a, b) => a.rank - b.rank);
  const ids = new Set(waiting.map((e) => e.id));
  if (!Array.isArray(order) || order.length !== ids.size || new Set(order).size !== order.length || !order.every((id) => ids.has(id))) {
    return null;
  }
  const slots = waiting.map((e) => e.rank);
  const byId = new Map(waiting.map((e) => [e.id, e]));
  return order.map((id, i) => ({ id, from: byId.get(id).rank, to: slots[i] })).filter((c) => c.from !== c.to);
}

// G-W3: confirmed share of the decision offers and the bounce share, in percent
export function sanityCheck(offers, minShare) {
  const decision = offers.filter((o) => o.kind === 'decision' && o.state !== 'Withdrawn');
  if (!decision.length) return { ok: true, confirmedShare: 100, bounceShare: 0 };
  const confirmedShare = Math.round((100 * decision.filter((o) => o.state === 'Confirmed').length) / decision.length);
  const bounceShare = Math.round((100 * decision.filter((o) => o.bounced === true).length) / decision.length);
  return { ok: confirmedShare >= minShare && bounceShare <= BOUNCE_LIMIT, confirmedShare, bounceShare };
}

// The offer card a person sees on their account, every time in their zone (LOGIC 2.2, participant G35)
export function offerCard(offer, zone) {
  const expiresAt = toMs(offer.expiresAt);
  const card = { id: offer.id, kind: offer.kind, state: offer.state, cohortId: offer.cohortId, trackId: offer.trackId };
  if (expiresAt != null) card.deadline = deadlineFor(expiresAt, zone);
  if (offer.state === 'Sent') card.line = `Confirm your place by ${card.deadline.text}.`;
  else if (offer.state === 'Expired') card.line = `This offer ended at ${card.deadline.text}.`;
  else if (offer.state === 'Confirmed') card.line = 'You have confirmed your place.';
  else if (offer.state === 'Declined') card.line = 'You declined this place.';
  else if (offer.state === 'Withdrawn') card.line = 'This offer was withdrawn.';
  return card;
}

export const OTHER_PERSON = 'This link belongs to someone else. Sign in with the email it was sent to.';

// I34: the offer's own person, signed in. Returns null when allowed, or the refusal.
export function offerAccess(offer, auth) {
  if (!auth?.uid) return { code: 'unauthenticated', message: 'Sign in with the email this offer was sent to.' };
  if (auth.uid !== offer.personId) return { code: 'other-person', message: OTHER_PERSON };
  return null;
}

// Unique keys for jobs, emails and offers (T02's keys.js can replace this one line)
export const key = (...parts) => parts.map((p) => String(p).replace(/[^A-Za-z0-9_-]/g, '-')).join(':');
export const listId = (cohortId, trackId) => `${cohortId}_${trackId}`;
// approvals/{kind}_{subject} (shared/schemas approvalDoc), the subject being the list
export const approvalIdFor = (kind, cohortId, trackId) => `${kind}_${listId(cohortId, trackId)}`;
export const offerIdFor = (entryId, n) => `wl_${entryId}_${n}`;

// ---------- the service ----------

export function createWaitlist(deps) {
  const { db } = deps;
  if (!db) throw new Error('createWaitlist: db is required');
  const now = deps.now || (() => Date.now());
  const rawWriteEvent = deps.writeEvent || (() => fail('failed-precondition', 'writeEvent is not wired'));
  // every event names its cohort and goes with the db events.js needs (G19, H7)
  const writeEvent = (tx, cohortId, input) => rawWriteEvent(tx, { cohortId, ...input }, { db });
  const entryObj = (c, t, id) => `waitlistEntries/${listId(c, t)}_${id}`;
  const jobs = deps.jobs || { schedule: async () => {}, cancel: async () => {} };
  const notify = deps.notify || (async () => {});
  const people = deps.people || { get: async () => null };
  const links = deps.links || {};

  const zoneOf = (cohort) => {
    const z = cohort?.homeZone || (typeof deps.homeZone === 'function' ? deps.homeZone(cohort) : deps.homeZone);
    return isZone(z) ? z : null;
  };

  const actorFor =
    deps.actorFor ||
    (async (auth, cohortId) => {
      if (!auth?.uid || auth.token?.email_verified !== true) return null;
      if (auth.token?.admin === true) return { uid: auth.uid, admin: true, powers: [] };
      const s = await db.doc(`staff/${auth.uid}`).get();
      const staff = s.exists ? s.data() : null;
      if (staff?.role === 'admin') return { uid: auth.uid, admin: true, powers: [] };
      if (staff?.role === 'operator') {
        const c = await db.doc(`cohorts/${cohortId}`).get();
        const cohort = c.exists ? c.data() : null;
        return { uid: auth.uid, admin: false, powers: livePowers({ staff, auth, cohort, cohortId, now: now() }) };
      }
      return { uid: auth.uid, admin: false, powers: [] };
    });

  const eventActor = (a) => (a?.system ? 'system' : { uid: a.uid, role: a.admin ? 'admin' : 'operator' });

  // refs
  const cohortRef = (c) => db.doc(`cohorts/${c}`);
  const listRef = (c, t) => db.doc(`waitlists/${listId(c, t)}`);
  const entryRef = (c, t, id) => db.doc(`waitlists/${listId(c, t)}/entries/${id}`);
  const offerRef = (id) => db.doc(`offers/${id}`);
  const approvalRef = (id) => db.doc(`approvals/${id}`);
  const entriesQuery = (c, t) => db.collection(`waitlists/${listId(c, t)}/entries`);
  const offersQuery = (c, t) => db.collection('offers').where('cohortId', '==', c).where('trackId', '==', t);
  const membersQuery = (c, t) => db.collection('members').where('cohortId', '==', c).where('trackId', '==', t);
  const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const one = (snap) => (snap.exists ? { id: snap.id, ...snap.data() } : null);

  // Everything one track decision needs, read at the start of a transaction (reads before writes)
  async function readTrack(tx, c, t) {
    const [cohort, list, entries, offers, members] = await Promise.all([
      tx.get(cohortRef(c)).then(one),
      tx.get(listRef(c, t)).then(one),
      tx.get(entriesQuery(c, t)).then(rows),
      tx.get(offersQuery(c, t)).then(rows),
      tx.get(membersQuery(c, t)).then(rows),
    ]);
    return { cohort, list, entries, offers, members };
  }

  async function team(auth, cohortId, who) {
    const a = await actorFor(auth, cohortId);
    if (!a || !actorMatches(who, a)) fail('permission-denied', 'You do not have the power to do this in this cohort.');
    return a;
  }

  const ensureList = (tx, c, t, list, patch) =>
    tx.set(listRef(c, t), { cohortId: c, trackId: t, ...(list ? {} : { createdAt: new Date(now()) }), ...patch, updatedAt: new Date(now()) }, { merge: true });

  // Ask me first: one Waiting Approval per subject and kind (I30)
  async function upsertApproval(tx, id, existing, body) {
    if (existing?.state === 'Waiting') {
      tx.set(approvalRef(id), { ...body, version: (existing.version || 1) + 1, updatedAt: new Date(now()) }, { merge: true });
      return false;
    }
    tx.set(approvalRef(id), { ...body, state: 'Waiting', version: 1, createdAt: new Date(now()), updatedAt: new Date(now()) });
    return true;
  }

  // ----- 1. entries from the decision batch (T12) -----

  // Inside the caller's transaction, after its reads: items in the team's rank order, appended after maxRank.
  // Entry id = the application id, so a repeated batch writes nothing new.
  function addEntriesTx(tx, { cohortId, trackId, items, maxRank = 0, existingIds = new Set(), actor = SYSTEM }) {
    let rank = maxRank;
    const added = [];
    for (const it of items) {
      if (!it?.applicationId || !it?.personId || existingIds.has(it.applicationId)) continue;
      if (!check(waitlistTable, null, 'Waiting', { event: 'decisionSent', actor }).ok) fail('permission-denied', 'Only the server adds waitlist entries.');
      rank += 1;
      const doc = { applicationId: it.applicationId, personId: it.personId, cohortId, trackId, rank, state: 'Waiting', offeredCount: 0, lastOfferId: null, createdAt: new Date(now()), updatedAt: new Date(now()) };
      tx.set(entryRef(cohortId, trackId, it.applicationId), doc);
      writeEvent(tx, cohortId, { type: 'waitlist.add', actor: 'system', object: entryObj(cohortId, trackId, it.applicationId), before: null, after: { state: 'Waiting', rank } });
      added.push(it.applicationId);
    }
    return added;
  }

  async function addEntries({ cohortId, trackId, items }) {
    return db.runTransaction(async (tx) => {
      const entries = await tx.get(entriesQuery(cohortId, trackId)).then(rows);
      const list = await tx.get(listRef(cohortId, trackId)).then(one);
      const maxRank = entries.reduce((m, e) => Math.max(m, e.rank || 0), 0);
      const added = addEntriesTx(tx, { cohortId, trackId, items, maxRank, existingIds: new Set(entries.map((e) => e.id)) });
      if (added.length) ensureList(tx, cohortId, trackId, list, {});
      return { added: added.length };
    });
  }

  // ----- 2. offering free seats -----

  // modeKey: auto.waitlistOffer (a place freed, the release) or auto.waitlistPassOn (a waitlist offer ended).
  // approver: the team actor approving an Ask me first item; then the mode is not read again.
  async function fillSeats({ cohortId, trackId, cause = 'seatFree', modeKey = 'auto.waitlistOffer', freedBy = null, approver = null, approvalId = null }) {
    const result = await db.runTransaction(async (tx) => {
      const s = await readTrack(tx, cohortId, trackId);
      const approval = approvalId ? await tx.get(approvalRef(approvalId)).then(one) : null;
      const pendingId = approvalIdFor('waitlistOffer', cohortId, trackId);
      const pending = approvalId ? approval : await tx.get(approvalRef(pendingId)).then(one);
      if (!s.cohort) return { sent: [], reason: 'no-cohort' };
      const zone = zoneOf(s.cohort);
      if (!zone) return { sent: [], reason: 'no-home-zone' };
      const w = windowsFor(s.cohort, trackId, zone);
      const t = now();
      if (w.lastOfferAt == null || t >= w.lastOfferAt) return { sent: [], reason: 'week1-over' };
      const seats = seatPlan({ track: trackOf(s.cohort, trackId), offers: s.offers, members: s.members, released: !!s.list?.releasedAt });
      if (seats.free <= 0) return { sent: [], reason: 'no-seat', seats };
      const mode = approver ? 'automatic' : normMode(getSetting(s.cohort, trackId, modeKey));
      if (mode === 'off') return { sent: [], reason: 'off', seats };
      const exclude = new Set([
        ...s.members.filter((m) => !CLOSED_MEMBER.has(m.status)).map((m) => m.uid || m.personId),
        ...s.offers.filter((o) => o.state === 'Sent' || o.state === 'Confirmed').map((o) => o.personId),
      ]);
      const next = pickNext(s.entries, { allowRepeat: !!approver, exclude }).slice(0, seats.free);
      if (!next.length) return { sent: [], reason: 'list-empty', seats };

      if (mode === 'ask') {
        const created = await upsertApproval(tx, pendingId, pending, {
          kind: 'waitlistOffer',
          cohortId,
          trackId,
          subject: `waitlists/${listId(cohortId, trackId)}`,
          payload: { seats: next.length, entryIds: next.map((e) => e.id), cause, freedBy },
          powerNeeded: ['decide', 'approve'],
        });
        if (created) writeEvent(tx, cohortId, { type: 'needsYou.add', actor: 'system', object: `approvals/${pendingId}`, before: null, after: { kind: 'waitlistOffer', seats: next.length }, reason: cause });
        return { sent: [], asked: next.length, approvalId: pendingId, seats };
      }

      const actor = approver || SYSTEM;
      const sent = [];
      for (const e of next) {
        const wCtx = { event: 'seatFree', actor, now: t, lastOfferAt: w.lastOfferAt, seatFree: true, isLowestRank: true, mode };
        const oCtx = { event: 'send', actor: SYSTEM, kind: 'waitlist', now: t, lastOfferAt: w.lastOfferAt, seatFree: true };
        const okW = check(waitlistTable, 'Waiting', 'Offered', wCtx);
        const okO = check(offerTable, null, 'Sent', oCtx);
        if (!okW.ok || !okO.ok) continue;
        const n = (e.offeredCount || 0) + 1;
        const id = offerIdFor(e.id, n);
        const expiresAt = offerExpiresAt({ kind: 'waitlist', sentAt: t, replyHours: w.replyHours });
        const reminders = waitlistReminders({ sentAt: t, expiresAt, count: w.reminders });
        tx.create(offerRef(id), {
          personId: e.personId,
          cohortId,
          trackId,
          kind: 'waitlist',
          entryId: e.id,
          applicationId: e.applicationId || e.id,
          sentAt: new Date(t),
          expiresAt: new Date(expiresAt),
          reminderAts: reminders.map((r) => new Date(r)),
          remindersSent: [],
          state: 'Sent',
          freedBy,
          createdAt: new Date(t),
          updatedAt: new Date(t),
        });
        tx.update(entryRef(cohortId, trackId, e.id), { state: 'Offered', lastOfferId: id, offeredCount: n, updatedAt: new Date(t) });
        writeEvent(tx, cohortId, { type: 'offer.send', actor: eventActor(actor), object: `offers/${id}`, before: null, after: { state: 'Sent', kind: 'waitlist', expiresAt: new Date(expiresAt).toISOString() }, reason: cause });
        writeEvent(tx, cohortId, { type: 'waitlist.offer', actor: eventActor(actor), object: entryObj(cohortId, trackId, e.id), before: { state: 'Waiting' }, after: { state: 'Offered', offerId: id } });
        sent.push({ offerId: id, personId: e.personId, expiresAt, reminders });
      }
      if (approvalId && approval) {
        tx.set(approvalRef(approvalId), { state: 'Done', decidedBy: approver.uid, decidedAt: new Date(t), updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, cohortId, { type: 'needsYou.done', actor: eventActor(approver), object: `approvals/${approvalId}`, before: { state: 'Waiting' }, after: { state: 'Done' } });
      }
      return { sent, seats, cohort: s.cohort };
    });
    for (const o of result.sent) await afterSend(o, result.cohort, trackId);
    delete result.cohort;
    return result;
  }

  async function afterSend(o, cohort, trackId) {
    await jobs.schedule({ key: key('waitlist.expire', o.offerId), at: o.expiresAt, name: 'waitlistExpire', payload: { offerId: o.offerId } });
    for (const [i, at] of o.reminders.entries()) {
      await jobs.schedule({ key: key('waitlist.remind', o.offerId, i + 1), at, name: 'waitlistRemind', payload: { offerId: o.offerId, n: i + 1 } });
    }
    await mail('cohort.offer', o.personId, cohort, trackId, { offerId: o.offerId, expiresAt: o.expiresAt, push: true, dedupeKey: key('offer.send', o.offerId) });
  }

  // One email in the recipient's zone (R14). The deadline goes in as the instant and the text in their zone.
  async function mail(template, uid, cohort, trackId, { offerId, expiresAt, push = false, dedupeKey, extra = {} }) {
    const p = (await people.get(uid)) || {};
    const zone = isZone(p.tz) ? p.tz : zoneOf(cohort);
    const track = trackOf(cohort, trackId);
    const data = { name: p.name || '', cohortName: cohort?.name || '', trackName: track?.name || '', ...extra };
    // facts, not finished text: T22 writes the deadline in the person's zone (INTEGRATION-T22 "Caller changes")
    if (expiresAt != null) data.expiresAt = new Date(expiresAt).toISOString();
    if (offerId) data.confirmPath = `/account/confirm?offer=${encodeURIComponent(offerId)}`;
    if (offerId && links.offer) data.link = links.offer(offerId);
    if (template === 'cohort.waitlistClosed' && links.nextCohort) data.nextCohortLink = links.nextCohort(cohort);
    await notify({ template, toUid: uid, to: p.email || null, zone, cohortId: cohort?.id || null, data, push, dedupeKey });
  }

  // ----- 3. an offer ends -----

  // At expiresAt (job) or from the sweep. Decision offers expire here too when the release asks; they free no seat
  // until the release.
  async function expireOffer({ offerId }) {
    const r = await db.runTransaction(async (tx) => {
      const o = await tx.get(offerRef(offerId)).then(one);
      if (!o) return { reason: 'not-found' };
      const entry = o.kind === 'waitlist' && o.entryId ? await tx.get(entryRef(o.cohortId, o.trackId, o.entryId)).then(one) : null;
      const t = now();
      if (o.state !== 'Sent') return { reason: 'not-sent' };
      const c = check(offerTable, 'Sent', 'Expired', { event: 'expiresAt', actor: SYSTEM, now: t, expiresAt: toMs(o.expiresAt) });
      if (!c.ok) return { reason: 'not-yet' };
      tx.update(offerRef(offerId), { state: 'Expired', endedAt: new Date(t), updatedAt: new Date(t) });
      writeEvent(tx, o.cohortId, { type: 'offer.expire', actor: 'system', object: `offers/${offerId}`, before: { state: 'Sent' }, after: { state: 'Expired' } });
      passEntry(tx, o, entry, t, SYSTEM);
      return { ended: o };
    });
    if (!r.ended) return r;
    await cancelJobs(r.ended);
    if (r.ended.kind === 'waitlist') {
      const fill = await fillSeats({ cohortId: r.ended.cohortId, trackId: r.ended.trackId, cause: 'passOn', modeKey: 'auto.waitlistPassOn', freedBy: offerId });
      return { state: 'Expired', fill };
    }
    return { state: 'Expired' };
  }

  function passEntry(tx, o, entry, t, actor) {
    if (!entry || entry.state !== 'Offered' || entry.lastOfferId !== o.id) return;
    if (!check(waitlistTable, 'Offered', 'Passed', { event: 'offerEnded', actor: SYSTEM }).ok) return;
    tx.update(entryRef(o.cohortId, o.trackId, entry.id), { state: 'Passed', updatedAt: new Date(t) });
    writeEvent(tx, o.cohortId, { type: 'waitlist.pass', actor: eventActor(actor), object: entryObj(o.cohortId, o.trackId, entry.id), before: { state: 'Offered' }, after: { state: 'Passed' } });
  }

  async function cancelJobs(o) {
    await jobs.cancel(key('waitlist.expire', o.id));
    for (let i = 1; i <= 3; i++) await jobs.cancel(key('waitlist.remind', o.id, i));
  }

  // Declined (the person, after the 10 second Undo, T14 and T16) or Withdrawn (the team, with a reason). The seat
  // goes on at once: a waitlist offer passes on (auto.waitlistPassOn); a decision place is offered (auto.waitlistOffer).
  async function endOffer({ offerId, to, actor, reason }) {
    if (to !== 'Declined' && to !== 'Withdrawn') fail('invalid-argument', 'An offer ends as Declined or Withdrawn here.');
    const r = await db.runTransaction(async (tx) => {
      const o = await tx.get(offerRef(offerId)).then(one);
      if (!o) fail('not-found', 'No such offer.');
      const entry = o.kind === 'waitlist' && o.entryId ? await tx.get(entryRef(o.cohortId, o.trackId, o.entryId)).then(one) : null;
      const t = now();
      const ctx = { event: to === 'Declined' ? 'decline' : 'withdraw', actor, now: t, expiresAt: toMs(o.expiresAt), reason };
      const c = check(offerTable, o.state, to, ctx);
      if (!c.ok) {
        if (c.reason === 'not-permitted') fail('permission-denied', 'You cannot change this offer.');
        if (o.state !== 'Sent') fail('failed-precondition', 'This offer has already ended.');
        if (c.reason === 'guard:reason') fail('invalid-argument', 'Give a reason.');
        fail('failed-precondition', 'This offer has ended.');
      }
      tx.update(offerRef(offerId), { state: to, endedAt: new Date(t), updatedAt: new Date(t), ...(reason ? { reason } : {}) });
      writeEvent(tx, o.cohortId, { type: to === 'Declined' ? 'offer.decline' : 'offer.withdraw', actor: actor.self ? { uid: o.personId, role: 'participant' } : eventActor(actor), object: `offers/${offerId}`, before: { state: 'Sent' }, after: { state: to }, reason: reason || undefined });
      passEntry(tx, o, entry, t, actor.self ? SYSTEM : actor);
      return { ended: o };
    });
    const o = r.ended;
    await cancelJobs(o);
    if (to === 'Withdrawn') {
      const cohort = await cohortRef(o.cohortId).get().then(one);
      await mail('cohort.offerWithdrawn', o.personId, cohort, o.trackId, { dedupeKey: key('offer.withdraw', offerId) });
    }
    if (o.kind === 'rollover') return { state: to };
    const fill = await fillSeats({
      cohortId: o.cohortId,
      trackId: o.trackId,
      cause: o.kind === 'waitlist' ? 'passOn' : 'declined',
      modeKey: o.kind === 'waitlist' ? 'auto.waitlistPassOn' : 'auto.waitlistOffer',
      freedBy: offerId,
    });
    return { state: to, fill };
  }

  // A participant left or was removed (T14, T24): the seat goes to the waitlist while now < waitlist.lastOfferAt
  const seatFreed = ({ cohortId, trackId, freedBy }) => fillSeats({ cohortId, trackId, cause: 'seatFree', modeKey: 'auto.waitlistOffer', freedBy });

  // T14's confirm transaction: call prepareJoined(tx, offer) with its reads, then the returned function after its
  // writes. A waitlist entry moves Offered to Joined; other kinds do nothing.
  async function prepareJoined(tx, o) {
    const entry = o.kind === 'waitlist' && o.entryId ? await tx.get(entryRef(o.cohortId, o.trackId, o.entryId)).then(one) : null;
    return () => {
      if (!entry || entry.state !== 'Offered') return;
      if (!check(waitlistTable, 'Offered', 'Joined', { event: 'offerConfirmed', actor: SYSTEM }).ok) return;
      tx.update(entryRef(o.cohortId, o.trackId, entry.id), { state: 'Joined', updatedAt: new Date(now()) });
      writeEvent(tx, o.cohortId, { type: 'waitlist.join', actor: 'system', object: entryObj(o.cohortId, o.trackId, entry.id), before: { state: 'Offered' }, after: { state: 'Joined' } });
    };
  }
  // and after T14 commits: the reminder and expiry jobs go
  const afterJoined = (o) => cancelJobs(o);

  // ----- 3a. reminders (E14a) -----

  async function remind({ offerId, n }) {
    const r = await db.runTransaction(async (tx) => {
      const o = await tx.get(offerRef(offerId)).then(one);
      if (!o) return { reason: 'not-found' };
      const cohort = await tx.get(cohortRef(o.cohortId)).then(one);
      const t = now();
      if (o.state !== 'Sent') return { reason: 'not-sent' };
      if (t >= toMs(o.expiresAt)) return { reason: 'expired' };
      if ((o.remindersSent || []).includes(n)) return { reason: 'already-sent' };
      if (normMode(getSetting(cohort, o.trackId, 'auto.waitlistOffer')) === 'off') return { reason: 'off' };
      tx.update(offerRef(offerId), { remindersSent: [...(o.remindersSent || []), n], updatedAt: new Date(t) });
      writeEvent(tx, o.cohortId, { type: 'offer.remind', actor: 'system', object: `offers/${offerId}`, before: null, after: { reminder: n } });
      return { o, cohort };
    });
    if (!r.o) return r;
    await mail('cohort.offerReminder', r.o.personId, r.cohort, r.o.trackId, {
      offerId,
      expiresAt: toMs(r.o.expiresAt),
      push: true,
      dedupeKey: key('offer.remind', offerId, n),
      extra: { reminder: n, last: n >= (r.o.reminderAts || []).length },
    });
    return { sent: true };
  }

  // ----- 2a. the release at waitlist.firstOfferAt (E13) -----

  async function releaseTrack({ cohortId, trackId, override = null }) {
    const r = await db.runTransaction(async (tx) => {
      const s = await readTrack(tx, cohortId, trackId);
      const pid = approvalIdFor('lowConfirmRate', cohortId, trackId);
      const pending = await tx.get(approvalRef(pid)).then(one);
      if (!s.cohort) return { reason: 'no-cohort' };
      const zone = zoneOf(s.cohort);
      if (!zone) return { reason: 'no-home-zone' };
      const w = windowsFor(s.cohort, trackId, zone);
      const t = now();
      if (s.list?.releasedAt) return { reason: 'done' };
      if (w.firstOfferAt == null || t < w.firstOfferAt) return { reason: 'not-yet' };
      const sanity = sanityCheck(s.offers, w.sanityShare);
      if (!sanity.ok && !override && !s.list?.sanityOverride) {
        const created = await upsertApproval(tx, pid, pending, {
          kind: 'lowConfirmRate',
          cohortId,
          trackId,
          subject: `waitlists/${listId(cohortId, trackId)}`,
          payload: { confirmedShare: sanity.confirmedShare, bounceShare: sanity.bounceShare, minShare: w.sanityShare },
          powerNeeded: ['decide', 'approve'],
        });
        if (!s.list?.pausedAt) {
          ensureList(tx, cohortId, trackId, s.list, { pausedAt: new Date(t) });
          writeEvent(tx, cohortId, { type: 'waitlist.pause', actor: 'system', object: `waitlists/${listId(cohortId, trackId)}`, before: null, after: { paused: true, ...sanity } });
        }
        if (created) writeEvent(tx, cohortId, { type: 'needsYou.add', actor: 'system', object: `approvals/${pid}`, before: null, after: { kind: 'lowConfirmRate' } });
        return { reason: 'paused', sanity };
      }
      const expired = [];
      for (const o of s.offers.filter((x) => x.kind === 'decision' && x.state === 'Sent')) {
        if (!check(offerTable, 'Sent', 'Expired', { event: 'expiresAt', actor: SYSTEM, now: t, expiresAt: toMs(o.expiresAt) }).ok) continue;
        tx.update(offerRef(o.id), { state: 'Expired', endedAt: new Date(t), updatedAt: new Date(t) });
        writeEvent(tx, cohortId, { type: 'offer.expire', actor: 'system', object: `offers/${o.id}`, before: { state: 'Sent' }, after: { state: 'Expired' } });
        expired.push(o.id);
      }
      ensureList(tx, cohortId, trackId, s.list, { releasedAt: new Date(t), ...(override ? { sanityOverride: true } : {}) });
      writeEvent(tx, cohortId, { type: 'waitlist.release', actor: override ? eventActor(override) : 'system', object: `waitlists/${listId(cohortId, trackId)}`, before: null, after: { expired: expired.length, ...sanity } });
      if (override && pending?.state === 'Waiting') {
        tx.set(approvalRef(pid), { state: 'Done', decidedBy: override.uid, decidedAt: new Date(t), updatedAt: new Date(t) }, { merge: true });
      }
      return { released: true, expired };
    });
    if (!r.released) return r;
    const fill = await fillSeats({ cohortId, trackId, cause: 'release', modeKey: 'auto.waitlistOffer' });
    return { ...r, fill };
  }

  async function release({ cohortId }) {
    const cohort = await cohortRef(cohortId).get().then(one);
    const out = {};
    for (const t of trackIds(cohort)) out[t] = await releaseTrack({ cohortId, trackId: t });
    return out;
  }

  // ----- 4. the close at waitlist.lastOfferAt (E16) -----

  async function closeTrack({ cohortId, trackId, approver = null }) {
    const r = await db.runTransaction(async (tx) => {
      const s = await readTrack(tx, cohortId, trackId);
      const cid = approvalIdFor('waitlistClose', cohortId, trackId);
      const oid = approvalIdFor('waitlistOffer', cohortId, trackId);
      const [pendingClose, pendingOffer] = await Promise.all([tx.get(approvalRef(cid)).then(one), tx.get(approvalRef(oid)).then(one)]);
      if (!s.cohort) return { reason: 'no-cohort' };
      const zone = zoneOf(s.cohort);
      if (!zone) return { reason: 'no-home-zone' };
      const w = windowsFor(s.cohort, trackId, zone);
      const t = now();
      if (s.list?.closedAt) return { reason: 'done' };
      if (w.lastOfferAt == null || t < w.lastOfferAt) return { reason: 'not-yet' };
      // offers can no longer be made: a waiting Ask me first offer item is no longer needed
      if (pendingOffer?.state === 'Waiting') {
        tx.set(approvalRef(oid), { state: 'Expired', updatedAt: new Date(t) }, { merge: true });
        writeEvent(tx, cohortId, { type: 'needsYou.expire', actor: 'system', object: `approvals/${oid}`, before: { state: 'Waiting' }, after: { state: 'Expired' } });
      }
      const mode = approver ? 'automatic' : normMode(getSetting(s.cohort, trackId, 'auto.waitlistClose'));
      if (mode === 'off') return { reason: 'off' };
      const waiting = s.entries.filter((e) => e.state === 'Waiting');
      if (mode === 'ask') {
        const created = await upsertApproval(tx, cid, pendingClose, {
          kind: 'waitlistClose',
          cohortId,
          trackId,
          subject: `waitlists/${listId(cohortId, trackId)}`,
          payload: { waiting: waiting.length },
          powerNeeded: ['people', 'approve'],
        });
        if (created) writeEvent(tx, cohortId, { type: 'needsYou.add', actor: 'system', object: `approvals/${cid}`, before: null, after: { kind: 'waitlistClose', waiting: waiting.length } });
        return { asked: waiting.length };
      }
      const closed = [];
      for (const e of waiting) {
        if (!check(waitlistTable, 'Waiting', 'Closed', { event: 'lastOfferAt', actor: SYSTEM, now: t, lastOfferAt: w.lastOfferAt }).ok) continue;
        tx.update(entryRef(cohortId, trackId, e.id), { state: 'Closed', closedAt: new Date(t), updatedAt: new Date(t) });
        writeEvent(tx, cohortId, { type: 'waitlist.close', actor: approver ? eventActor(approver) : 'system', object: entryObj(cohortId, trackId, e.id), before: { state: 'Waiting' }, after: { state: 'Closed' } });
        closed.push(e);
      }
      ensureList(tx, cohortId, trackId, s.list, { closedAt: new Date(t) });
      if (approver && pendingClose?.state === 'Waiting') {
        tx.set(approvalRef(cid), { state: 'Done', decidedBy: approver.uid, decidedAt: new Date(t), updatedAt: new Date(t) }, { merge: true });
      }
      return { closed, cohort: s.cohort };
    });
    if (!r.closed) return r;
    for (const e of r.closed) await mail('cohort.waitlistClosed', e.personId, r.cohort, trackId, { dedupeKey: key('waitlist.closed', cohortId, trackId, e.id) });
    return { closed: r.closed.length };
  }

  async function close({ cohortId }) {
    const cohort = await cohortRef(cohortId).get().then(one);
    const out = {};
    for (const t of trackIds(cohort)) out[t] = await closeTrack({ cohortId, trackId: t });
    return out;
  }

  // ----- timers -----

  // When a cohort's dates or settings change (T09) and on the hourly sweep: one release and one close job per track.
  // The key holds the instant, so a moved anchor makes a new job; an old job finds the time not yet come (or done).
  async function scheduleCohort({ cohortId }) {
    const cohort = await cohortRef(cohortId).get().then(one);
    const zone = zoneOf(cohort);
    if (!cohort || !zone) return { scheduled: 0 };
    let scheduled = 0;
    for (const t of trackIds(cohort)) {
      const w = windowsFor(cohort, t, zone);
      if (w.firstOfferAt != null) {
        await jobs.schedule({ key: key('waitlist.release', cohortId, t, w.firstOfferAt), at: w.firstOfferAt, name: 'waitlistRelease', payload: { cohortId, trackId: t } });
        scheduled++;
      }
      if (w.lastOfferAt != null) {
        await jobs.schedule({ key: key('waitlist.close', cohortId, t, w.lastOfferAt), at: w.lastOfferAt, name: 'waitlistClose', payload: { cohortId, trackId: t } });
        scheduled++;
      }
    }
    return { scheduled };
  }

  // The safety net (hourly): anything a lost job should have done. Every step is idempotent.
  async function sweep({ cohortId }) {
    const cohort = await cohortRef(cohortId).get().then(one);
    if (!cohort) return { reason: 'no-cohort' };
    const t = now();
    const out = { expired: 0, reminded: 0 };
    for (const tr of trackIds(cohort)) {
      const offers = rows(await offersQuery(cohortId, tr).get());
      for (const o of offers.filter((x) => x.kind === 'waitlist' && x.state === 'Sent')) {
        if (t >= toMs(o.expiresAt)) {
          if ((await expireOffer({ offerId: o.id })).state) out.expired++;
          continue;
        }
        for (const [i, at] of (o.reminderAts || []).entries()) {
          if (t >= toMs(at) && !(o.remindersSent || []).includes(i + 1) && (await remind({ offerId: o.id, n: i + 1 })).sent) out.reminded++;
        }
      }
      await releaseTrack({ cohortId, trackId: tr });
      await closeTrack({ cohortId, trackId: tr });
    }
    return out;
  }

  // ----- team actions (callables) -----

  async function reorder({ cohortId, trackId, order }, auth) {
    const actor = await team(auth, cohortId, ['team:people']);
    return db.runTransaction(async (tx) => {
      const entries = await tx.get(entriesQuery(cohortId, trackId)).then(rows);
      const plan = reorderPlan(entries, order);
      if (!plan) fail('invalid-argument', 'The list changed while you were moving people. Reload and try again.');
      const t = now();
      for (const c of plan) {
        if (!check(waitlistTable, 'Waiting', 'Waiting', { event: 'reorder', actor }).ok) fail('permission-denied', 'You cannot reorder this list.');
        tx.update(entryRef(cohortId, trackId, c.id), { rank: c.to, updatedAt: new Date(t) });
        writeEvent(tx, cohortId, { type: 'waitlist.reorder', actor: eventActor(actor), object: entryObj(cohortId, trackId, c.id), before: { rank: c.from }, after: { rank: c.to } });
      }
      return { moved: plan.length };
    });
  }

  async function entryMove({ cohortId, trackId, entryId, reason }, auth, from, to, event, type) {
    const actor = await team(auth, cohortId, ['team:people']);
    return db.runTransaction(async (tx) => {
      const e = await tx.get(entryRef(cohortId, trackId, entryId)).then(one);
      const cohort = await tx.get(cohortRef(cohortId)).then(one);
      if (!e) fail('not-found', 'No such entry.');
      const zone = zoneOf(cohort);
      const lastOfferAt = zone ? windowsFor(cohort, trackId, zone).lastOfferAt : null;
      const t = now();
      if (e.state !== from) fail('failed-precondition', `Only a ${from} entry can do this.`);
      const c = check(waitlistTable, from, to, { event, actor, now: t, lastOfferAt, reason });
      if (!c.ok) {
        if (c.reason === 'not-permitted') fail('permission-denied', 'You cannot change this entry.');
        if (!reason || !String(reason).trim()) fail('invalid-argument', 'Give a reason.');
        fail('failed-precondition', 'Week 1 is over: no more offers this cohort.');
      }
      tx.update(entryRef(cohortId, trackId, entryId), { state: to, updatedAt: new Date(t) });
      writeEvent(tx, cohortId, { type, actor: eventActor(actor), object: entryObj(cohortId, trackId, entryId), before: { state: from }, after: { state: to }, reason: reason || undefined });
      return { state: to };
    });
  }

  const removeEntry = (data, auth) => entryMove(data, auth, 'Waiting', 'Removed', 'remove', 'waitlist.remove');
  const putBack = (data, auth) => entryMove(data, auth, 'Passed', 'Waiting', 'putBack', 'waitlist.putBack');

  async function withdrawOffer({ offerId, reason }, auth) {
    const o = await offerRef(offerId).get().then(one);
    if (!o) fail('not-found', 'No such offer.');
    const actor = await team(auth, o.cohortId, ['team:people']);
    return endOffer({ offerId, to: 'Withdrawn', actor, reason });
  }

  // The person's own Decline, after the Undo (T14 calls this, signed in as the offer's person)
  async function declineOffer({ offerId }, auth) {
    const o = await offerRef(offerId).get().then(one);
    if (!o) fail('not-found', 'No such offer.');
    const refused = offerAccess(o, auth);
    if (refused) fail('permission-denied', refused.message);
    return endOffer({ offerId, to: 'Declined', actor: { self: true } });
  }

  async function approve({ approvalId }, auth) {
    const a = await approvalRef(approvalId).get().then(one);
    if (!a || a.state !== 'Waiting') fail('failed-precondition', 'This item is no longer waiting.');
    if (a.kind === 'waitlistOffer') {
      const actor = await team(auth, a.cohortId, ['team:decide+approve']);
      return fillSeats({ cohortId: a.cohortId, trackId: a.trackId, cause: a.payload?.cause || 'approved', freedBy: a.payload?.freedBy || null, approver: actor, approvalId });
    }
    if (a.kind === 'lowConfirmRate') {
      const actor = await team(auth, a.cohortId, ['team:decide+approve']);
      return releaseTrack({ cohortId: a.cohortId, trackId: a.trackId, override: actor });
    }
    if (a.kind === 'waitlistClose') {
      const actor = await team(auth, a.cohortId, ['team:people+approve']);
      return closeTrack({ cohortId: a.cohortId, trackId: a.trackId, approver: actor });
    }
    fail('invalid-argument', 'Not a waitlist item.');
  }

  // ----- reads -----

  // The admin screen: the ranked list with offer status, every time in the viewer's zone (team default: home zone)
  async function list({ cohortId, trackId, zone }, auth) {
    await team(auth, cohortId, ['team:people']);
    const [cohort, lst, entries, offers, members, pendingOffer, pendingLow, pendingClose] = await Promise.all([
      cohortRef(cohortId).get().then(one),
      listRef(cohortId, trackId).get().then(one),
      entriesQuery(cohortId, trackId).get().then(rows),
      offersQuery(cohortId, trackId).get().then(rows),
      membersQuery(cohortId, trackId).get().then(rows),
      approvalRef(approvalIdFor('waitlistOffer', cohortId, trackId)).get().then(one),
      approvalRef(approvalIdFor('lowConfirmRate', cohortId, trackId)).get().then(one),
      approvalRef(approvalIdFor('waitlistClose', cohortId, trackId)).get().then(one),
    ]);
    if (!cohort) fail('not-found', 'No such cohort.');
    const home = zoneOf(cohort);
    const view = isZone(zone) ? zone : home;
    const names = new Map(await Promise.all([...new Set(entries.map((e) => e.personId))].map(async (u) => [u, (await people.get(u)) || {}])));
    return buildView({ cohort, trackId, list: lst, entries, offers, members, names, zone: view, home, now: now(), approvals: [pendingOffer, pendingLow, pendingClose].filter((x) => x?.state === 'Waiting') });
  }

  // The person's offer card, link bound (I34)
  async function openOffer({ offerId }, auth) {
    const o = await offerRef(offerId).get().then(one);
    if (!o) fail('not-found', 'This offer does not exist.');
    const refused = offerAccess(o, auth);
    if (refused) return { ok: false, ...refused };
    const p = (await people.get(auth.uid)) || {};
    const cohort = await cohortRef(o.cohortId).get().then(one);
    const zone = isZone(p.tz) ? p.tz : zoneOf(cohort);
    return { ok: true, card: offerCard(o, zone) };
  }

  const handlers = {
    waitlistExpire: expireOffer,
    waitlistRemind: remind,
    waitlistRelease: ({ cohortId, trackId }) => (trackId ? releaseTrack({ cohortId, trackId }) : release({ cohortId })),
    waitlistClose: ({ cohortId, trackId }) => (trackId ? closeTrack({ cohortId, trackId }) : close({ cohortId })),
    waitlistSweep: sweep,
    // T14 (a decline or a leave) and T24 (a removal) free a seat (G19, M6)
    waitlistSeatFreed: seatFreed,
  };

  return {
    addEntries,
    addEntriesTx,
    fillSeats,
    seatFreed,
    expireOffer,
    endOffer,
    declineOffer,
    prepareJoined,
    afterJoined,
    remind,
    release,
    releaseTrack,
    close,
    closeTrack,
    scheduleCohort,
    sweep,
    reorder,
    removeEntry,
    putBack,
    withdrawOffer,
    approve,
    list,
    openOffer,
    handlers,
  };
}

// ---------- the admin view model (pure; the screen and its review states use it) ----------

const STATE_LABEL = { Waiting: 'Waiting', Offered: 'Offered', Joined: 'Joined', Passed: 'Passed', Closed: 'Closed', Removed: 'Removed', RolledOver: 'Moved to next cohort' };
const MODE_LABEL = { automatic: 'Automatic', ask: 'Ask me first', off: 'Off' };

export function buildView({ cohort, trackId, list, entries, offers, members, names, zone, home, now, approvals = [] }) {
  const w = home ? windowsFor(cohort, trackId, home) : { firstOfferAt: null, lastOfferAt: null, replyHours: getSetting(cohort, trackId, 'waitlist.replyHours'), reminders: 0 };
  const track = trackOf(cohort, trackId);
  const byId = new Map(offers.map((o) => [o.id, o]));
  const seats = seatPlan({ track, offers, members, released: !!list?.releasedAt });
  const fmt = (ms) => (ms == null ? null : formatDateTime(ms, zone));
  const sorted = [...entries].sort((a, b) => a.rank - b.rank || String(a.id).localeCompare(String(b.id)));
  let position = 0;
  const rowsOut = sorted.map((e) => {
    const o = e.lastOfferId ? byId.get(e.lastOfferId) : null;
    const p = names.get(e.personId) || {};
    const row = { id: e.id, rank: e.rank, state: e.state, stateLabel: STATE_LABEL[e.state] || e.state, name: p.name || 'Name not set', zone: isZone(p.tz) ? p.tz : null };
    if (e.state === 'Waiting') row.position = ++position;
    if (o) {
      row.offer = { id: o.id, state: o.state, sentText: fmt(toMs(o.sentAt)), deadlineText: fmt(toMs(o.expiresAt)), remindersSent: (o.remindersSent || []).length, remindersTotal: (o.reminderAts || []).length };
      if (o.state === 'Sent') row.note = `Offered. Reply by ${row.offer.deadlineText}. Reminders ${row.offer.remindersSent} of ${row.offer.remindersTotal} sent.`;
      else if (o.state === 'Expired') row.note = `Did not confirm by ${row.offer.deadlineText}.`;
      else if (o.state === 'Declined') row.note = 'Declined the place.';
      else if (o.state === 'Withdrawn') row.note = `Offer withdrawn${o.reason ? `: ${o.reason}` : ''}.`;
      else if (o.state === 'Confirmed') row.note = 'Confirmed the place.';
    }
    row.actions = [];
    if (e.state === 'Waiting') row.actions.push('move', 'remove');
    if (e.state === 'Passed' && w.lastOfferAt != null && now < w.lastOfferAt) row.actions.push('putBack');
    if (e.state === 'Offered' && o?.state === 'Sent') row.actions.push('withdraw');
    return row;
  });
  const closed = w.lastOfferAt != null && now >= w.lastOfferAt;
  return {
    cohortId: cohort.id,
    cohortName: cohort.name || '',
    trackId,
    trackName: track?.name || trackId,
    zone,
    mode: MODE_LABEL[normMode(getSetting(cohort, trackId, 'auto.waitlistOffer'))],
    passOnMode: MODE_LABEL[normMode(getSetting(cohort, trackId, 'auto.waitlistPassOn'))],
    replyHours: w.replyHours,
    reminders: w.reminders,
    firstOfferText: fmt(w.firstOfferAt),
    lastOfferText: fmt(w.lastOfferAt),
    phase: closed ? 'closed' : w.firstOfferAt != null && now < w.firstOfferAt ? 'before' : 'open',
    released: !!list?.releasedAt,
    paused: !!list?.pausedAt && !list?.releasedAt,
    seats,
    counts: Object.fromEntries(Object.keys(STATE_LABEL).map((s) => [s, entries.filter((e) => e.state === s).length])),
    approvals: approvals.map((a) => ({ id: a.id, kind: a.kind, payload: a.payload || {} })),
    rows: rowsOut,
  };
}

// ---------- callables ----------

// index.js (the coordinator) wires these: wire({ onCall, HttpsError }, service) returns the onCall functions.
export function wire({ onCall, HttpsError }, service, options = { region: 'asia-south1' }) {
  const call = (fn) =>
    onCall(options, async (req) => {
      try {
        return await fn(req.data || {}, req.auth);
      } catch (e) {
        if (e instanceof WaitlistError) throw new HttpsError(e.code, e.message);
        throw e;
      }
    });
  return {
    cohortWaitlistList: call(service.list),
    cohortWaitlistReorder: call(service.reorder),
    cohortWaitlistRemove: call(service.removeEntry),
    cohortWaitlistPutBack: call(service.putBack),
    cohortWaitlistWithdraw: call(service.withdrawOffer),
    cohortWaitlistApprove: call(service.approve),
    cohortOfferOpen: call(service.openOffer),
    // no cohortOfferDecline callable: a decline goes through T14's second screen and the Undo hold (LOGIC 3.3 rule 5);
    // declineOffer is for that hold's executor only (G19, L4)
  };
}

// Small guard for callers that hand in a cohort id or track id from the browser
export const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(s);
export { HOUR };
