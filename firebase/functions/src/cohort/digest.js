// The nameless feedback digest to facilitators (2.11, gap filler G12; LOGIC.md 3.1 automation 42 `auto.digest`, E53,
// 4.3 "Read the digest", "Hide a comment from the facilitator", "See who sent a form", I26, I27, section 6 case 14 and
// 65; SPEC "Feedback" and B8; DECISIONS-v3 R12 "Feedback is always anonymous to facilitators"; review facilitator F5,
// F18, F28).
//
//   planDigest(...)     pure: which digest one session feeds (digests/{groupId}_{weekKey}) and when it is built
//   gather(...)         pure: the group's sessions a digest covers now (Final windows not yet in a sent, skipped,
//                       held or approved digest), and the sessions still to come
//   compose(...)        pure: the digest from the answers, through T28's buildDigest (so the facilitator page and
//                       the email agree), plus the worked / better / other lists and the preparation line
//   scheduleDigest      E53 timer for one session: digestBuild at the digest day and hour in the facilitators' zones
//   jobs.build          writes the digests/ record: RolledOver (under digest.minAnswers), Skipped (the last one, still
//                       under), ToApprove (Ask me first), or Ready, then one digestSend per regular facilitator
//   jobs.send           one email to one facilitator, in their zone, through the cohort templates; Sent on the first
//   callables           digestPreview, digestList, digestApprove, digestSkip for the admin Feedback screen
//   approvalHandlers    { digest: { approve, decline } } for admin-api.js (Needs you) so Approve and Decline land here
//
// The digest (LOGIC E53, case 65): Sunday 10:00 (digest.day, digest.hour) in each facilitator's zone it covers the
// answers of the group's instances whose windows went Final and that no earlier digest covered. Only from
// digest.minAnswers (4) answers (I27). Fewer roll over (RolledOver): those sessions stay uncovered and the next digest
// lists them again; the record that finally covers them turns the old ones Covered. The last digest of a group goes on
// the digest day after its last session, or is Skipped if still under the minimum. Cadence (digest.cadence): weekly,
// eachSession (when the window closes), end (one after the last session), off. Mode (auto.digest): Automatic, Ask me
// first (ToApprove until the team approves or skips it) or Off (nothing is built; T28 then shows names at the digest
// hour, its X20 rule).
//
// No names, ever (R12, I26): only values, void and hiddenFromFacilitator of each answer reach compose; uids, names,
// times and the order of arrival never reach a digest record, an email or an event. A comment the team hid is left
// out with no count (F28). The "docs" answer goes to the course team only and is never quoted. A visitor's answer
// counts in the digest of the group they visited (the answer belongs to that session). Who gets it: the group's
// regular facilitators (group.facilitatorUids) at send time, never substitutes (T28 E53, case 14: a new lead gets it).
//
// Everything outside this file comes in through deps (BUILD-BRIEF: no real Google, email or Firebase here):
//   db          Firestore-like: doc(path) -> { get() }; collection(name).where(f, op, v).get() -> { docs };
//               runTransaction(fn) with tx.get(ref), tx.set(ref, d), tx.update(ref, patch)
//   now()       server time in ms (UTC)
//   writeEvent  (tx, { cohortId, type, actor, object, before, after, reason, key? })   T02, same transaction
//   jobs        enqueue({ key, name, runAt, payload }) (idempotent by key), as checkin.js uses T04
//   mail        send({ template, cohortId, uid, zone, data, testMode, dedupeKey }) (T04 mail helper, T22 templates)
//   approvals   optional (admin-api.js): add(tx, { kind, cohortId, subject, payload, preview, powerNeeded, href }),
//               resolve(tx, { kind, subject, by, reason, cohortId })
//   actorFor    optional (auth, cohortId) -> { uid, admin, powers }; defaults to attendance.js resolveActor: the team.js
//               rule (an operator's powers count only with 2-step and before accessEndsAt; REVIEW-CODE-3 M1)
//   twoStep     optional (auth) -> bool, team.js defaultTwoStep
// Windows are T24's windows/{sessionId} (one path, INTEGRATION-ALL C20), so a stretch or a reopen holds the digest.
//   org         { homeZone } (R8: never written in code)
//
// Stored (server only; the browser reads digests through T28's facilitatorDashboard and these callables):
//   digests/{groupId}_{weekKey}   weekKey: the digest date in the group's zone (weekly), s{number} (eachSession) or
//                                 end. { cohortId, groupId, trackId, weekKey, cadence, date, sessionIds,
//                                 sessionNumbers, state, answerCount, minAnswers, scores { value, facilitation },
//                                 quotes, worked, better, other, prepLine, mode, testMode, builtAt, due { uid: at },
//                                 sentTo { uid: at }, sentAt, approvedBy, approvedAt, skippedBy, skippedAt,
//                                 skipReason, coveredBy, version }
//   state: RolledOver | ToApprove | Ready | Sent | Skipped | Covered (T28 reads Sent, Skipped, RolledOver)

import { getSetting } from '../../shared/settings.js';
import { atLocalTime, feedbackWindow, formatDateTime, isZone, localDate } from '../../shared/time.js';
import { resolveActor } from './attendance.js';
import { buildDigest, FD, ms, nextWeekdayAt, firstName } from './facilitator-dashboard.js';
import { dryRunOn, MODE, normaliseMode, testModeOn } from './jobs.js';
import { dedupeKey, jobKey } from './keys.js';

const MINUTE = 60 * 1000;
// T02 writeEvent with { db } (INTEGRATION-ALL C08); a bound writer ignores it
const ev = (deps, tx, e) => deps.writeEvent(tx, e, { db: deps.db });
const HOUR = 60 * MINUTE;

export const COLLECTION = 'digests';
export const AUTOMATION = 'auto.digest';
export const POWER = 'feedback';
export const APPROVAL_KIND = 'digest';
// T22 / G3: src/emails/cohort/templates.mjs resolves this to cohort-feedback-digest
export const TEMPLATE = 'cohort/feedbackDigest';
export const JOB_NAMES = Object.freeze({ build: 'digestBuild', send: 'digestSend' });
export const STATE = Object.freeze({
  ROLLED: 'RolledOver',
  ASK: 'ToApprove',
  READY: 'Ready',
  SENT: 'Sent',
  SKIPPED: 'Skipped',
  COVERED: 'Covered',
});
// a session in a digest in one of these states is taken: it never goes into another digest
const CLAIMED = [STATE.ASK, STATE.READY, STATE.SENT, STATE.SKIPPED];
// dealt with: names of who sent show on the facilitator page (X20)
const DONE = [STATE.SENT, STATE.SKIPPED];
const GONE_STATUSES = ['Cancelled', 'Dropped'];

export const DIGEST = Object.freeze({
  retryHours: 6, // the anchor session's window is not Final yet (no check-in): look again after this
  maxRetries: 8, // then build with what is there (48 hours, past checkin.deadlineHours)
  maxList: 12, // quotes kept per list in the record and the email
  maxReason: 500,
});

const SYSTEM = 'system';
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const str = (x, max = 200) => (typeof x === 'string' ? x.trim().slice(0, max) : '');

export class DigestError extends Error {
  constructor(code, message = code, details) {
    super(message);
    this.name = 'DigestError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
const HTTPS = {
  unauthenticated: 'unauthenticated',
  'not-found': 'not-found',
  'not-allowed': 'permission-denied',
  conflict: 'permission-denied',
  'bad-input': 'invalid-argument',
  'already-sent': 'failed-precondition',
  'wrong-state': 'failed-precondition',
};
export function toHttpsError(e, HttpsError) {
  if (e instanceof DigestError) return new HttpsError(HTTPS[e.code] || 'failed-precondition', e.code, { code: e.code, ...(e.details || {}) });
  return e;
}

// ---------- settings ----------

export function digestSettings(cohort, trackId) {
  const get = (k) => getSetting(cohort, trackId ?? null, k);
  let mode;
  try {
    mode = normaliseMode(get(AUTOMATION));
  } catch {
    mode = MODE.OFF;
  }
  const cadence = get('digest.cadence');
  return { mode, cadence, day: get('digest.day'), hour: get('digest.hour'), minAnswers: get('digest.minAnswers'), on: mode !== MODE.OFF && cadence !== 'off' };
}

function homeZone(deps, cohort) {
  const z = cohort?.homeZone || deps.org?.homeZone;
  if (!isZone(z)) throw new Error('digest: the org home zone is not set (org.homeZone)');
  return z;
}
const zoneFrom = (fallback, ...candidates) => candidates.find((z) => isZone(z)) || fallback;

// The close of one instance's window: the stored window (T24) or the settings
export function closesOf(session, cohort, win) {
  const stored = ms(win?.extendedUntil) ?? ms(win?.closesAt);
  if (stored != null) return stored;
  const start = ms(session?.startsAt);
  if (start == null) return null;
  return feedbackWindow(start, getSetting(cohort, session.trackId ?? null, 'feedback.windowHours')).closesAt;
}

// Final, Void or open, from the stored window; without one (T24 not run), a Held or PresumedHeld instance whose
// window has closed counts as Final and a Not held one as Void (I21: never in a digest)
export function windowState(session, win, closesAt, now) {
  if (win?.state) return win.state;
  if (session?.status === 'NotHeld') return 'Void';
  if (['Held', 'PresumedHeld'].includes(session?.status) && closesAt != null && closesAt <= now) return 'Final';
  return 'Open';
}

// ---------- the plan for one session (pure) ----------

/**
 * Which digest a session feeds, and when it is built.
 *   session { id, groupId, cohortId, trackId, number, startsAt }, cohort, closesAt (closesOf), groupZone,
 *   facilitatorZones [zone] (one per regular facilitator; their earliest digest hour builds it)
 * Returns null when the digest is off, else { digestId, weekKey, date, cadence, buildAt, version, payload }.
 */
export function planDigest({ session, cohort, closesAt, groupZone, facilitatorZones = [] }) {
  const set = digestSettings(cohort, session.trackId);
  if (!set.on || closesAt == null) return null;
  const g = session.groupId;
  let weekKey;
  let date = null;
  let buildAt;
  let version = 0;
  if (set.cadence === 'eachSession') {
    weekKey = `s${session.number}`;
    buildAt = closesAt;
  } else {
    // weekly and end: the digest day and hour after the window closed, as a date in the group's zone; each
    // facilitator gets it at that hour on that date in their own zone
    const at = nextWeekdayAt(closesAt, groupZone, set.day, set.hour);
    date = localDate(at, groupZone);
    weekKey = set.cadence === 'end' ? 'end' : date;
    if (set.cadence === 'end') version = (session.number ?? 0) * 100;
    const zones = facilitatorZones.filter(isZone);
    const times = (zones.length ? zones : [groupZone]).map((z) => atLocalTime(date, set.hour, z));
    buildAt = Math.max(Math.min(...times), closesAt);
  }
  const digestId = `${g}_${weekKey}`;
  return {
    digestId,
    weekKey,
    date,
    cadence: set.cadence,
    buildAt,
    version,
    payload: { cohortId: session.cohortId, groupId: g, digestId, weekKey, date, anchorSessionId: session.id, attempt: 0 },
  };
}

// Each facilitator's send time: the digest hour on the digest date in their zone (never before the build)
export function dueTimes({ cadence, date, hour }, zones, notBefore) {
  const out = {};
  for (const [uid, z] of Object.entries(zones)) out[uid] = cadence === 'eachSession' || !date ? notBefore : Math.max(atLocalTime(date, hour, z), notBefore);
  return out;
}

// ---------- what a digest covers (pure) ----------

/**
 * sessions [{ id, number, status, ... }] of one group, info { [sessionId]: { state, closesAt } }, digests of the group,
 * digestId (this one: its own sessions are not "taken"). Returns { eligible, pending, taken }.
 */
export function gather({ sessions, info, digests, digestId }) {
  const taken = new Set();
  for (const d of digests || []) if (d.id !== digestId && CLAIMED.includes(d.state)) for (const s of d.sessionIds || []) taken.add(s);
  const live = (sessions || []).filter((s) => !GONE_STATUSES.includes(s.status));
  const eligible = live.filter((s) => info[s.id]?.state === 'Final' && !taken.has(s.id)).sort((a, b) => (a.number ?? 0) - (b.number ?? 0) || (a.id < b.id ? -1 : 1));
  // still to come: a window that is not Final or Void yet (a Not held instance's new date is its own instance)
  const pending = live.filter((s) => !['Final', 'Void'].includes(info[s.id]?.state) && s.status !== 'NotHeld');
  return { eligible, pending, taken };
}

const only = (field) => (a) => ({ void: a.void, hiddenFromFacilitator: a.hiddenFromFacilitator, values: { [field]: a.values?.[field] } });
const cap = (xs) => (xs || []).slice(0, DIGEST.maxList);

/**
 * The digest from the answers (each { values, void, hiddenFromFacilitator }; nothing else is read). T28's buildDigest
 * makes the scores and the sorted quotes; the same function on one field at a time makes the email's lists.
 * prepChoices: the order of the preparation options (T23 DEFAULT_FORM), for ties.
 */
export function compose(answers, { minAnswers, prepChoices = [] } = {}) {
  const clean = (Array.isArray(answers) ? answers : []).map((a) => ({ values: a?.values || {}, void: a?.void === true, hiddenFromFacilitator: a?.hiddenFromFacilitator === true }));
  const base = buildDigest(clean, { minAnswers });
  if (base.state !== 'Ready') return { enough: false, answerCount: base.answerCount };
  const lists = {};
  for (const f of FD.quoteFields) lists[f] = cap(buildDigest(clean.map(only(f)), { minAnswers }).quotes);
  // preparation: the most common choice, never a count per person
  const tally = new Map();
  for (const a of clean) {
    const v = a.void ? null : a.values.prep;
    if (typeof v === 'string' && v) tally.set(v, (tally.get(v) || 0) + 1);
  }
  const order = (x) => {
    const i = prepChoices.indexOf(x);
    return i < 0 ? prepChoices.length : i;
  };
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1] || order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))[0];
  return {
    enough: true,
    answerCount: base.answerCount,
    scores: base.scores,
    quotes: cap(base.quotes),
    worked: lists.worked,
    better: lists.better,
    other: lists.other,
    prepLine: top ? `Most often ${top[0]}` : '',
  };
}

export function sessionsLabel(nums) {
  const n = [...new Set(nums || [])].filter(Number.isFinite).sort((a, b) => a - b);
  if (!n.length) return 'This week';
  if (n.length === 1) return `Session ${n[0]}`;
  return `Sessions ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

// The facts the T22 / G3 builder (src/emails/cohort/data.mjs) turns into cohort-feedback-digest's data
export function emailFacts(digest, { cohort, trackName, groupName, firstName: first, zone, testMode, now }) {
  const score = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(1) : '');
  const label = sessionsLabel(digest.sessionNumbers);
  return {
    zone,
    now,
    testMode: testMode !== false,
    firstName: first || '',
    cohortName: str(cohort?.name, 80),
    trackName: str(trackName, 80),
    groupName: str(groupName, 80),
    sessionNumbers: [...(digest.sessionNumbers || [])],
    weeksLabel: label,
    weeksLabelLower: label.charAt(0).toLowerCase() + label.slice(1),
    answers: digest.answerCount,
    valueAvg: score(digest.scores?.value),
    runAvg: score(digest.scores?.facilitation),
    prepLine: digest.prepLine || '',
    worked: [...(digest.worked || [])],
    better: [...(digest.better || [])],
    other: [...(digest.other || [])],
    minAnswers: digest.minAnswers,
    actionPath: `/account/facilitator?cohort=${encodeURIComponent(digest.cohortId)}`,
  };
}

// ---------- reads ----------

async function readPlain(deps, path) {
  const snap = await deps.db.doc(path).get();
  return snap.exists ? snap.data() : null;
}
async function read(tx, deps, path) {
  const snap = await tx.get(deps.db.doc(path));
  return snap.exists ? snap.data() : null;
}
async function query(deps, name, field, value) {
  const q = await deps.db.collection(name).where(field, '==', value).get();
  return q.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function facilitatorZones(deps, cohort, group) {
  const fallback = zoneFrom(homeZone(deps, cohort), group?.schedule?.tz);
  const out = {};
  for (const uid of group?.facilitatorUids || []) {
    const m = await readPlain(deps, `members/${group.cohortId}_${uid}`);
    const u = await readPlain(deps, `users/${uid}`);
    out[uid] = zoneFrom(fallback, m?.tz, u?.tz);
  }
  return out;
}

// Everything a build or a preview needs about one group
async function groupState(deps, cohort, group, groupId, digestId, now) {
  const sessions = await query(deps, 'sessions', 'groupId', groupId);
  const info = {};
  for (const s of sessions) {
    const win = await readPlain(deps, `windows/${s.id}`);
    const closesAt = closesOf(s, cohort, win);
    info[s.id] = { state: windowState(s, win, closesAt, now), closesAt };
  }
  const digests = await query(deps, COLLECTION, 'groupId', groupId);
  return { sessions, info, digests, ...gather({ sessions, info, digests, digestId }) };
}

async function answersOf(deps, sessionIds) {
  const out = [];
  for (const id of sessionIds) {
    // only the three fields compose reads leave this loop: no uid, no time, no order (R12)
    for (const a of await query(deps, 'answers', 'sessionId', id)) out.push({ values: a.values || {}, void: a.void === true, hiddenFromFacilitator: a.hiddenFromFacilitator === true });
  }
  return out;
}

const prepChoicesOf = (cohort, trackId) => {
  const form = cohort?.feedbackForms?.[trackId];
  const q = (form?.questions || []).find((x) => x.id === 'prep');
  return Array.isArray(q?.options) ? q.options : ['Under 30 min', '30 to 60 min', '1 to 1.5 h', '1.5 to 2 h', 'Over 2 h'];
};

// The digests of the group still RolledOver whose sessions this one now covers: they turn Covered (read first)
async function rolledToCover(deps, groupId, digestId, sessionIds) {
  const set = new Set(sessionIds);
  return (await query(deps, COLLECTION, 'groupId', groupId)).filter((d) => d.id !== digestId && d.state === STATE.ROLLED && (d.sessionIds || []).every((s) => set.has(s))).map((d) => d.id);
}

async function coverIn(tx, deps, ids, digestId, cohortId, at, actor = SYSTEM) {
  const fresh = [];
  for (const id of ids) {
    const d = await read(tx, deps, `${COLLECTION}/${id}`);
    if (d?.state === STATE.ROLLED) fresh.push(id);
  }
  return async () => {
    for (const id of fresh) {
      tx.update(deps.db.doc(`${COLLECTION}/${id}`), { state: STATE.COVERED, coveredBy: digestId, updatedAt: new Date(at) });
      await ev(deps, tx, { cohortId, type: 'digest.covered', actor, object: `${COLLECTION}/${id}`, before: { state: STATE.ROLLED }, after: { state: STATE.COVERED, coveredBy: digestId } });
    }
    return fresh.length;
  };
}

// ---------- the timer ----------

// E53 for one session. Call it when a session is created or moved (version bump) and when its window goes Final;
// the job key dedupes, so calling it again is free.
export async function scheduleDigest(deps, sessionId) {
  if (typeof sessionId !== 'string' || !SAFE_ID.test(sessionId)) throw new DigestError('bad-input');
  const s = await readPlain(deps, `sessions/${sessionId}`);
  if (!s) throw new DigestError('not-found');
  if (GONE_STATUSES.includes(s.status) || s.status === 'NotHeld') return null;
  const cohort = await readPlain(deps, `cohorts/${s.cohortId}`);
  const group = await readPlain(deps, `groups/${s.groupId}`);
  if (!cohort || !group) return null;
  const win = await readPlain(deps, `windows/${sessionId}`);
  const groupZone = zoneFrom(homeZone(deps, cohort), group.schedule?.tz);
  const zones = await facilitatorZones(deps, cohort, group);
  const plan = planDigest({ session: { ...s, id: sessionId }, cohort, closesAt: closesOf(s, cohort, win), groupZone, facilitatorZones: Object.values(zones) });
  if (!plan) return null;
  await deps.jobs.enqueue({ key: jobKey(plan.digestId, 'digestBuild', plan.version), name: JOB_NAMES.build, runAt: plan.buildAt, payload: plan.payload });
  return plan;
}

// ---------- the jobs ----------

export const jobs = {
  // Build the record. Idempotent: a digest already taken (ToApprove, Ready, Sent, Skipped) is never rebuilt.
  async build(deps, payload) {
    const { cohortId, groupId, digestId, anchorSessionId } = payload || {};
    const attempt = Number.isInteger(payload?.attempt) ? payload.attempt : 0;
    if (![cohortId, groupId, digestId].every((x) => typeof x === 'string' && SAFE_ID.test(x))) return { skipped: 'bad-payload' };
    const now = deps.now();
    const cohort = await readPlain(deps, `cohorts/${cohortId}`);
    const group = await readPlain(deps, `groups/${groupId}`);
    if (!cohort || !group || group.cohortId !== cohortId) return { skipped: 'gone' };
    const set = digestSettings(cohort, group.trackId);
    if (!set.on) return { skipped: 'off' };
    const was = await readPlain(deps, `${COLLECTION}/${digestId}`);
    if (was && (CLAIMED.includes(was.state) || was.state === STATE.COVERED)) return { skipped: 'done', state: was.state };

    const g = await groupState(deps, cohort, group, groupId, digestId, now);
    const anchor = g.sessions.find((s) => s.id === anchorSessionId);
    const anchorDone = !anchor || ['Final', 'Void'].includes(g.info[anchor.id]?.state) || GONE_STATUSES.includes(anchor.status);
    const others = g.pending.filter((s) => s.id !== anchorSessionId);
    const anchorIsLast = !!anchor && !others.some((s) => (s.number ?? 0) > (anchor.number ?? 0) || (ms(s.startsAt) ?? 0) > (ms(anchor.startsAt) ?? 0));
    if (set.cadence === 'end' && others.length) return { skipped: 'not-last' };
    // the anchor has no check-in yet: a weekly digest goes on without it (the next one takes it), but an each session,
    // end or last weekly digest waits for it, up to maxRetries
    if (!anchorDone && (set.cadence !== 'weekly' || anchorIsLast) && attempt < DIGEST.maxRetries) {
      const next = attempt + 1;
      const base = set.cadence === 'end' ? (anchor?.number ?? 0) * 100 : 0;
      await deps.jobs.enqueue({ key: jobKey(digestId, 'digestBuild', base + next), name: JOB_NAMES.build, runAt: now + DIGEST.retryHours * HOUR, payload: { ...payload, attempt: next } });
      return { waiting: 'anchor', attempt: next };
    }
    if (!g.eligible.length) return { skipped: 'nothing' };

    const sessionIds = g.eligible.map((s) => s.id);
    const sessionNumbers = [...new Set(g.eligible.map((s) => s.number).filter(Number.isFinite))].sort((a, b) => a - b);
    const made = compose(await answersOf(deps, sessionIds), { minAnswers: set.minAnswers, prepChoices: prepChoicesOf(cohort, group.trackId) });
    const last = g.pending.length === 0;
    const testMode = testModeOn(cohort, AUTOMATION);
    let state;
    if (!made.enough) state = last ? STATE.SKIPPED : STATE.ROLLED;
    else state = set.mode === MODE.ASK ? STATE.ASK : STATE.READY;
    const zones = await facilitatorZones(deps, cohort, group);
    const due = state === STATE.READY || state === STATE.ASK ? dueTimes({ cadence: set.cadence, date: payload.date, hour: set.hour }, zones, now) : {};

    const record = {
      cohortId,
      groupId,
      trackId: group.trackId ?? null,
      weekKey: payload.weekKey ?? null,
      cadence: set.cadence,
      date: payload.date ?? null,
      sessionIds,
      sessionNumbers,
      state,
      answerCount: made.answerCount,
      minAnswers: set.minAnswers,
      ...(made.enough ? { scores: made.scores, quotes: made.quotes, worked: made.worked, better: made.better, other: made.other, prepLine: made.prepLine } : {}),
      mode: set.mode,
      testMode,
      builtAt: new Date(now),
      due: Object.fromEntries(Object.entries(due).map(([u, t]) => [u, new Date(t)])),
      sentTo: {},
      version: (was?.version ?? 0) + 1,
      updatedAt: new Date(now),
      ...(state === STATE.SKIPPED ? { skippedBy: SYSTEM, skippedAt: new Date(now), skipReason: 'under-minimum' } : {}),
    };
    if (dryRunOn(cohort, AUTOMATION)) return { dryRun: true, plan: { digestId, state, sessionNumbers, answerCount: made.answerCount, recipients: Object.keys(due).length } };

    const coverIds = state === STATE.SKIPPED ? await rolledToCover(deps, groupId, digestId, sessionIds) : [];
    const object = `${COLLECTION}/${digestId}`;
    const out = await deps.db.runTransaction(async (tx) => {
      const cur = await read(tx, deps, object);
      if (cur && (CLAIMED.includes(cur.state) || cur.state === STATE.COVERED)) return { skipped: 'done', state: cur.state };
      const cover = await coverIn(tx, deps, coverIds, digestId, cohortId, now);
      tx.set(deps.db.doc(object), record);
      await ev(deps, tx, { cohortId, type: 'digest.build', actor: SYSTEM, object, before: cur ? { state: cur.state } : null, after: { state, answerCount: made.answerCount, sessions: sessionIds.length, testMode } });
      if (state === STATE.SKIPPED) await ev(deps, tx, { cohortId, type: 'digest.skip', actor: SYSTEM, object, before: null, after: { state }, reason: 'the last digest is still under the minimum' });
      if (state === STATE.ASK && deps.approvals?.add) {
        await deps.approvals.add(tx, {
          kind: APPROVAL_KIND,
          cohortId,
          subject: object,
          trackId: group.trackId,
          powerNeeded: POWER,
          payload: { groupId, groupName: str(group.name, 80), sessionNumbers, answerCount: made.answerCount },
          preview: { title: `Digest for ${str(group.name, 60)}`, text: `${sessionsLabel(sessionNumbers)}: ${made.answerCount} answers, ready to send to the facilitators.` },
          href: `/admin/feedback?cohort=${encodeURIComponent(cohortId)}&digest=${encodeURIComponent(digestId)}`,
        });
      }
      await cover();
      return { state };
    });
    if (out.skipped) return out;
    const sends = state === STATE.READY ? await enqueueSends(deps, digestId, due) : 0;
    return { state, answerCount: made.answerCount, sends };
  },

  // One facilitator's copy, at their digest hour. Sent once per person (sentTo and the dedupe key).
  async send(deps, payload) {
    const { digestId, uid } = payload || {};
    if (![digestId, uid].every((x) => typeof x === 'string' && SAFE_ID.test(x))) return { skipped: 'bad-payload' };
    const object = `${COLLECTION}/${digestId}`;
    const d = await readPlain(deps, object);
    if (!d) return { skipped: 'gone' };
    if (![STATE.READY, STATE.SENT].includes(d.state)) return { skipped: `state ${d.state}` };
    if (d.sentTo?.[uid]) return { skipped: 'already-sent' };
    const cohort = await readPlain(deps, `cohorts/${d.cohortId}`);
    const group = await readPlain(deps, `groups/${d.groupId}`);
    if (!cohort || !group) return { skipped: 'gone' };
    // the regular facilitators at send time, never a substitute (case 14: a removed facilitator gets nothing)
    if (!(group.facilitatorUids || []).includes(uid)) return { skipped: 'not-facilitator' };
    const now = deps.now();
    const set = digestSettings(cohort, group.trackId);
    if (!set.on) {
      // the team turned the digest off after it was built: nobody has it yet, so it is Skipped (names then show)
      if (d.state === STATE.READY && !Object.keys(d.sentTo || {}).length) {
        try {
          await skipIn(deps, digestId, { actor: SYSTEM, reason: 'the digest was turned off', at: now, fromStates: [STATE.READY] });
        } catch (e) {
          if (!(e instanceof DigestError)) throw e; // another copy went out meanwhile: leave it Sent
        }
      }
      return { skipped: 'off' };
    }
    const testMode = testModeOn(cohort, AUTOMATION);
    const zones = await facilitatorZones(deps, cohort, group);
    const user = await readPlain(deps, `users/${uid}`);
    const track = (cohort.tracks || []).find((t) => t.id === group.trackId);
    const data = emailFacts(d, { cohort, trackName: track?.name || '', groupName: group.name, firstName: user?.name ? firstName(user.name) : '', zone: zones[uid], testMode, now });
    const key = dedupeKey('feedbackDigest', digestId, d.version ?? 1, uid);
    await deps.mail.send({ template: TEMPLATE, cohortId: d.cohortId, uid, zone: zones[uid], data, testMode, dedupeKey: key });

    const coverIds = await rolledToCover(deps, d.groupId, digestId, d.sessionIds || []);
    return deps.db.runTransaction(async (tx) => {
      const cur = await read(tx, deps, object);
      if (!cur || cur.sentTo?.[uid]) return { sent: false, reason: 'already-sent' };
      const first = cur.state !== STATE.SENT;
      const cover = first ? await coverIn(tx, deps, coverIds, digestId, d.cohortId, now) : async () => 0;
      tx.update(deps.db.doc(object), { sentTo: { ...(cur.sentTo || {}), [uid]: new Date(now) }, state: STATE.SENT, ...(first ? { sentAt: new Date(now) } : {}), updatedAt: new Date(now) });
      await ev(deps, tx, { cohortId: d.cohortId, type: 'email.digest', actor: SYSTEM, object, before: null, after: { to: uid, template: TEMPLATE, testMode }, key: key });
      if (first) await ev(deps, tx, { cohortId: d.cohortId, type: 'digest.sent', actor: SYSTEM, object, before: { state: cur.state }, after: { state: STATE.SENT, answerCount: cur.answerCount, testMode } });
      await cover();
      return { sent: true, state: STATE.SENT };
    });
  },
};

async function enqueueSends(deps, digestId, due) {
  let n = 0;
  for (const [uid, at] of Object.entries(due)) {
    await deps.jobs.enqueue({ key: jobKey(`${digestId}_${uid}`.slice(0, 230), 'digestSend', 0), name: JOB_NAMES.send, runAt: ms(at) ?? deps.now(), payload: { digestId, uid } });
    n++;
  }
  return n;
}

// ---------- the team's decisions ----------

async function skipIn(deps, digestId, { actor, reason, at, fromStates = [STATE.ASK, STATE.READY, STATE.ROLLED], viaApprovals = false }) {
  const object = `${COLLECTION}/${digestId}`;
  const d0 = await readPlain(deps, object);
  if (!d0) throw new DigestError('not-found');
  const coverIds = await rolledToCover(deps, d0.groupId, digestId, d0.sessionIds || []);
  return deps.db.runTransaction(async (tx) => {
    const d = await read(tx, deps, object);
    if (!d) throw new DigestError('not-found');
    if (Object.keys(d.sentTo || {}).length || d.state === STATE.SENT) throw new DigestError('already-sent');
    if (!fromStates.includes(d.state)) throw new DigestError('wrong-state', 'wrong-state', { state: d.state });
    const cover = await coverIn(tx, deps, coverIds, digestId, d.cohortId, at, actor);
    tx.update(deps.db.doc(object), { state: STATE.SKIPPED, skippedBy: actor === SYSTEM ? SYSTEM : actor.uid, skippedAt: new Date(at), skipReason: str(reason, DIGEST.maxReason) || null, updatedAt: new Date(at) });
    await ev(deps, tx, { cohortId: d.cohortId, type: 'digest.skip', actor, object, before: { state: d.state }, after: { state: STATE.SKIPPED }, reason: str(reason, DIGEST.maxReason) || undefined });
    if (d.state === STATE.ASK && !viaApprovals && deps.approvals?.resolve) await deps.approvals.resolve(tx, { kind: APPROVAL_KIND, subject: object, by: actor === SYSTEM ? SYSTEM : actor.uid, reason: 'skipped', cohortId: d.cohortId });
    await cover();
    return { state: STATE.SKIPPED };
  });
}

async function approveIn(deps, digestId, { actor, at, viaApprovals = false }) {
  const object = `${COLLECTION}/${digestId}`;
  const r = await deps.db.runTransaction(async (tx) => {
    const d = await read(tx, deps, object);
    if (!d) throw new DigestError('not-found');
    if (d.state !== STATE.ASK) throw new DigestError('wrong-state', 'wrong-state', { state: d.state });
    tx.update(deps.db.doc(object), { state: STATE.READY, approvedBy: actor.uid, approvedAt: new Date(at), updatedAt: new Date(at) });
    await ev(deps, tx, { cohortId: d.cohortId, type: 'digest.approve', actor, object, before: { state: STATE.ASK }, after: { state: STATE.READY } });
    if (!viaApprovals && deps.approvals?.resolve) await deps.approvals.resolve(tx, { kind: APPROVAL_KIND, subject: object, by: actor.uid, reason: 'approved', cohortId: d.cohortId });
    return d;
  });
  // the facilitators now: their digest hour has passed (the build ran at it), so it goes at once, in their zone's
  // daytime as the mail helper's night rule allows
  const cohort = await readPlain(deps, `cohorts/${r.cohortId}`);
  const group = await readPlain(deps, `groups/${r.groupId}`);
  const zones = await facilitatorZones(deps, cohort, group);
  const due = {};
  for (const uid of Object.keys(zones)) due[uid] = Math.max(ms(r.due?.[uid]) ?? at, at);
  const sends = await enqueueSends(deps, digestId, due);
  return { state: STATE.READY, sends };
}

// ---------- the callables (admin Feedback screen) ----------

// LOGIC 4.2 has(): the team.js rule, one helper for every module (2-step, accessEndsAt)
const defaultActorFor = (deps, auth, cohortId) => resolveActor(deps.db, auth, cohortId, { now: deps.now(), ...(deps.twoStep ? { twoStep: deps.twoStep } : {}) });

// LOGIC 4.3: the Feedback power reads and skips; approving also needs approve (3.1). Admins do everything.
async function teamOf(deps, auth, cohortId, { approve = false } = {}) {
  if (!auth?.uid) throw new DigestError('unauthenticated');
  const who = typeof deps.actorFor === 'function' ? await deps.actorFor(auth, cohortId) : await defaultActorFor(deps, auth, cohortId);
  const ok = who && (who.admin === true || ((who.powers || []).includes(POWER) && (!approve || (who.powers || []).includes('approve'))));
  if (!ok) throw new DigestError('not-allowed');
  return { uid: who.uid || auth.uid, admin: who.admin === true, role: who.admin ? 'admin' : 'operator', ...(who.admin ? {} : { power: POWER }) };
}

// LOGIC 4.2 not conflict: no approving or skipping the digest of a group one leads (a skip opens the names, X20).
// An admin may, with a reason of 10 or more.
async function noConflict(deps, actor, d, reason) {
  const group = await readPlain(deps, `groups/${d.groupId}`);
  if (!(group?.facilitatorUids || []).includes(actor.uid)) return;
  if (actor.admin && typeof reason === 'string' && reason.trim().length >= 10) return;
  throw new DigestError('conflict');
}

const idOk = (x) => typeof x === 'string' && SAFE_ID.test(x);

async function digestOr404(deps, digestId) {
  if (!idOk(digestId)) throw new DigestError('bad-input');
  const d = await readPlain(deps, `${COLLECTION}/${digestId}`);
  if (!d) throw new DigestError('not-found');
  return d;
}

// The team sees what the facilitator will read, before it goes: the stored record, or (no digestId) what the next
// digest of the group would say right now. Writes nothing. The team may see names (LOGIC 4.3); the digest has none.
export async function digestPreview(deps, auth, data = {}) {
  let cohortId = data.cohortId;
  let groupId = data.groupId;
  let stored = null;
  if (data.digestId !== undefined) {
    stored = await digestOr404(deps, data.digestId);
    cohortId = stored.cohortId;
    groupId = stored.groupId;
  }
  if (!idOk(cohortId) || !idOk(groupId)) throw new DigestError('bad-input');
  await teamOf(deps, auth, cohortId);
  const cohort = await readPlain(deps, `cohorts/${cohortId}`);
  const group = await readPlain(deps, `groups/${groupId}`);
  if (!cohort || !group || group.cohortId !== cohortId) throw new DigestError('not-found');
  const now = deps.now();
  const set = digestSettings(cohort, group.trackId);
  const viewerZone = zoneFrom(homeZone(deps, cohort), data.zone, (await readPlain(deps, `users/${auth.uid}`))?.tz);
  const zones = await facilitatorZones(deps, cohort, group);
  let digest;
  let hiddenLeftOut = 0;
  if (stored) digest = { id: data.digestId, ...stored };
  else {
    const g = await groupState(deps, cohort, group, groupId, null, now);
    const ids = g.eligible.map((s) => s.id);
    const answers = await answersOf(deps, ids);
    hiddenLeftOut = answers.filter((a) => !a.void && a.hiddenFromFacilitator).length;
    const made = compose(answers, { minAnswers: set.minAnswers, prepChoices: prepChoicesOf(cohort, group.trackId) });
    digest = { id: null, cohortId, groupId, state: 'Draft', sessionIds: ids, sessionNumbers: [...new Set(g.eligible.map((s) => s.number))].sort((a, b) => a - b), answerCount: made.answerCount, minAnswers: set.minAnswers, ...(made.enough ? made : {}) };
  }
  const recipients = [];
  for (const uid of Object.keys(zones)) {
    const u = await readPlain(deps, `users/${uid}`);
    const at = ms(digest.due?.[uid]);
    const sent = ms(digest.sentTo?.[uid]);
    recipients.push({ uid, name: str(u?.name, 100), zone: zones[uid], due: at != null ? formatDateTime(at, viewerZone) : '', sent: sent != null ? formatDateTime(sent, viewerZone) : '' });
  }
  const track = (cohort.tracks || []).find((t) => t.id === group.trackId);
  const enough = (digest.answerCount || 0) >= set.minAnswers && !!digest.scores;
  return {
    digest: {
      id: digest.id,
      state: digest.state,
      label: sessionsLabel(digest.sessionNumbers),
      sessionNumbers: digest.sessionNumbers || [],
      answerCount: digest.answerCount || 0,
      minAnswers: digest.minAnswers ?? set.minAnswers,
      enough,
      scores: digest.scores || null,
      worked: digest.worked || [],
      better: digest.better || [],
      other: digest.other || [],
      prepLine: digest.prepLine || '',
      hiddenLeftOut,
      skipReason: digest.skipReason || '',
    },
    recipients,
    settings: { mode: set.mode, cadence: set.cadence, day: set.day, hour: set.hour, testMode: testModeOn(cohort, AUTOMATION) },
    email: enough ? { template: TEMPLATE, facts: emailFacts({ ...digest, cohortId, minAnswers: digest.minAnswers ?? set.minAnswers }, { cohort, trackName: track?.name || '', groupName: group.name, firstName: '', zone: viewerZone, testMode: testModeOn(cohort, AUTOMATION), now }) } : null,
    zone: viewerZone,
  };
}

// The digests of one cohort for the Feedback screen: state and counts, no quotes
export async function digestList(deps, auth, data = {}) {
  if (!idOk(data.cohortId)) throw new DigestError('bad-input');
  await teamOf(deps, auth, data.cohortId);
  const rows = await query(deps, COLLECTION, 'cohortId', data.cohortId);
  return {
    items: rows
      .filter((d) => !idOk(data.groupId) || d.groupId === data.groupId)
      .map((d) => ({ id: d.id, groupId: d.groupId, state: d.state, label: sessionsLabel(d.sessionNumbers), answerCount: d.answerCount || 0, sentCount: Object.keys(d.sentTo || {}).length, builtAt: ms(d.builtAt), testMode: d.testMode !== false }))
      .sort((a, b) => (b.builtAt ?? 0) - (a.builtAt ?? 0) || (a.id < b.id ? -1 : 1)),
  };
}

export async function digestApprove(deps, auth, data = {}) {
  const d = await digestOr404(deps, data.digestId);
  const actor = await teamOf(deps, auth, d.cohortId, { approve: true });
  await noConflict(deps, actor, d, data.reason);
  const { admin: _a, ...who } = actor;
  return approveIn(deps, data.digestId, { actor: who, at: deps.now() });
}

export async function digestSkip(deps, auth, data = {}) {
  const d = await digestOr404(deps, data.digestId);
  const actor = await teamOf(deps, auth, d.cohortId);
  const reason = str(data.reason, DIGEST.maxReason);
  if (!reason) throw new DigestError('bad-input', 'bad-input', { field: 'reason' });
  await noConflict(deps, actor, d, reason);
  const { admin: _a, ...who } = actor;
  return skipIn(deps, data.digestId, { actor: who, reason, at: deps.now() });
}

// ---------- for the coordinator's wiring ----------

export function callables(deps) {
  const wrap = (fn) => (request) => fn(deps, request?.auth, request?.data || {});
  return { digestPreview: wrap(digestPreview), digestList: wrap(digestList), digestApprove: wrap(digestApprove), digestSkip: wrap(digestSkip) };
}

export function jobHandlers(deps) {
  return Object.fromEntries(Object.entries(JOB_NAMES).map(([k, name]) => [name, (payload) => jobs[k](deps, payload)]));
}

// The same jobs in the T04 shape: runner.register(name, { run(ctx) }) with ctx.data the payload
export function jobSpecs(deps) {
  return Object.fromEntries(Object.entries(JOB_NAMES).map(([k, name]) => [name, { run: (ctx) => jobs[k](deps, ctx.data) }]));
}

// admin-api.js handlers: Needs you Approve and Decline on a digest item. admin-api checks approve + feedback and
// closes the item itself, so these do not resolve it again.
export function approvalHandlers(deps) {
  const idOf = (approval) => String(approval?.subjectRef ?? approval?.subject ?? '').replace(/^digests\//, '');
  const actorOf = (a) => (a && typeof a.uid === 'string' ? a : SYSTEM);
  return {
    [APPROVAL_KIND]: {
      approve: (ctx) => approveIn(deps, idOf(ctx.approval), { actor: actorOf(ctx.actor), at: ctx.now ?? deps.now(), viaApprovals: true }),
      decline: (ctx) => skipIn(deps, idOf(ctx.approval), { actor: actorOf(ctx.actor), reason: ctx.reason || 'declined in Needs you', at: ctx.now ?? deps.now(), viaApprovals: true, fromStates: [STATE.ASK] }),
    },
  };
}
