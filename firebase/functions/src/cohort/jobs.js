// The job runner of the cohort system v2 (2.11, task T04): every timer and every scheduled sweep goes through here.
// LOGIC.md 0.2 rule 5 and I42 (one timer per thing, {objectId}:{job}:{version}, old versions do nothing), 3.1 (the
// automation modes), 3.3 rule 8 (test mode), E72 (retries with backoff for 24 hours), DECISIONS-v3 (dry run and test
// mode per automation, queues with backoff).
//
//   createJobRunner(deps)        the runner; deps below. Pure apart from what deps give it, so tests use fakes.
//   runner.register(job, spec)   a job type: { run(ctx), plan?(ctx), automation?, provider?, approval?, ... }
//   runner.schedule(input)       queue one job for runAt (idempotent: the same key is one task, one ledger entry)
//   runner.cancel(input)         delete the task and mark the ledger Cancelled (a version bump does the same job)
//   runner.dispatch(payload)     what the Cloud Task calls: version check, mode check, claim, rate limit, run, retry
//   runner.dryRun(input)         what would happen now, with no write at all
//   runner.approve(id, actor)    run the job an Ask me first approval holds (the caller checks the powers first)
//   runner.cron(name, o, fn)     a Cloud Scheduler handler that runs once per period, however often it fires
//
//   automationMode(cohort, trackId, key, getSetting)   'Automatic' | 'AskFirst' | 'Off' (locked keys: Automatic)
//   testModeOn(cohort, automation)                      true unless the cohort turned test mode off (default on)
//   testModeMessage(msg, team)                          the message sent to the team only, marked TEST
//   testAddress(adminEmail, tag)                        the admin's address with a plus tag, for test accounts
//   backoffMs(attempt, o), retryAfterMs(err), isRetryable(err), RetryLater, PermanentError
//   takeRate(db, provider, now, limits)                 0 when a call may go now, else the milliseconds to wait
//   cloudTasksQueue(functionName), taskFunction(runner), scheduleFunction(runner, name, o, fn)  the Firebase bindings
//   defaultRunner(deps)                                 the runner wired to events.js and shared/settings.js
//
// deps = { db, queue, writeEvent, getSetting, now?, random?, limits?, teamEmails?, logger?, leaseMs? }
//   db          Firestore (admin): doc, collection, runTransaction (tx.get, tx.set, tx.update, tx.create)
//   queue       { enqueue(payload, { id, scheduleTime }), delete(id) }: cloudTasksQueue() or a fake
//   writeEvent  events.js writeEvent(tx, { cohortId, type, actor, object, before, after, reason, key }, { db })
//   getSetting  shared/settings.js getSetting(cohort, trackId, key)
//
// Stored (server only; the rules deny every browser read and write of these collections):
//   jobs/{taskName(key)}       the ledger: key, job, objectRef, version, cohortId, trackId, status, runAt, attempts,
//                              fires, leaseUntil, lastError, result, plan, updatedAt
//                              status: Scheduled, Running, Done, Skipped, Waiting, DryRun, Failed, Cancelled
//   approvals/{kind}_{subject} the Ask me first item (LOGIC 1.1 object 30), 0 or 1 Waiting per subject and kind (I30)
//   jobRate/{provider}_{w}_{n} fixed window counters for the rate limits, shared by every function instance
//
// A handler is called at least once per key and must itself be idempotent: ctx.key is the request id to pass to
// Google, Slack or the outbox (dedupeKey), and ctx.writeEvent logs its change in its own transaction.
// Every time here is UTC milliseconds; a time shown to a person is made by the handler with shared/time.js.

import { isCurrent, jobKey, taskName } from './keys.js';

export const MODE = Object.freeze({ AUTOMATIC: 'Automatic', ASK: 'AskFirst', OFF: 'Off' });
export const STATUS = Object.freeze({
  SCHEDULED: 'Scheduled',
  RUNNING: 'Running',
  DONE: 'Done',
  SKIPPED: 'Skipped',
  WAITING: 'Waiting',
  DRY_RUN: 'DryRun',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
});
const FINAL = new Set([STATUS.DONE, STATUS.SKIPPED, STATUS.CANCELLED, STATUS.FAILED, STATUS.DRY_RUN]);

export const JOBS = 'jobs';
export const APPROVALS = 'approvals';
export const RATE = 'jobRate';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Cloud Tasks takes a schedule time at most 30 days ahead; a later job hops: it re-queues itself until its time
export const MAX_AHEAD_MS = 29 * DAY;
// a job may fire this early (clock skew between Cloud Tasks and us) and still run
const EARLY_MS = MINUTE;
export const DEFAULT_LEASE_MS = 9 * MINUTE; // a run that crashed frees its job after this (functions time out at 9 min)
export const DEFAULT_MAX_ATTEMPTS = 10;
export const DEFAULT_MAX_AGE_MS = DAY; // E72: retries with backoff for 24 hours, then the team is told
const ERROR_MAX = 500;
const RESULT_MAX = 4000;

// Per provider fixed windows, below each service's published limit so a burst never trips it. The email day cap sits
// under the Hostinger mailbox allowance (about 1,000 a day, the sender stops at 900) and leaves room for mail that does
// not come through jobs (reminders, instant emails). Slack: conversations.create is tier 2 (20 a minute).
export const LIMITS = Object.freeze({
  email: [
    { windowMs: MINUTE, max: 30 },
    { windowMs: DAY, max: 600 },
  ],
  calendar: [{ windowMs: MINUTE, max: 120 }],
  meet: [{ windowMs: MINUTE, max: 60 }],
  slack: [{ windowMs: MINUTE, max: 20 }],
  push: [{ windowMs: MINUTE, max: 300 }],
});

// ---------- errors ----------

// Throw from a handler to try again later (a quota, a busy service). retryAfterMs, when known, wins over the backoff.
export class RetryLater extends Error {
  constructor(message, { retryAfterMs: after } = {}) {
    super(message);
    this.name = 'RetryLater';
    this.retryable = true;
    if (Number.isFinite(after)) this.retryAfterMs = after;
  }
}

// Throw to stop at once: retrying would not help (a bad payload, a refused permission).
export class PermanentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PermanentError';
    this.retryable = false;
  }
}

// gRPC codes Firestore and Google clients use: DEADLINE_EXCEEDED, RESOURCE_EXHAUSTED, ABORTED, INTERNAL, UNAVAILABLE
const RETRY_GRPC = new Set([4, 8, 10, 13, 14]);
const RETRY_HTTP = new Set([408, 425, 429, 500, 502, 503, 504]);
const RETRY_NAMES = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'backendError',
  'ratelimited', // Slack
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'EPIPE',
  'deadline-exceeded',
  'resource-exhausted',
  'unavailable',
  'aborted',
]);

const statusOf = (err) => err?.status ?? err?.statusCode ?? err?.response?.status ?? err?.code;

export function isRetryable(err) {
  if (!err) return false;
  if (typeof err.retryable === 'boolean') return err.retryable;
  const status = statusOf(err);
  if (typeof status === 'number' && (RETRY_HTTP.has(status) || (err.code === status && RETRY_GRPC.has(status)))) return true;
  const names = [err.code, err.reason, err.error, err.data?.error, ...(err.errors ?? []).map((e) => e?.reason)];
  // Google: 403 with reason rateLimitExceeded or userRateLimitExceeded is a quota, not a refusal
  return names.some((n) => typeof n === 'string' && RETRY_NAMES.has(n.replace(/^functions\//, '')));
}

// Retry-After from the error: our RetryLater, an HTTP header (seconds or a date), or Slack's retryAfter (seconds)
export function retryAfterMs(err, now = Date.now()) {
  if (!err) return 0;
  if (Number.isFinite(err.retryAfterMs)) return Math.max(0, err.retryAfterMs);
  const h = err.headers ?? err.response?.headers;
  const raw = (h && (typeof h.get === 'function' ? h.get('retry-after') : (h['retry-after'] ?? h['Retry-After']))) ?? err.retryAfter ?? err.data?.retryAfter;
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  if (Number.isFinite(n)) return Math.max(0, n * 1000);
  const at = Date.parse(String(raw));
  return Number.isFinite(at) ? Math.max(0, at - now) : 0;
}

// Exponential backoff with full jitter: attempt 1 waits up to base, then 2x, 4x ... capped at max.
export function backoffMs(attempt, { baseMs = 30 * 1000, maxMs = 6 * HOUR, random = Math.random } = {}) {
  const n = Math.max(1, Math.floor(attempt));
  const ceiling = Math.min(maxMs, baseMs * 2 ** Math.min(n - 1, 30));
  return Math.floor(baseMs / 2 + random() * Math.max(0, ceiling - baseMs / 2));
}

const short = (s, max = ERROR_MAX) => String(s ?? '').replace(/\s+/g, ' ').slice(0, max);
const errorText = (err) => short(err?.message ?? err);

// ---------- modes and test mode ----------

const MODE_ALIASES = {
  automatic: MODE.AUTOMATIC,
  Automatic: MODE.AUTOMATIC,
  ask: MODE.ASK,
  askfirst: MODE.ASK,
  AskFirst: MODE.ASK,
  off: MODE.OFF,
  Off: MODE.OFF,
};
// shared/settings.js said 'automatic' | 'ask' | 'off' before T03; the schemas say Automatic | AskFirst | Off
export function normaliseMode(v) {
  const m = MODE_ALIASES[v] ?? MODE_ALIASES[String(v ?? '').toLowerCase()];
  if (!m) throw new PermanentError(`unknown automation mode: ${short(v, 40)}`);
  return m;
}

// The mode that applies now. getSetting already makes a Locked key Automatic and skips a value it does not allow.
export function automationMode(cohort, trackId, key, getSetting) {
  if (!key) return MODE.AUTOMATIC; // a job that is not an automation (a rule) always runs
  return normaliseMode(getSetting(cohort, trackId ?? null, key));
}

// BUILD-PLAN: every automation starts in test mode until the team switches it on. cohort.testMode is
//   absent or true -> on everywhere; false -> off everywhere; { all?: bool, 'auto.x'?: bool } -> per automation.
export function testModeOn(cohort, automation) {
  const tm = cohort?.testMode;
  if (tm === false) return false;
  if (tm && typeof tm === 'object') {
    if (automation && typeof tm[automation] === 'boolean') return tm[automation];
    if (typeof tm.all === 'boolean') return tm.all;
  }
  return true;
}

// A dry run per automation: cohort.dryRun = { 'auto.x': true } makes its timers plan instead of act
export const dryRunOn = (cohort, automation) => !!(automation && cohort?.dryRun && cohort.dryRun[automation] === true);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

// LOGIC 3.3 rule 8: in test mode every message goes to the team, marked TEST. Never falls back to the real recipient.
export function testModeMessage(msg, teamEmails) {
  const team = list(teamEmails).filter((e) => typeof e === 'string' && EMAIL.test(e));
  if (!team.length) throw new PermanentError('test mode is on and the cohort has no team address to send to');
  const subject = String(msg?.subject ?? '');
  return {
    ...msg,
    to: team,
    cc: [],
    bcc: [],
    subject: subject.startsWith('TEST: ') ? subject : `TEST: ${subject}`,
    testMode: true,
    originalTo: list(msg?.to),
  };
}

// Test accounts use the admin's own address with a plus tag, so Google's invites reach only the admin
export function testAddress(adminEmail, tag) {
  const m = /^([^\s@+]+)(?:\+[^\s@]*)?@([^\s@]+)$/.exec(String(adminEmail ?? ''));
  if (!m) throw new TypeError('testAddress: not an email address');
  const t = String(tag ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
  if (!t) throw new TypeError('testAddress: an empty tag');
  return `${m[1]}+${t}@${m[2]}`;
}

// ---------- time values (numbers, Dates and Firestore Timestamps all read the same) ----------

export function toMs(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'string') {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

// ---------- rate limits ----------

// Fixed windows in Firestore, so every function instance shares the count. Returns 0 and counts the call when every
// window has room; otherwise counts nothing and returns how long until the fullest window opens again.
export async function takeRate(db, provider, now, limits = LIMITS) {
  const windows = limits[provider];
  if (!windows || !windows.length) return 0;
  const refs = windows.map(({ windowMs }) => {
    const n = Math.floor(now / windowMs);
    return { ref: db.collection(RATE).doc(`${provider}_${windowMs}_${n}`), end: (n + 1) * windowMs, windowMs };
  });
  return db.runTransaction(async (tx) => {
    const snaps = [];
    for (const r of refs) snaps.push(await tx.get(r.ref));
    let wait = 0;
    snaps.forEach((s, i) => {
      const count = (s.exists && s.data().count) || 0;
      if (count >= windows[i].max) wait = Math.max(wait, refs[i].end - now);
    });
    if (wait > 0) return wait;
    snaps.forEach((s, i) => {
      const count = (s.exists && s.data().count) || 0;
      // expireAt: a TTL policy on this field deletes old windows
      tx.set(refs[i].ref, { provider, count: count + 1, windowEnd: refs[i].end, expireAt: new Date(refs[i].end + DAY) });
    });
    return 0;
  });
}

// ---------- the runner ----------

const OBJECT_REF = /^[a-zA-Z]+\/[A-Za-z0-9_-]{1,200}$/;
const JOB_NAME = /^[a-z][A-Za-z0-9]{0,59}$/;
const SYSTEM = 'system';

function checkInput(input) {
  const { job, objectRef, version, cohortId } = input ?? {};
  if (typeof job !== 'string' || !JOB_NAME.test(job)) throw new PermanentError(`bad job name: ${short(job, 60)}`);
  if (typeof objectRef !== 'string' || !OBJECT_REF.test(objectRef)) throw new PermanentError(`bad object: ${short(objectRef, 60)}`);
  if (!Number.isSafeInteger(version) || version < 0) throw new PermanentError(`bad version: ${short(version, 20)}`);
  if (typeof cohortId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(cohortId)) throw new PermanentError(`bad cohort: ${short(cohortId, 60)}`);
  const objectId = objectRef.split('/')[1];
  return { ...input, objectId, key: jobKey(objectId, job, version) };
}

const safeId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
const approvalId = (kind, objectRef) => `${kind}_${safeId(objectRef)}`.slice(0, 200);

// JSON safe and small, for the ledger
function summary(v, max = RESULT_MAX) {
  if (v === undefined) return null;
  try {
    const s = JSON.stringify(v);
    if (s === undefined) return null;
    return s.length <= max ? JSON.parse(s) : { truncated: true, text: s.slice(0, max) };
  } catch {
    return { text: short(v, max) };
  }
}

const SPEC_KEYS = new Set(['run', 'plan', 'automation', 'provider', 'approval', 'version', 'onGiveUp', 'maxAttempts', 'maxAgeMs', 'backoff', 'urgent']);

export function createJobRunner(deps) {
  const { db, queue, writeEvent, getSetting } = deps ?? {};
  if (!db || typeof db.runTransaction !== 'function') throw new TypeError('createJobRunner: db is required');
  if (!queue || typeof queue.enqueue !== 'function') throw new TypeError('createJobRunner: queue is required');
  if (typeof writeEvent !== 'function') throw new TypeError('createJobRunner: writeEvent is required');
  if (typeof getSetting !== 'function') throw new TypeError('createJobRunner: getSetting is required');
  const now = deps.now ?? (() => Date.now());
  const random = deps.random ?? Math.random;
  const limits = deps.limits ?? LIMITS;
  const leaseMs = deps.leaseMs ?? DEFAULT_LEASE_MS;
  const log = deps.logger ?? { info() {}, warn() {}, error() {} };
  const teamEmails = deps.teamEmails ?? ((cohort) => cohort?.testRecipients ?? []);
  const handlers = new Map();

  const jobRef = (key) => db.collection(JOBS).doc(taskName(key));
  const event = (tx, input) => writeEvent(tx, { actor: SYSTEM, ...input }, { db });

  function register(job, spec) {
    if (!JOB_NAME.test(job ?? '')) throw new TypeError(`register: bad job name ${short(job, 60)}`);
    if (handlers.has(job)) throw new TypeError(`register: ${job} is already registered`);
    if (!spec || typeof spec.run !== 'function') throw new TypeError(`register: ${job} needs run(ctx)`);
    for (const k of Object.keys(spec)) if (!SPEC_KEYS.has(k)) throw new TypeError(`register: ${job} has an unknown option ${k}`);
    if (spec.provider && !limits[spec.provider]) throw new TypeError(`register: ${job} names an unknown provider ${spec.provider}`);
    if (spec.automation) getSetting(null, null, spec.automation); // an unknown key throws now, not at 3 am
    if (spec.approval && !(spec.approval.kind && spec.approval.power)) throw new TypeError(`register: ${job} approval needs kind and power`);
    handlers.set(job, Object.freeze({ ...spec }));
    return runner;
  }

  const specOf = (job) => {
    const s = handlers.get(job);
    if (!s) throw new PermanentError(`no handler for job ${job}`);
    return s;
  };

  async function enqueue(payload, id, runAt) {
    const t = now();
    const at = Math.min(Math.max(runAt, t), t + MAX_AHEAD_MS);
    try {
      await queue.enqueue(payload, { id, scheduleTime: new Date(at) });
      return true;
    } catch (e) {
      // the same id twice is the same job: Cloud Tasks keeps names for about an hour after they run
      if (/task-already-exists|already exists/i.test(`${e?.code} ${e?.message}`)) return false;
      throw e;
    }
  }

  // ---- schedule: one ledger entry and one task per key ----
  async function schedule(input) {
    const j = checkInput(input);
    specOf(j.job);
    const runAt = toMs(j.runAt);
    if (runAt == null) throw new PermanentError('schedule: runAt is required');
    const ref = jobRef(j.key);
    const created = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (s.exists) return false;
      tx.set(ref, {
        key: j.key,
        job: j.job,
        objectRef: j.objectRef,
        version: j.version,
        cohortId: j.cohortId,
        trackId: j.trackId ?? null,
        data: summary(j.data ?? null),
        status: STATUS.SCHEDULED,
        runAt: new Date(runAt),
        attempts: 0,
        fires: 0,
        createdAt: new Date(now()),
        updatedAt: new Date(now()),
      });
      return true;
    });
    const payload = { job: j.job, objectRef: j.objectRef, version: j.version, cohortId: j.cohortId, trackId: j.trackId ?? null, runAt, data: j.data ?? null };
    // enqueue even when the ledger was there: a crash between the two must not lose the task (the id dedupes it)
    await enqueue(payload, taskName(j.key), runAt);
    return { key: j.key, id: taskName(j.key), created };
  }

  // ---- cancel ----
  async function cancel(input) {
    const j = checkInput(input);
    const ref = jobRef(j.key);
    const was = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists || FINAL.has(s.data().status)) return s.exists ? s.data().status : null;
      tx.update(ref, { status: STATUS.CANCELLED, updatedAt: new Date(now()), reason: short(input.reason ?? 'cancelled') });
      return STATUS.CANCELLED;
    });
    if (typeof queue.delete === 'function') {
      try {
        await queue.delete(taskName(j.key));
      } catch (e) {
        if (!/not-found|NOT_FOUND|not found/i.test(`${e?.code} ${e?.message}`)) log.warn('cancel: task not deleted', errorText(e));
      }
    }
    return { key: j.key, status: was };
  }

  // ---- the context a handler gets ----
  async function loadContext(j, spec, { dryRun = false, approval = null } = {}) {
    const cohortSnap = await db.collection('cohorts').doc(j.cohortId).get();
    if (!cohortSnap.exists) throw new PermanentError(`cohort ${j.cohortId} not found`);
    // the team's test addresses live in cohortPrivate/{id} (server only, rules); the context sees them on the cohort
    const priv = (await db.collection('cohortPrivate').doc(j.cohortId).get().catch(() => null))?.data?.() ?? {};
    const cohort = { ...cohortSnap.data(), ...(Array.isArray(priv.testRecipients) ? { testRecipients: priv.testRecipients } : {}) };
    const mode = automationMode(cohort, j.trackId, spec.automation, getSetting);
    const testMode = testModeOn(cohort, spec.automation);
    const team = teamEmails(cohort);
    return {
      key: j.key,
      job: j.job,
      objectRef: j.objectRef,
      objectId: j.objectId,
      version: j.version,
      cohortId: j.cohortId,
      trackId: j.trackId ?? null,
      data: j.data ?? null,
      cohort,
      mode,
      testMode,
      teamEmails: list(team),
      dryRun,
      approval,
      actor: SYSTEM, // the person who decided, once an approval runs
      reason: null,
      attempt: j.attempt ?? 1,
      now: now(),
      db,
      // log the handler's change in its own transaction; the key makes a retried run fail instead of logging twice
      writeEvent: (tx, input) => event(tx, { cohortId: j.cohortId, ...input }),
      // every outgoing message goes through this: in test mode it reaches the team only, marked TEST
      message: (msg) => (testMode ? testModeMessage(msg, team) : { ...msg, testMode: false }),
    };
  }

  async function currentVersion(ctx, spec) {
    if (spec.version) return spec.version(ctx);
    const snap = await db.doc(ctx.objectRef).get();
    if (!snap.exists) return null;
    return snap.data().version ?? 0;
  }

  // ---- dispatch: what the Cloud Task calls ----
  async function dispatch(payload, { actor = null } = {}) {
    let j;
    try {
      j = checkInput(payload);
    } catch (e) {
      log.error('job: bad payload, dropped', errorText(e));
      return { status: 'invalid', error: errorText(e) };
    }
    const spec = handlers.get(j.job);
    const ref = jobRef(j.key);
    if (!spec) {
      await markFinal(ref, STATUS.FAILED, { lastError: `no handler for job ${j.job}` });
      return { key: j.key, status: STATUS.FAILED, reason: 'no handler' };
    }
    const t = now();

    // a job set more than 30 days ahead, or fired early: hop until its time
    const runAt = toMs(payload.runAt) ?? t;
    if (runAt > t + EARLY_MS) {
      const hop = (payload.hop ?? 0) + 1;
      await enqueue({ ...payload, hop }, taskName(`${j.key}:h${runAt}:${hop}`), runAt);
      return { key: j.key, status: 'hop', hop };
    }

    let ctx;
    try {
      ctx = await loadContext(j, spec, { dryRun: false });
    } catch (e) {
      // nothing ran yet: a missing cohort or a bad mode stops here, anything else is Cloud Tasks' own retry
      if (e instanceof PermanentError) return fail(ref, j, null, spec, e, 1);
      throw e;
    }

    // I42: an old version does nothing; a deleted object does nothing
    const current = await currentVersion(ctx, spec);
    if (current === null || current === undefined) return skip(ref, j, 'gone');
    if (!isCurrent(j.key, current)) return skip(ref, j, 'stale');

    // the automation mode, read at fire time (the team may have changed it since the job was set)
    let approval = null;
    if (ctx.mode === MODE.OFF) {
      // Off wins, even over an approval decided before the team turned the automation off
      return skip(ref, j, 'off');
    } else if (payload.approvalId) {
      approval = await readApproval(payload.approvalId, j);
      if (!approval) return skip(ref, j, 'approval not waiting');
      if (actor) approval.actor = actor;
      else if (payload.approver && typeof payload.approver.uid === 'string') approval.actor = payload.approver; // a retry keeps who approved
    } else if (ctx.mode === MODE.ASK) {
      if (dryRunOn(ctx.cohort, spec.automation)) return recordDryRun(ref, j, ctx, spec);
      return askFirst(ref, j, ctx, spec);
    }
    ctx.approval = approval;
    if (approval?.actor) {
      ctx.actor = approval.actor;
      ctx.reason = `approved ${approval.kind}`;
    }

    if (!approval && dryRunOn(ctx.cohort, spec.automation)) return recordDryRun(ref, j, ctx, spec);

    // claim: one run at a time per key; a finished key never runs again (Cloud Tasks is at least once)
    const claim = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const d = s.exists ? s.data() : null;
      if (d && FINAL.has(d.status)) return { ok: false, reason: 'duplicate', status: d.status };
      if (d && d.status === STATUS.RUNNING && (toMs(d.leaseUntil) ?? 0) > t) return { ok: false, reason: 'busy' };
      const attempts = (d?.attempts ?? 0) + 1;
      const fires = (d?.fires ?? 0) + 1;
      const firstRunAt = toMs(d?.firstRunAt) ?? t;
      const base = d ? {} : { key: j.key, job: j.job, objectRef: j.objectRef, version: j.version, cohortId: j.cohortId, trackId: j.trackId ?? null, createdAt: new Date(t) };
      tx.set(ref, { ...base, status: STATUS.RUNNING, attempts, fires, firstRunAt: new Date(firstRunAt), leaseUntil: new Date(t + leaseMs), updatedAt: new Date(t) }, { merge: true });
      return { ok: true, attempts, fires, firstRunAt };
    });
    if (!claim.ok) return { key: j.key, status: claim.status ?? 'busy', reason: claim.reason };
    ctx.attempt = claim.attempts;

    // the rate limit: wait without counting an attempt
    if (spec.provider) {
      const wait = await takeRate(db, spec.provider, t, limits);
      if (wait > 0) {
        const at = t + wait + Math.floor(random() * 1000);
        await db.runTransaction(async (tx) => {
          tx.set(ref, { status: STATUS.SCHEDULED, attempts: claim.attempts - 1, runAt: new Date(at), leaseUntil: null, updatedAt: new Date(t), lastError: `rate limit ${spec.provider}` }, { merge: true });
        });
        await enqueue({ ...payload, runAt: at, hop: 0 }, taskName(`${j.key}:f${claim.fires}`), at);
        return { key: j.key, status: 'rateLimited', retryAt: at };
      }
    }

    let result;
    try {
      result = await spec.run(ctx);
    } catch (e) {
      return fail(ref, j, ctx, spec, e, claim.attempts, claim);
    }

    await db.runTransaction(async (tx) => {
      const aRef = approval ? db.collection(APPROVALS).doc(approval.id) : null;
      const a = aRef ? await tx.get(aRef) : null;
      tx.set(ref, { status: STATUS.DONE, result: summary(result), leaseUntil: null, lastError: null, doneAt: new Date(now()), updatedAt: new Date(now()) }, { merge: true });
      if (a?.exists && a.data().state === 'Waiting') {
        tx.update(aRef, { state: 'Done', doneAt: new Date(now()) });
        event(tx, {
          cohortId: j.cohortId,
          type: 'approval.done',
          actor: approval.actor ?? SYSTEM,
          object: `${APPROVALS}/${approval.id}`,
          before: { state: 'Waiting' },
          after: { state: 'Done' },
          key: `${approval.id}:done:${j.version}`,
        });
      }
    });
    return { key: j.key, status: STATUS.DONE, result };
  }

  async function markFinal(ref, status, extra = {}) {
    await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (s.exists && FINAL.has(s.data().status)) return;
      tx.set(ref, { status, leaseUntil: null, updatedAt: new Date(now()), ...extra }, { merge: true });
    });
  }

  async function skip(ref, j, reason) {
    await markFinal(ref, STATUS.SKIPPED, { reason, key: j.key, job: j.job, objectRef: j.objectRef, version: j.version, cohortId: j.cohortId });
    return { key: j.key, status: STATUS.SKIPPED, reason };
  }

  async function fail(ref, j, ctx, spec, err, attempts, claim = null) {
    const t = now();
    const firstRunAt = claim?.firstRunAt ?? t;
    const maxAttempts = spec?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const maxAgeMs = spec?.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    const wait = Math.max(retryAfterMs(err, t), backoffMs(attempts, { ...(spec?.backoff ?? {}), random }));
    const retryAt = t + wait;
    if (isRetryable(err) && attempts < maxAttempts && retryAt - firstRunAt <= maxAgeMs) {
      await db.runTransaction(async (tx) => {
        tx.set(ref, { status: STATUS.SCHEDULED, runAt: new Date(retryAt), leaseUntil: null, lastError: errorText(err), updatedAt: new Date(t) }, { merge: true });
      });
      const payload = { job: j.job, objectRef: j.objectRef, version: j.version, cohortId: j.cohortId, trackId: j.trackId ?? null, data: j.data ?? null, runAt: retryAt, hop: 0 };
      // an approved job keeps its approval (and its approver) on a retry, or the retry would ask again (G19, M1)
      if (j.approvalId) {
        payload.approvalId = String(j.approvalId);
        const by = ctx?.approval?.actor;
        if (by && typeof by.uid === 'string') payload.approver = by;
      }
      await enqueue(payload, taskName(`${j.key}:f${claim?.fires ?? attempts}`), retryAt);
      log.warn('job: retry', j.key, attempts, errorText(err));
      return { key: j.key, status: 'retry', attempt: attempts, retryAt };
    }
    // given up: the ledger says why, the event log has it, and the job's own fallback tells the team
    await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (s.exists && FINAL.has(s.data().status)) return;
      tx.set(ref, { status: STATUS.FAILED, leaseUntil: null, lastError: errorText(err), updatedAt: new Date(t) }, { merge: true });
      event(tx, {
        cohortId: j.cohortId,
        type: 'job.fail',
        object: j.objectRef,
        after: { job: j.job, version: j.version, attempts },
        reason: errorText(err),
        key: `${j.key}:fail`,
      });
    });
    log.error('job: failed', j.key, attempts, errorText(err));
    if (spec?.onGiveUp && ctx) {
      try {
        await spec.onGiveUp(ctx, err);
      } catch (e) {
        log.error('job: onGiveUp failed', j.key, errorText(e));
      }
    }
    return { key: j.key, status: STATUS.FAILED, attempt: attempts, error: errorText(err) };
  }

  // ---- Ask me first ----
  async function askFirst(ref, j, ctx, spec) {
    const kind = spec.approval?.kind ?? j.job;
    const power = spec.approval?.power ?? null;
    const prepared = spec.plan ? summary(await spec.plan({ ...ctx, dryRun: true })) : null;
    const id = approvalId(kind, j.objectRef);
    const aRef = db.collection(APPROVALS).doc(id);
    const out = await db.runTransaction(async (tx) => {
      const a = await tx.get(aRef);
      const s = await tx.get(ref);
      if (s.exists && FINAL.has(s.data().status)) return { status: s.data().status, reason: 'duplicate' };
      const d = a.exists ? a.data() : null;
      // the same version already decided: Declined or Done stay so; never ask twice about one thing
      if (d && d.state !== 'Waiting' && d.key === j.key) return { status: STATUS.SKIPPED, reason: `approval ${d.state}` };
      const doc = {
        kind,
        cohortId: j.cohortId,
        trackId: j.trackId ?? null,
        subject: j.objectRef,
        job: j.job,
        key: j.key,
        version: j.version,
        data: summary(j.data ?? null),
        prepared,
        powerNeeded: power,
        state: 'Waiting',
        askAgainAt: null,
        updatedAt: new Date(now()),
      };
      if (d && d.state === 'Waiting') {
        // I30: one Waiting item per subject and kind; a newer version replaces what it holds
        if (d.key === j.key) return { status: STATUS.WAITING, approvalId: id, reason: 'already waiting' };
        tx.update(aRef, doc);
        event(tx, { cohortId: j.cohortId, type: 'approval.update', object: `${APPROVALS}/${id}`, before: { key: d.key }, after: { key: j.key }, key: `${j.key}:ask` });
      } else {
        tx.set(aRef, { ...doc, createdAt: new Date(now()) });
        event(tx, { cohortId: j.cohortId, type: 'approval.create', object: `${APPROVALS}/${id}`, before: d ? { state: d.state } : null, after: { state: 'Waiting', kind }, key: `${j.key}:ask` });
      }
      tx.set(ref, { key: j.key, job: j.job, objectRef: j.objectRef, version: j.version, cohortId: j.cohortId, status: STATUS.WAITING, approvalId: id, updatedAt: new Date(now()) }, { merge: true });
      return { status: STATUS.WAITING, approvalId: id };
    });
    return { key: j.key, ...out };
  }

  async function readApproval(id, j) {
    const a = await db.collection(APPROVALS).doc(String(id)).get();
    if (!a.exists) return null;
    const d = a.data();
    if (d.state !== 'Waiting' || d.key !== j.key) return null;
    return { id: a.id ?? String(id), ...d };
  }

  // The team approved: run the held job now. The caller (a callable) has checked approve + powerNeeded (LOGIC 3.1).
  async function approve(id, actor) {
    const a = await db.collection(APPROVALS).doc(String(id)).get();
    if (!a.exists) throw new PermanentError('approval not found');
    const d = a.data();
    if (d.state !== 'Waiting') return { status: STATUS.SKIPPED, reason: `approval ${d.state}` };
    const ref = jobRef(d.key);
    // the job left Waiting so the claim can take it
    await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (s.exists && s.data().status === STATUS.WAITING) tx.update(ref, { status: STATUS.SCHEDULED, updatedAt: new Date(now()) });
    });
    const approvalActor = actor && typeof actor.uid === 'string' ? actor : SYSTEM;
    const payload = { job: d.job, objectRef: d.subject, version: d.version, cohortId: d.cohortId, trackId: d.trackId ?? null, data: d.data ?? null, runAt: now(), approvalId: String(id) };
    return dispatch(payload, { actor: approvalActor });
  }

  // ---- dry run: everything read, nothing written ----
  async function dryRun(input) {
    const j = checkInput(input);
    const spec = specOf(j.job);
    const ctx = await loadContext(j, spec, { dryRun: true });
    const current = await currentVersion(ctx, spec);
    const stale = current === null || current === undefined ? 'gone' : isCurrent(j.key, current) ? null : 'stale';
    const plan = spec.plan ? await spec.plan(ctx) : null;
    const would = stale ? 'skip' : ctx.mode === MODE.OFF ? 'skip' : ctx.mode === MODE.ASK ? 'ask' : 'run';
    return { key: j.key, mode: ctx.mode, testMode: ctx.testMode, would, reason: stale ?? (ctx.mode === MODE.OFF ? 'off' : null), plan };
  }

  async function recordDryRun(ref, j, ctx, spec) {
    const plan = spec.plan ? await spec.plan({ ...ctx, dryRun: true }) : null;
    // the timer is used up: a dry run records what it would have done, so the team can read it, and acts on nothing
    await markFinal(ref, STATUS.DRY_RUN, { reason: 'dry run', plan: summary(plan), key: j.key, job: j.job, objectRef: j.objectRef, version: j.version, cohortId: j.cohortId });
    return { key: j.key, status: STATUS.DRY_RUN, plan };
  }

  // ---- Cloud Scheduler: once per period, however often (or late) the scheduler fires ----
  function cron(name, { everyMinutes }, fn) {
    if (!JOB_NAME.test(name ?? '')) throw new TypeError(`cron: bad name ${short(name, 60)}`);
    if (!Number.isInteger(everyMinutes) || everyMinutes < 1) throw new TypeError('cron: everyMinutes must be a whole number');
    const period = everyMinutes * MINUTE;
    return async () => {
      const t = now();
      const start = Math.floor(t / period) * period;
      const key = `cron:${name}:${new Date(start).toISOString()}`;
      const ref = db.collection(JOBS).doc(taskName(key));
      const claim = await db.runTransaction(async (tx) => {
        const s = await tx.get(ref);
        const d = s.exists ? s.data() : null;
        if (d && d.status === STATUS.DONE) return false;
        if (d && d.status === STATUS.RUNNING && (toMs(d.leaseUntil) ?? 0) > t) return false;
        tx.set(ref, { key, job: name, status: STATUS.RUNNING, attempts: (d?.attempts ?? 0) + 1, periodStart: new Date(start), leaseUntil: new Date(t + leaseMs), updatedAt: new Date(t) }, { merge: true });
        return true;
      });
      if (!claim) return { key, status: 'duplicate' };
      try {
        const result = await fn({ now: t, periodStart: start, key, runner });
        await db.runTransaction(async (tx) => {
          tx.set(ref, { status: STATUS.DONE, result: summary(result), leaseUntil: null, updatedAt: new Date(now()) }, { merge: true });
        });
        return { key, status: STATUS.DONE, result };
      } catch (e) {
        await db.runTransaction(async (tx) => {
          tx.set(ref, { status: STATUS.FAILED, leaseUntil: null, lastError: errorText(e), updatedAt: new Date(now()) }, { merge: true });
        });
        throw e; // the scheduler's own retry config tries the period again; Failed lets it claim
      }
    };
  }

  // dispatch from outside never carries an actor: only approve() passes the person who decided
  const runner = { register, schedule, cancel, dispatch: (p) => dispatch(p), dryRun, approve, cron, handlers };
  return runner;
}

// ---------- the Firebase bindings (loaded only when used, so the runner itself stays testable offline) ----------

// The Cloud Tasks queue of one task function, through firebase-admin (already a dependency): no new package.
export function cloudTasksQueue(functionName) {
  let q;
  const get = async () => {
    if (!q) {
      const { getFunctions } = await import('firebase-admin/functions');
      q = getFunctions().taskQueue(functionName);
    }
    return q;
  };
  return {
    async enqueue(payload, opts) {
      return (await get()).enqueue(payload, opts);
    },
    async delete(id) {
      return (await get()).delete(id);
    },
  };
}

// The task function every job fires through. Our runner retries with its own backoff and returns normally, so Cloud
// Tasks retries only a crash (a thrown error or a timeout). maxConcurrentDispatches keeps bursts small.
export async function taskFunction(getRunner, opts = {}) {
  const { onTaskDispatched } = await import('firebase-functions/tasks');
  return onTaskDispatched(
    {
      retryConfig: { maxAttempts: 5, minBackoffSeconds: 60, maxBackoffSeconds: 3600 },
      rateLimits: { maxConcurrentDispatches: 6, maxDispatchesPerSecond: 5 },
      timeoutSeconds: 540,
      ...opts,
    },
    async (req) => {
      const res = await (await getRunner()).dispatch(req.data);
      if (res?.status === 'invalid') return; // never retry a payload we can not read
    },
  );
}

// A Cloud Scheduler function that runs fn once per period through runner.cron
export async function scheduleFunction(getRunner, name, { everyMinutes, timeZone = 'UTC', ...opts }, fn) {
  const { onSchedule } = await import('firebase-functions/scheduler');
  let handler;
  return onSchedule({ schedule: `every ${everyMinutes} minutes`, timeZone, retryCount: 2, ...opts }, async () => {
    handler ??= (await getRunner()).cron(name, { everyMinutes }, fn);
    await handler();
  });
}

// The runner wired to the real helpers. shared/ reaches the functions through tools/bundle-shared.mjs.
export async function defaultRunner(deps = {}) {
  const [{ getFirestore }, { writeEvent }, { getSetting }] = await Promise.all([
    import('firebase-admin/firestore'),
    import('./events.js'),
    import('../../shared/settings.js'),
  ]);
  return createJobRunner({
    db: getFirestore(),
    queue: cloudTasksQueue(deps.functionName ?? 'cohortJobs'),
    writeEvent,
    getSetting,
    ...deps,
  });
}
