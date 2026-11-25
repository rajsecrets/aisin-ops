// The event log of the cohort system v2 (2.11, task T02): events/{id}, the append-only audit entry (LOGIC.md 0.2
// rule 4, I28). Every server change of state writes exactly one entry, in the same transaction as the change. The
// rules deny every browser write (firebase/firestore.rules, "events/{eventId}"); only this code writes entries.
//
//   writeEvent(tx, input)       queue one entry in a transaction (or a batch); returns { id, ref, doc }
//   writeEventWith(db)          the same, bound to a db: (tx, input) => writeEvent(tx, input, { db })
//   buildEvent(input, at)       the checked document alone, without writing (pure apart from the time)
//   alreadyDone(tx, db, key)    true when the change a key stands for was already written (read it FIRST in a tx)
//   once(db, key, fn)           run fn(tx) in a transaction only if the key's change is not there yet
//   diff(before, after)         only the top level fields that changed, as { before, after }
//   objectTimeline(db, refs, o) entries about some objects, newest first, paged
//   personTimeline(db, o)       one person's timeline: their member records, optionally their own actions
//   sessionTimeline(db, o)      one session's timeline (and any instance refs it brings)
//
// input = { cohortId, type, actor, object, before?, after?, reason?, key? }
//   cohortId  the cohort the change belongs to (events are read by cohort: rules and the Today page)
//   type      lower camel words joined by dots: 'member.statusChanged', 'session.checkIn' (V2_PATTERNS.EVENT_TYPE)
//   actor     'system' (a timer or trigger), or { uid, role?, power? }: role is one of EVENT.actorRoles, power the
//             operator power used (OPERATOR.powers). { system: true } is also 'system'.
//   object    'sessions/abc', a DocumentReference of a top level doc, or { collection, id }
//   before    the record before (null for a create), after the record after (null for a delete); plain maps.
//             Pass diff(before, after) when only a few fields moved, so entries stay small.
//   key       optional idempotency key (keys.js jobKey or any stable string): the entry's id is then eventIdFor(key),
//             and it is created with tx.create, so the same change can never be logged (or done) twice.
//
// The stored shape is shared/schemas/cohort.js eventDoc, checked here before every write; a bad input throws an
// EventError (code 'invalid-event') before anything is queued. Undefined values are dropped (Firestore refuses them).
// Times are stored as the server time; readers turn them into a person's zone with shared/time.js.

import { FieldPath, FieldValue } from 'firebase-admin/firestore';
// shared/ is copied into firebase/functions/shared/ by tools/bundle-shared.mjs (never edit the copy)
import { EVENT, V2_PATTERNS } from '../../shared/schemas/cohort-limits.js';
import { eventDoc, memberId } from '../../shared/schemas/cohort.js';
import { eventIdFor } from './keys.js';

export const EVENTS = 'events';
export const PAGE_DEFAULT = 50;
export const PAGE_MAX = 200;
// Firestore 'in' takes at most 30 values
const IN_MAX = 30;
const OBJECT_REF = new RegExp(V2_PATTERNS.OBJECT_REF);

export class EventError extends Error {
  constructor(message, issues = []) {
    super(message);
    this.name = 'EventError';
    this.code = 'invalid-event';
    this.issues = issues;
  }
}

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

// Drop undefined values at every depth of plain maps and lists; leave Timestamps, Dates and sentinels alone.
function clean(v) {
  if (Array.isArray(v)) return v.filter((x) => x !== undefined).map(clean);
  if (!isPlain(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = clean(x);
  return out;
}

export function objectRefOf(object) {
  let ref;
  if (typeof object === 'string') ref = object;
  else if (object && typeof object.path === 'string') ref = object.path;
  else if (object && typeof object.collection === 'string' && typeof object.id === 'string') ref = `${object.collection}/${object.id}`;
  if (typeof ref !== 'string' || ref.length > EVENT.objectRef.max || !OBJECT_REF.test(ref)) {
    throw new EventError('object must be a top level document: collection/id', [{ path: 'object', code: 'PATTERN' }]);
  }
  return ref;
}

function actorOf(actor) {
  if (actor === EVENT.system || (actor && actor.system === true)) return { actorUid: EVENT.system, actorRole: 'system' };
  if (actor && typeof actor.uid === 'string') {
    const out = { actorUid: actor.uid };
    if (actor.role !== undefined) out.actorRole = actor.role;
    if (actor.power !== undefined) out.power = actor.power;
    return out;
  }
  throw new EventError("actor must be 'system' or { uid, role?, power? }", [{ path: 'actor', code: 'TYPE' }]);
}

// The checked document. at: the server time sentinel unless a time is given (tests, imports of old history).
export function buildEvent(input, at = FieldValue.serverTimestamp()) {
  if (!isPlain(input)) throw new EventError('event input must be a plain object', [{ path: '', code: 'TYPE' }]);
  const { cohortId, type, actor, object, before, after, reason } = input;
  const doc = clean({
    cohortId,
    type,
    ...actorOf(actor),
    objectRef: objectRefOf(object),
    before,
    after,
    at,
    reason,
  });
  const r = eventDoc.safeParse(doc);
  if (!r.success) {
    const issues = r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.message }));
    throw new EventError(`bad event: ${issues.map((i) => `${i.path || '(root)'} ${i.code}`).join(', ')}`, issues);
  }
  return doc;
}

// Needs only the transaction or batch: tx.set / tx.create, and a db to make refs from (tx is enough for the id when
// a key is given; otherwise pass opts.db, or the ref comes from opts.collection).
export function writeEvent(tx, input, opts = {}) {
  if (!tx || typeof tx.set !== 'function') throw new TypeError('writeEvent: a transaction or batch is required');
  const doc = buildEvent(input, opts.at);
  const coll = opts.collection || (opts.db && opts.db.collection(EVENTS));
  if (!coll) throw new TypeError('writeEvent: pass { db } or { collection }');
  if (input.key !== undefined) {
    const id = eventIdFor(input.key);
    const ref = coll.doc(id);
    // create, not set: a second write of the same change fails the whole transaction instead of logging it twice
    if (typeof tx.create === 'function') tx.create(ref, doc);
    else tx.set(ref, doc);
    return { id, ref, doc };
  }
  const ref = coll.doc();
  tx.set(ref, doc);
  return { id: ref.id, ref, doc };
}

// writeEvent bound to a db, in the (tx, input) shape the cohort modules call (G19, H7): pass writeEventWith(db) as
// their deps.writeEvent. A third argument still wins ({ at } for tests and imports of old history).
export function writeEventWith(db) {
  if (!db || typeof db.collection !== 'function') throw new TypeError('writeEventWith: a Firestore db is required');
  return (tx, input, opts = {}) => writeEvent(tx, input, { db, ...opts });
}

// Reads must come before writes in a Firestore transaction, so call this first.
export async function alreadyDone(tx, db, key) {
  const snap = await tx.get(db.collection(EVENTS).doc(eventIdFor(key)));
  return snap.exists;
}

// Idempotent change: fn(tx, write) does its reads, its writes, and logs with write(input) (the key is added for it).
// Returns { done: false, skipped: true } when the key's change is already there, else { done: true, result }.
// fn must call write exactly once (I28: one entry per change); it is refused otherwise.
export async function once(db, key, fn) {
  eventIdFor(key); // check the key before opening a transaction
  return db.runTransaction(async (tx) => {
    if (await alreadyDone(tx, db, key)) return { done: false, skipped: true };
    let wrote = 0;
    const write = (input) => {
      wrote += 1;
      if (wrote > 1) throw new EventError('once(): one change writes one event', [{ path: 'key', code: 'TOO_MANY' }]);
      return writeEvent(tx, { ...input, key }, { db });
    };
    const result = await fn(tx, write);
    if (wrote !== 1) throw new EventError('once(): the change wrote no event', [{ path: 'key', code: 'REQUIRED' }]);
    return { done: true, result };
  });
}

const same = (a, b) => {
  if (a === b) return true;
  if (a && b && typeof a.isEqual === 'function') return a.isEqual(b);
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (typeof a === 'object' && typeof b === 'object' && a && b) return JSON.stringify(a) === JSON.stringify(b);
  return false;
};

// Only the top level fields that differ. A create (before null) or delete (after null) keeps that side null.
export function diff(before, after) {
  if (before == null || after == null) return { before: before ?? null, after: after ?? null };
  const b = {};
  const a = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[k], after[k])) continue;
    if (k in before && before[k] !== undefined) b[k] = before[k];
    if (k in after && after[k] !== undefined) a[k] = after[k];
  }
  return { before: b, after: a };
}

// ---------- timelines ----------
// Indexes (firebase/firestore.indexes.json, already there): events (objectRef asc, at desc), (actorUid asc, at desc),
// (cohortId asc, at desc). Ties on 'at' are broken by the document id, so paging never skips or repeats an entry.
// The callable that serves a timeline decides who may see it (LOGIC 4.3 "Read the audit log"); these only read.

const millis = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t instanceof Date ? t.getTime() : t);
const toItem = (snap) => {
  const d = snap.data();
  return { id: snap.id, ...d, at: millis(d.at) };
};
const newestFirst = (x, y) => (y.at - x.at) || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0);
const pageSize = (n) => Math.min(Math.max(Number.isInteger(n) ? n : PAGE_DEFAULT, 1), PAGE_MAX);
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

function checkCursor(cursor) {
  if (cursor == null) return null;
  if (!Number.isFinite(cursor.at) || typeof cursor.id !== 'string') throw new TypeError('timeline: bad cursor');
  return cursor;
}

// One page of each query, merged newest first. cursor = the 'next' a previous page returned ({ at, id }).
async function page(db, filters, { limit, cursor } = {}) {
  const n = pageSize(limit);
  const c = checkCursor(cursor);
  const results = await Promise.all(
    filters.map(([field, op, value]) => {
      let q = db.collection(EVENTS).where(field, op, value).orderBy('at', 'desc').orderBy(FieldPath.documentId(), 'desc');
      if (c) q = q.startAfter(new Date(c.at), c.id);
      return q.limit(n).get();
    }),
  );
  const seen = new Set();
  const all = [];
  for (const res of results) {
    for (const s of res.docs) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      all.push(toItem(s));
    }
  }
  all.sort(newestFirst);
  const items = all.slice(0, n);
  // more may exist when the merge had more than a page, or any one query came back full
  const more = all.length > n || results.some((r) => r.docs.length === n);
  const last = items[items.length - 1];
  return { items, next: more && last ? { at: last.at, id: last.id } : null };
}

// Entries about any of these objects ('sessions/abc', refs or { collection, id }).
export async function objectTimeline(db, objects, opts = {}) {
  const refs = [...new Set([].concat(objects).map(objectRefOf))];
  if (!refs.length) return { items: [], next: null };
  return page(db, chunks(refs, IN_MAX).map((c) => (c.length === 1 ? ['objectRef', '==', c[0]] : ['objectRef', 'in', c])), opts);
}

// One person: their member records in the given cohorts (members/{cohortId}_{uid}), plus extra objects about them
// (their requests, say), plus, with ownActions, what they did themselves (actorUid), kept to those cohorts.
export async function personTimeline(db, { uid, cohortIds = [], objects = [], ownActions = false, ...opts }) {
  if (typeof uid !== 'string' || !new RegExp(V2_PATTERNS.UID).test(uid)) throw new TypeError('personTimeline: bad uid');
  const refs = [...new Set([...cohortIds.map((c) => `members/${memberId(c, uid)}`), ...[].concat(objects)].map(objectRefOf))];
  const filters = chunks(refs, IN_MAX).map((c) => (c.length === 1 ? ['objectRef', '==', c[0]] : ['objectRef', 'in', c]));
  if (ownActions) filters.push(['actorUid', '==', uid]);
  if (!filters.length) return { items: [], next: null };
  const res = await page(db, filters, opts);
  if (ownActions && cohortIds.length) {
    const keep = new Set(cohortIds);
    res.items = res.items.filter((e) => keep.has(e.cohortId));
  }
  return res;
}

// One session, plus any instance or visit refs the caller adds (instances/{id} when instances live apart).
export async function sessionTimeline(db, { sessionId, objects = [], ...opts }) {
  if (typeof sessionId !== 'string') throw new TypeError('sessionTimeline: bad session id');
  return objectTimeline(db, [`sessions/${sessionId}`, ...[].concat(objects)], opts);
}
