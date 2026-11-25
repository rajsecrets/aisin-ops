// Undo service (task T16, LOGIC 3.3 rule 5). Every action that sends mail to people other than the actor, changes the
// calendar or removes access is held for `undo.seconds` (10, from 5 to 600) before it runs, with an Undo toast in the
// browser (src/static/cohort/undo.js). The action itself is an executor registered by kind; this module only holds,
// cancels and runs it.
//
//   const undo = createUndoService({ db, scheduler, writeEvent, getSetting, executors });
//   const h = await undo.hold({ cohort, trackId, actor, kind, objectRef, payload, jobKey, automation, reason });
//     -> { holdId, status: 'held', seconds, runAt (ISO), secondsLeft, reused }
//   await undo.cancel({ holdId, caller: { uid, isAdmin } })  -> { ok, status, reason? }
//   await undo.run({ holdId })                                -> the delayed task handler (idempotent)
//   await undo.sweep()                                        -> safety net: runs holds whose task never came
//
// Life of a hold, undoHolds/{holdId} (server only; the rules' last block denies every browser read and write):
//   held -> cancelled                  the actor (or an admin) pressed Undo while it was still held
//   held -> running -> done            the delayed task fired at or after runAt; the executor ran once
//   held -> skipped                    the automation named by the hold was turned Off during the hold
//   running -> running (retry)         the executor threw; the task queue retries (attempts counted)
//   running -> failed                  MAX_ATTEMPTS reached; an event says so for the team
// Every change writes an event through T02's writeEvent(tx, {...}) in the same transaction.
//
// Idempotent: holdId comes from the caller's job key, so holding the same action twice returns the first hold, and a
// task delivered twice runs the executor once (the claim is a transaction). Executors get the job key and must be
// idempotent themselves (outbox dedupeKey, calendar request ids), because a crash after the send and before `done`
// makes the retry call them again.
//
// A system actor (a scheduled job, actorUid 'system') has no one to show a toast to, so its hold is 0 seconds: the
// action goes through the same path and the same events, at once. Test mode is read at hold time and passed to the
// executor; the executor (mailer, calendar) decides what test mode means (emails to the team only).
//
// Nothing here talks to Google, Cloud Tasks or Firestore directly: db is the firebase-admin Firestore (or the fake in
// test/fake.js), scheduler is { enqueue({ key, runAt, data }), cancel(key) } (T04's job runner or Cloud Tasks).

import { createHash } from 'node:crypto';
import { testModeOn } from './jobs.js';

export const UNDO = Object.freeze({
  collection: 'undoHolds',
  settingKey: 'undo.seconds',
  system: 'system',
  maxAttempts: 5,
  staleMs: 5 * 60 * 1000, // a 'running' claim older than this with no result is taken as a crashed run
  maxPayloadChars: 20000,
  maxJobKey: 400,
  maxRehold: 50,
  types: Object.freeze({
    hold: 'undo.hold',
    cancel: 'undo.cancel',
    start: 'undo.start',
    run: 'undo.run',
    skip: 'undo.skip',
    retry: 'undo.retry',
    fail: 'undo.fail',
  }),
});

const FINAL = new Set(['cancelled', 'done', 'skipped', 'failed']);
// final without having run: holding the same action again makes a new hold
const RETRYABLE = new Set(['cancelled', 'skipped', 'failed']);
const KIND = /^[a-z][A-Za-z0-9]*([.][a-z][A-Za-z0-9]*){0,3}$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const UIDRE = /^[A-Za-z0-9_-]{1,128}$/;
const OBJECT_REF = /^[a-zA-Z]+\/[A-Za-z0-9_-]{1,200}$/;

export const holdIdFor = (jobKey) => `u${createHash('sha256').update(String(jobKey)).digest('hex').slice(0, 40)}`;
export const taskKey = (holdId, attempt = 0) => (attempt ? `undo-${holdId}-${attempt}` : `undo-${holdId}`);

const toMs = (v) => {
  if (v == null) return NaN;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string') return Date.parse(v);
  return typeof v === 'number' ? v : NaN;
};
const iso = (v) => new Date(toMs(v)).toISOString();

export class UndoError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // invalid-argument | permission-denied | not-found
  }
}

function plainJson(payload) {
  let text;
  try {
    text = JSON.stringify(payload ?? {});
  } catch {
    throw new UndoError('invalid-argument', 'The payload must be plain data.');
  }
  if (text.length > UNDO.maxPayloadChars) throw new UndoError('invalid-argument', 'The payload is too large.');
  const out = JSON.parse(text);
  if (!out || typeof out !== 'object' || Array.isArray(out)) throw new UndoError('invalid-argument', 'The payload must be a map.');
  return out;
}

// BUILD-PLAN: test mode is on unless the cohort turned it off (absent means on), read as T04 reads it (G19, H1)
const defaultTestMode = (cohort, automation) => testModeOn(cohort, automation);

export function createUndoService({
  db,
  scheduler,
  writeEvent: rawWriteEvent,
  getSetting,
  executors = {},
  now = () => new Date(),
  isTestMode = defaultTestMode,
  log = console,
} = {}) {
  if (!db || !scheduler || typeof rawWriteEvent !== 'function' || typeof getSetting !== 'function') {
    throw new TypeError('createUndoService needs db, scheduler, writeEvent and getSetting');
  }
  // events.js needs the db (G19, H7); a role is a role or absent, never null
  const writeEvent = (tx, input) => {
    const actor = input.actor && typeof input.actor === 'object' && input.actor.role == null ? { uid: input.actor.uid } : input.actor;
    return rawWriteEvent(tx, { ...input, actor }, { db });
  };
  const ref = (holdId) => db.collection(UNDO.collection).doc(holdId);
  const cohortRef = (cohortId) => db.collection('cohorts').doc(cohortId);
  const objectOf = (holdId) => `${UNDO.collection}/${holdId}`;
  const actorOf = (h) => (h.actorRole ? { uid: h.actorUid, role: h.actorRole } : { uid: h.actorUid });
  const event = (tx, h, holdId, type, before, after, reason) =>
    writeEvent(tx, { cohortId: h.cohortId, type, actor: actorOf(h), object: objectOf(holdId), before, after, reason });
  const secondsLeft = (h, at) => Math.max(0, Math.ceil((toMs(h.runAt) - at) / 1000));
  const view = (holdId, h, at, extra = {}) => ({
    holdId,
    status: h.status,
    kind: h.kind,
    seconds: h.seconds,
    runAt: iso(h.runAt),
    secondsLeft: h.status === 'held' ? secondsLeft(h, at) : 0,
    ...extra,
  });

  async function enqueue(holdId, runAtMs, attempt = 0) {
    await scheduler.enqueue({ key: taskKey(holdId, attempt), runAt: new Date(runAtMs), data: { holdId } });
  }

  // Hold an action. Called by the callables that start a send or a removal (T12, T14, T15, T18, T24, T26 ...).
  async function hold({ cohort, trackId = null, actor, kind, objectRef, payload, jobKey, automation = null, reason } = {}) {
    if (!cohort || !ID.test(cohort.id ?? '')) throw new UndoError('invalid-argument', 'A cohort with an id is needed.');
    if (!actor || !(actor.uid === UNDO.system || UIDRE.test(actor.uid ?? ''))) throw new UndoError('invalid-argument', 'An actor is needed.');
    if (!KIND.test(kind ?? '') || typeof executors[kind] !== 'function') throw new UndoError('invalid-argument', `No executor for ${String(kind)}.`);
    if (typeof jobKey !== 'string' || !jobKey || jobKey.length > UNDO.maxJobKey) throw new UndoError('invalid-argument', 'A job key is needed.');
    if (!OBJECT_REF.test(objectRef ?? '')) throw new UndoError('invalid-argument', 'An object ref like groups/abc is needed.');
    if (automation != null) getSetting(cohort, trackId, automation); // throws on an unknown key
    const data = plainJson(payload);
    const system = actor.uid === UNDO.system;
    const seconds = system ? 0 : getSetting(cohort, trackId, UNDO.settingKey);
    const at = toMs(now());

    // The same action held again returns its hold, unless that hold ended without running (Undo pressed, skipped,
    // failed): then the next attempt gets a fresh hold, jobKey#2, #3 ... (G19, M7). A done hold is returned as it is.
    let holdId = holdIdFor(jobKey);
    const result = await db.runTransaction(async (tx) => {
      let snap = await tx.get(ref(holdId));
      for (let n = 2; snap.exists && RETRYABLE.has(snap.data().status); n++) {
        if (n > UNDO.maxRehold) throw new UndoError('invalid-argument', 'This action was undone too many times.');
        holdId = holdIdFor(`${jobKey}#${n}`);
        snap = await tx.get(ref(holdId));
      }
      if (snap.exists) return { reused: true, h: snap.data() };
      const h = {
        status: 'held',
        kind,
        cohortId: cohort.id,
        trackId: trackId ?? null,
        actorUid: actor.uid,
        ...(actor.role || system ? { actorRole: actor.role ?? 'system' } : {}),
        objectRef,
        payload: data,
        jobKey,
        automation,
        testMode: isTestMode(cohort, automation) === true,
        seconds,
        createdAt: new Date(at),
        runAt: new Date(at + seconds * 1000),
        attempts: 0,
      };
      tx.set(ref(holdId), h);
      await event(tx, h, holdId, UNDO.types.hold, null, { status: 'held', kind, objectRef, seconds }, reason);
      return { reused: false, h };
    });

    if (!result.reused) {
      try {
        await enqueue(holdId, toMs(result.h.runAt));
      } catch (e) {
        // the hold stays; sweep() runs it when its time has come
        log.warn?.(`undo: enqueue failed for ${holdId}: ${e.message}`);
      }
    }
    return view(holdId, result.h, at, { reused: result.reused });
  }

  // Undo pressed. Wins whenever the hold is still 'held': the claim in run() is a transaction too, so exactly one wins.
  async function cancel({ holdId, caller } = {}) {
    if (!/^u[0-9a-f]{40}$/.test(holdId ?? '')) throw new UndoError('invalid-argument', 'Unknown hold.');
    if (!caller || !UIDRE.test(caller.uid ?? '')) throw new UndoError('permission-denied', 'Sign in first.');
    const at = toMs(now());
    const out = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref(holdId));
      if (!snap.exists) throw new UndoError('not-found', 'Unknown hold.');
      const h = snap.data();
      if (h.actorUid !== caller.uid && caller.isAdmin !== true) throw new UndoError('permission-denied', 'Only the person who started it can undo it.');
      if (h.status === 'cancelled') return { ok: true, status: 'cancelled', already: true };
      if (h.status !== 'held') return { ok: false, status: h.status, reason: 'too-late' };
      tx.set(ref(holdId), { status: 'cancelled', cancelledAt: new Date(at), cancelledBy: caller.uid }, { merge: true });
      await writeEvent(tx, {
        cohortId: h.cohortId,
        type: UNDO.types.cancel,
        actor: caller.isAdmin === true && h.actorUid !== caller.uid ? { uid: caller.uid, role: 'admin' } : h.actorRole ? { uid: caller.uid, role: h.actorRole } : { uid: caller.uid },
        object: objectOf(holdId),
        before: { status: 'held' },
        after: { status: 'cancelled' },
        reason: 'Undo',
      });
      return { ok: true, status: 'cancelled' };
    });
    if (out.ok && !out.already) {
      try {
        await scheduler.cancel(taskKey(holdId));
      } catch {
        // the task may have fired already; run() sees 'cancelled' and does nothing
      }
    }
    return out;
  }

  // For the toast after a reload or a slow network: what the hold is doing now.
  async function status({ holdId, caller } = {}) {
    if (!/^u[0-9a-f]{40}$/.test(holdId ?? '')) throw new UndoError('invalid-argument', 'Unknown hold.');
    const snap = await ref(holdId).get();
    if (!snap.exists) throw new UndoError('not-found', 'Unknown hold.');
    const h = snap.data();
    if (!caller || (h.actorUid !== caller.uid && caller.isAdmin !== true)) throw new UndoError('permission-denied', 'Not yours.');
    return view(holdId, h, toMs(now()));
  }

  // The delayed task. Safe to call any number of times.
  async function run({ holdId } = {}) {
    if (!/^u[0-9a-f]{40}$/.test(holdId ?? '')) return { ran: false, reason: 'bad-id' };
    const at = toMs(now());

    const claim = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref(holdId));
      if (!snap.exists) return { go: false, reason: 'not-found' };
      const h = snap.data();
      if (FINAL.has(h.status)) return { go: false, reason: h.status };
      if (h.status === 'held' && at < toMs(h.runAt)) return { go: false, reason: 'early', h };
      if (h.status === 'running' && !h.lastError && at - toMs(h.startedAt) < UNDO.staleMs) return { go: false, reason: 'busy' };
      if (h.status === 'running' && (h.attempts ?? 0) >= UNDO.maxAttempts) {
        tx.set(ref(holdId), { status: 'failed', failedAt: new Date(at) }, { merge: true });
        await event(tx, h, holdId, UNDO.types.fail, { status: 'running' }, { status: 'failed', attempts: h.attempts }, h.lastError ?? 'stopped');
        return { go: false, reason: 'failed' };
      }
      // the automation may have been turned Off while the action was held
      if (h.automation) {
        const c = await tx.get(cohortRef(h.cohortId));
        const mode = getSetting(c.exists ? { id: h.cohortId, ...c.data() } : { id: h.cohortId }, h.trackId, h.automation);
        if (String(mode).toLowerCase() === 'off') {
          tx.set(ref(holdId), { status: 'skipped', skippedAt: new Date(at) }, { merge: true });
          await event(tx, h, holdId, UNDO.types.skip, { status: h.status }, { status: 'skipped' }, `${h.automation} is Off`);
          return { go: false, reason: 'skipped' };
        }
      }
      const attempt = (h.attempts ?? 0) + 1;
      tx.set(ref(holdId), { status: 'running', startedAt: new Date(at), attempts: attempt, lastError: null }, { merge: true });
      await event(tx, h, holdId, attempt === 1 ? UNDO.types.start : UNDO.types.retry, { status: h.status }, { status: 'running', attempt });
      return { go: true, h: { ...h, attempts: attempt } };
    });

    if (!claim.go) {
      if (claim.reason === 'early') await enqueue(holdId, toMs(claim.h.runAt), 1).catch(() => {});
      return { ran: false, reason: claim.reason };
    }

    const h = claim.h;
    let result;
    try {
      result = await executors[h.kind]({
        holdId,
        kind: h.kind,
        cohortId: h.cohortId,
        trackId: h.trackId,
        actor: actorOf(h),
        objectRef: h.objectRef,
        payload: h.payload,
        jobKey: h.jobKey,
        testMode: h.testMode !== false,
        attempt: h.attempts,
      });
    } catch (e) {
      const message = String(e?.message ?? e).slice(0, 500);
      await db.runTransaction(async (tx) => {
        tx.set(ref(holdId), { lastError: message, lastErrorAt: new Date(toMs(now())) }, { merge: true });
      });
      if (h.attempts >= UNDO.maxAttempts) {
        await db.runTransaction(async (tx) => {
          tx.set(ref(holdId), { status: 'failed', failedAt: new Date(toMs(now())) }, { merge: true });
          await event(tx, h, holdId, UNDO.types.fail, { status: 'running' }, { status: 'failed', attempts: h.attempts }, message);
        });
        return { ran: false, reason: 'failed', error: message };
      }
      throw e; // the task queue retries with its backoff; the next delivery re-claims (lastError is set)
    }

    const small = plainSmall(result);
    await db.runTransaction(async (tx) => {
      tx.set(ref(holdId), { status: 'done', doneAt: new Date(toMs(now())), result: small }, { merge: true });
      await event(tx, h, holdId, UNDO.types.run, { status: 'running' }, { status: 'done', ...(small ? { result: small } : {}) });
    });
    return { ran: true, result: small };
  }

  // Every minute or so (T04's scheduler): run held actions whose task was lost, and retry crashed runs.
  async function sweep({ limit = 50 } = {}) {
    const at = toMs(now());
    const snaps = await db.collection(UNDO.collection).where('status', 'in', ['held', 'running']).limit(limit).get();
    const due = snaps.docs.filter((s) => {
      const h = s.data();
      return h.status === 'held' ? toMs(h.runAt) + 30000 <= at : !!h.lastError || at - toMs(h.startedAt) >= UNDO.staleMs;
    });
    const out = [];
    for (const s of due) {
      try {
        out.push({ holdId: s.id, ...(await run({ holdId: s.id })) });
      } catch (e) {
        out.push({ holdId: s.id, ran: false, reason: 'error', error: String(e?.message ?? e) });
      }
    }
    return out;
  }

  return { hold, cancel, status, run, sweep };
}

// an executor may return a short summary ({ sent: 12 }); keep it small and plain
function plainSmall(v) {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) return null;
  try {
    const text = JSON.stringify(v);
    return text.length <= 2000 ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

// Callable bodies (index.js wraps them in onCall and maps UndoError codes to HttpsError).
//   cancelUndo { holdId } -> { ok, status, reason? }      undoStatus { holdId } -> { status, secondsLeft, ... }
export function callables(service, { isAdminCaller }) {
  const callerOf = async (auth) => {
    if (!auth?.uid) throw new UndoError('permission-denied', 'Sign in first.');
    return { uid: auth.uid, isAdmin: (await isAdminCaller(auth)) === true };
  };
  return {
    cancelUndo: async (req) => service.cancel({ holdId: req.data?.holdId, caller: await callerOf(req.auth) }),
    undoStatus: async (req) => service.status({ holdId: req.data?.holdId, caller: await callerOf(req.auth) }),
  };
}
