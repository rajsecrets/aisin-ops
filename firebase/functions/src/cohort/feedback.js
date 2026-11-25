// The weekly feedback form for the cohort system (task T23; LOGIC.md 1.1 objects 23, 24, 28; 2.8 feedback window;
// 3.2 E49 "Feedback answer received"; 4.3 "Send a feedback form"; 5.3 feedback.windowHours and
// feedback.offlineGraceHours; 5.5 expected senders and marks; 5.7 G-A1 to G-A3; section 6 cases 7, 9 and 26;
// invariants I14, I18, I20; DECISIONS-v3 "Weekly feedback form", R12, R14).
//
//   feedbackOverview  G17 admin Feedback screen: counts for the team, scores and comments with feedback or reports,
//                  names and private notes only with feedback (or admin) and never for a group the viewer leads
//   feedbackHide   G17: hide a comment from the facilitator (answers.hiddenFromFacilitator), before the digest
//   feedbackView   what /account/feedback shows for one instance: the form (prefilled when the person already sent
//                  it), or why it can not be sent (not open yet, closed, not held, a visit elsewhere, a facilitator)
//   sendFeedback   E49: saves the answer (T24 attendance.onAnswer then writes the mark), or edits the answer while the window is open. A
//                  queued offline answer is accepted under G-A3 (device time corrected by the last measured offset)
//   windowOf       the effective window of an instance (pure), checkAnswers the answers against the form (pure),
//                  acceptTime the G-A3 time check (pure)
//
// Everything outside this file comes through `deps` (BUILD-BRIEF: no real Firebase, email or push here):
//   db          Firestore-like: db.doc(path) -> ref; db.runTransaction(async (tx) => ...); tx.get(ref) ->
//               { exists, data() }; tx.set(ref, data); tx.delete(ref). The Admin SDK fits as it is.
//   now()       server time in ms (UTC); the browser clock is never trusted (LOGIC 0.1 "Now")
//   writeEvent(tx, { cohortId, type, actor, object, before, after, reason, key }, { db })   T02, same transaction
//   onAnswer    T24 attendance.onAnswer({ sessionId, uid }): called once after a first answer commits; it writes the
//               mark (INTEGRATION-ALL C20: one mark path, marks/, written only by the attendance engine)
//   org         { homeZone } (R8: never written in code)
//   notify      optional: send({ uid, kind: 'feedback', cohortId, data }) for the "sent, thank you" push (G8 push.js).
//               Never in test mode (jobs.js testModeOn: a cohort with no testMode field is in test mode).
//   paths       optional overrides of the stored paths below, so the coordinator can line them up with T24 and T26
//
// Stored shapes (paths are the defaults in PATHS):
//   sessions/{sessionId}        shared/schemas/cohort.js sessionDoc (the instance): groupId, trackId, number,
//                               startsAt, status, version, visitorUids (booked visitors), substituteUids
//   windows/{sessionId}         the window (LOGIC object 23) once T24 writes it: { state, opensAt, closesAt,
//                               extendedUntil, questionsVersion }. Absent: derived from the session and the settings
//   visits/{ownSessionId}_{uid} a one-week switch away from the person's own instance (T26):
//                               { hostSessionId, state: Booked | Attended | Cancelled | Lapsed }
//   answers/{sessionId}_{uid}   the answer (LOGIC object 24), written ONLY here. Free text never goes into events.
//   feedbackPrivate/{answerId}  "Tell the team privately": only the team reads it (not facilitators, not digests)
//   marks/{cohortId}_{uid}_{k}  T24's mark for session number k (LOGIC 5.5), read here for the reply only: { value,
//                               final, sessionId }. T24 writes it (onAnswer) and judges misses on the same record.
//
// Rules: the browser never reads or writes these collections directly; both callables run as the person, checked
// here. The final deny-all rule covers them (INTEGRATION-T23.md).

import { getSetting } from '../../shared/settings.js';
import { feedbackWindow, formatDateTime, formatTime, isZone, zoneAbbr } from '../../shared/time.js';
import { expectedSenders, resolveActor } from './attendance.js';
import { testModeOn } from './jobs.js';

const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;

export const PATHS = Object.freeze({
  session: (id) => `sessions/${id}`,
  window: (id) => `windows/${id}`,
  group: (id) => `groups/${id}`,
  cohort: (id) => `cohorts/${id}`,
  member: (cohortId, uid) => `members/${cohortId}_${uid}`,
  user: (uid) => `users/${uid}`,
  visit: (ownSessionId, uid) => `visits/${ownSessionId}_${uid}`,
  answer: (sessionId, uid) => `answers/${sessionId}_${uid}`,
  private: (answerId) => `feedbackPrivate/${answerId}`,
  mark: (cohortId, uid, k) => `marks/${cohortId}_${uid}_${k}`,
});

export const FEEDBACK = Object.freeze({
  scale: { min: 1, max: 10 },
  text: { max: 2000 },
  private: { max: 4000 },
  maxEdits: 40, // edits of one answer while the window is open (a runaway loop stops here)
  clientId: /^[A-Za-z0-9_-]{8,64}$/,
  id: /^[A-Za-z0-9_-]{1,100}$/,
  // G-A3: the offset must have been measured at most 24 hours before the answer was written
  offsetMaxAge: 24 * HOUR,
  // a device-written time later than server now by more than this is refused (a clock set ahead)
  futureSkew: 2 * MINUTE,
  // participant records in these states no longer send forms
  closedStatuses: ['Removed', 'Withdrew', 'MovedToNext', 'Ended', 'Past', 'Declined'],
  credited: ['Attended', 'AttendedElsewhere'],
});

// The questions of the approved design (mockups/cohort-admin/feedback-form.html). The admin may replace them per
// track (cohort.feedbackForms[trackId] = { version, questions }), checked by formFor. {facilitator} in a label is
// filled with the first names of who ran the session.
export const DEFAULT_FORM = Object.freeze({
  version: 1,
  questions: Object.freeze([
    { id: 'value', kind: 'scale', required: true, label: 'How valuable was this session for you?', short: 'How valuable was it for you?', low: 'Not valuable', high: 'Extremely valuable', highShort: 'Extremely' },
    { id: 'facilitation', kind: 'scale', required: true, label: 'How well did {facilitator} run the session?', short: 'How well did {facilitator} run it?', low: 'Poor', high: 'Excellent' },
    { id: 'prep', kind: 'choice', required: false, label: 'Time you spent preparing', options: ['Under 30 min', '30 to 60 min', '1 to 1.5 h', '1.5 to 2 h', 'Over 2 h'] },
    { id: 'worked', kind: 'text', required: false, label: 'What worked well, and should stay?', short: 'What worked well?', placeholder: 'Write here' },
    { id: 'better', kind: 'text', required: false, label: 'One thing your facilitator could do better', short: 'One thing to do better', placeholder: 'Write here' },
    { id: 'docs', kind: 'text', required: false, audience: 'team', label: 'About the session doc and readings', help: 'Goes to the course team, not your facilitator.', placeholder: 'Tables, prompts, readings' },
    { id: 'other', kind: 'text', required: false, label: 'Anything else', placeholder: 'Write here' },
  ]),
});

const KINDS = ['scale', 'choice', 'text'];
const QID = /^[a-z][A-Za-z0-9]{0,29}$/;

// ---------- errors ----------

export class FeedbackError extends Error {
  constructor(code, message = code, details) {
    super(message);
    this.name = 'FeedbackError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

// Plain words for every refusal (the page shows them as they are)
export const MESSAGES = Object.freeze({
  unauthenticated: 'Sign in to send your feedback.',
  'not-found': 'We could not find this session.',
  'bad-request': 'Something in the form was not right. Reload the page and try again.',
  'missing-answer': 'Pick a number from 1 to 10 for both questions.',
  'not-open': 'The form opens when the session starts.',
  closed: 'This form has closed.',
  'not-held': 'This session was marked as not held, so the form is closed.',
  cancelled: 'This session was cancelled.',
  final: 'This form has closed.',
  facilitator: 'Facilitators check in instead of sending this form.',
  away: 'You are visiting another group this week. Send the form for that session instead.',
  'not-expected': 'This form is for the members of this group.',
  'too-many-edits': 'You have changed this form many times. Write to us if something is wrong.',
  'not-allowed': 'You need the Feedback power in this cohort to do this.',
  conflict: 'You lead this group, so someone else on the team decides.',
  'reason-needed': 'Write a short reason for hiding it. Only the team sees it.',
  stale: 'Someone changed this a moment ago. Reload and try again.',
  'digest-done': 'The digest for this session already went (or was skipped), so it can not be hidden now.',
});

const HTTPS = {
  unauthenticated: 'unauthenticated',
  'not-found': 'not-found',
  'bad-request': 'invalid-argument',
  'missing-answer': 'invalid-argument',
  facilitator: 'permission-denied',
  'not-expected': 'permission-denied',
  away: 'failed-precondition',
  'too-many-edits': 'resource-exhausted',
  'not-allowed': 'permission-denied',
  conflict: 'permission-denied',
  'reason-needed': 'invalid-argument',
  stale: 'aborted',
  'digest-done': 'failed-precondition',
};

export function toHttpsError(e, HttpsError) {
  if (e instanceof FeedbackError) return new HttpsError(HTTPS[e.code] || 'failed-precondition', e.message, { code: e.code, ...(e.details || {}) });
  return e;
}

const fail = (code, details) => {
  throw new FeedbackError(code, MESSAGES[code] || code, details);
};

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

const paths = (deps) => ({ ...PATHS, ...(deps.paths || {}) });

// T02 writeEvent with { db } (INTEGRATION-ALL C08): a bound writer ignores the third argument
const event = (deps, tx, input) => deps.writeEvent(tx, input, { db: deps.db });

async function read(tx, deps, path) {
  const snap = await tx.get(deps.db.doc(path));
  return snap.exists ? snap.data() : null;
}

function needUid(caller) {
  const uid = caller?.uid;
  if (typeof uid !== 'string' || !uid) fail('unauthenticated');
  return uid;
}

function needId(v) {
  if (typeof v !== 'string' || !FEEDBACK.id.test(v)) fail('bad-request');
  return v;
}

const trackOf = (cohort, trackId) => (Array.isArray(cohort?.tracks) ? cohort.tracks.find((t) => t?.id === trackId) : null) || null;
const firstName = (user) => (typeof user?.name === 'string' ? user.name.trim().split(/\s+/)[0] || '' : '');

function homeZone(deps, cohort) {
  const z = cohort?.homeZone || deps.org?.homeZone;
  if (!isZone(z)) throw new Error('feedback: the org home zone is not set (org.homeZone)');
  return z;
}

// The person's zone (LOGIC 5.1, R14): their saved one, the browser's, the home zone
function personZone(deps, cohort, ...candidates) {
  for (const z of candidates) if (isZone(z)) return z;
  return homeZone(deps, cohort);
}

// "The technical challenge with AI": the curriculum title of session k when the track keeps one (optional)
function sessionTitle(track, k) {
  const w = Array.isArray(track?.weeks) ? track.weeks[k - 1] : null;
  if (typeof w === 'string') return w;
  if (Array.isArray(w) && typeof w[0] === 'string') return w[0];
  if (w && typeof w.title === 'string') return w.title;
  return null;
}

// "Priya", "Priya and Arjun", or null
const joinNames = (names) => {
  const n = names.filter(Boolean);
  if (!n.length) return null;
  return n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};

// ---------- the form ----------

function questionOk(q) {
  if (!q || typeof q !== 'object' || !QID.test(q.id) || !KINDS.includes(q.kind)) return false;
  if (typeof q.label !== 'string' || !q.label || q.label.length > 200) return false;
  if (q.kind === 'choice') return Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 10 && q.options.every((o) => typeof o === 'string' && o.length && o.length <= 60);
  return true;
}

// The form a track uses: the admin's template when it is sound, else the default. A template that keeps fewer than
// one required scale is refused (sending must always mean something), and so is one with repeated ids.
export function formFor(cohort, trackId) {
  const t = cohort?.feedbackForms?.[trackId];
  if (t && Number.isSafeInteger(t.version) && t.version > 0 && Array.isArray(t.questions) && t.questions.length <= 20) {
    const ids = t.questions.map((q) => q?.id);
    const sound = t.questions.every(questionOk) && new Set(ids).size === ids.length && t.questions.some((q) => q.kind === 'scale' && q.required === true);
    if (sound) return { version: t.version, questions: t.questions.map((q) => ({ ...q, required: q.kind !== 'text' && q.required === true })) };
  }
  return { version: DEFAULT_FORM.version, questions: DEFAULT_FORM.questions.map((q) => ({ ...q })) };
}

// The answers checked against the form: numbers in range for scales, one of the options for choices, trimmed text
// under the limit. Unknown keys are dropped. Throws missing-answer when a required one is absent.
export function checkAnswers(form, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('bad-request');
  const out = {};
  const missing = [];
  for (const q of form.questions) {
    const v = input[q.id];
    if (v == null || v === '') {
      if (q.required) missing.push(q.id);
      continue;
    }
    if (q.kind === 'scale') {
      if (!Number.isInteger(v) || v < FEEDBACK.scale.min || v > FEEDBACK.scale.max) fail('bad-request', { field: q.id });
      out[q.id] = v;
    } else if (q.kind === 'choice') {
      if (!q.options.includes(v)) fail('bad-request', { field: q.id });
      out[q.id] = v;
    } else {
      if (typeof v !== 'string' || v.length > FEEDBACK.text.max) fail('bad-request', { field: q.id });
      const t = v.trim();
      if (t) out[q.id] = t;
    }
  }
  if (missing.length) fail('missing-answer', { fields: missing });
  return out;
}

function checkPrivate(v) {
  if (v == null) return '';
  if (typeof v !== 'string' || v.length > FEEDBACK.private.max) fail('bad-request', { field: 'private' });
  return v.trim();
}

// ---------- the window ----------

// The effective window of an instance (LOGIC 2.8). The stored window (T24) wins for its terminal states; Pending and
// Open follow the clock, so a late timer never keeps a form shut or open (I13). Without a stored window the times
// come from the session and feedback.windowHours. The session's own state wins: Cancelled, NotHeld.
export function windowOf({ session, stored, windowHours, now }) {
  const startAt = ms(session.startsAt);
  const base = feedbackWindow(startAt, windowHours);
  const opensAt = ms(stored?.opensAt) ?? base.opensAt;
  const originalClosesAt = ms(stored?.closesAt) ?? base.closesAt;
  const extendedUntil = ms(stored?.extendedUntil);
  const closesAt = extendedUntil != null && extendedUntil > originalClosesAt ? extendedUntil : originalClosesAt;
  let state;
  if (session.status === 'Cancelled' || stored?.state === 'Cancelled') state = 'Cancelled';
  else if (session.status === 'NotHeld' || stored?.state === 'Void') state = 'Void';
  else if (stored?.state === 'Final') state = 'Final';
  else if (stored?.state === 'Closed') state = 'Closed';
  else if (now < opensAt) state = 'Pending';
  else if (now < closesAt) state = 'Open';
  else state = 'Closed';
  return { opensAt, closesAt, originalClosesAt, state };
}

// G-A3: may an answer be taken now? Live inside the window, or a queued offline answer written inside the window
// (device time + the offset measured at the device's last server contact, at most 24 hours before), received
// before the close + feedback.offlineGraceHours. Returns { via, writtenAt } or throws.
export function acceptTime({ win, now, queued, graceHours }) {
  if (win.state === 'Cancelled') fail('cancelled');
  if (win.state === 'Void') fail('not-held');
  if (win.state === 'Final') fail('final');
  if (win.state === 'Pending') fail('not-open', { opensAt: win.opensAt });
  if (win.state === 'Open') return { via: 'live', writtenAt: now };
  // Closed: only a queued answer, under G-A3
  if (!queued) fail('closed');
  const { writtenAt, offsetMs, offsetMeasuredAt } = queued;
  const nums = [writtenAt, offsetMs, offsetMeasuredAt].every((x) => typeof x === 'number' && Number.isFinite(x));
  if (!nums) fail('closed');
  const age = writtenAt - offsetMeasuredAt;
  if (age < 0 || age > FEEDBACK.offsetMaxAge) fail('closed');
  const corrected = Math.round(writtenAt + offsetMs);
  if (corrected < win.opensAt || corrected >= win.closesAt || corrected > now + FEEDBACK.futureSkew) fail('closed');
  if (now >= win.closesAt + graceHours * HOUR) fail('closed');
  return { via: 'queued', writtenAt: corrected };
}

function parseQueued(q) {
  if (q == null) return null;
  if (typeof q !== 'object' || Array.isArray(q)) fail('bad-request');
  return { writtenAt: q.writtenAt, offsetMs: q.offsetMs, offsetMeasuredAt: q.offsetMeasuredAt };
}

// ---------- who may send (G-A1) ----------

// The caller's place on this instance: 'member', 'visitor' (a booked visit, the host group's form), or a refusal:
// 'facilitator', 'away' (with the host session id), 'not-expected'.
async function roleOn(tx, deps, P, { session, sessionId, group, uid }) {
  const facs = [...(group?.facilitatorUids || []), ...(session.substituteUids || [])];
  if (facs.includes(uid)) return { role: 'facilitator' };
  const member = await read(tx, deps, P.member(session.cohortId, uid));
  const activeParticipant = member && member.role !== 'facilitator' && !FEEDBACK.closedStatuses.includes(member.status);
  if (Array.isArray(session.visitorUids) && session.visitorUids.includes(uid)) {
    return activeParticipant ? { role: 'visitor', member } : { role: 'not-expected' };
  }
  const inGroup = Array.isArray(group?.memberUids) && group.memberUids.includes(uid);
  if (!inGroup || !activeParticipant) return { role: member?.role === 'facilitator' ? 'facilitator' : 'not-expected', member };
  // a member at s (R2: someone who joined after the start is not an expected sender of this instance)
  const joined = ms(member.groupJoinedAt) ?? ms(member.createdAt);
  if (joined != null && joined > ms(session.startsAt)) return { role: 'not-expected', member };
  const visit = await read(tx, deps, P.visit(sessionId, uid));
  if (visit && visit.state === 'Booked' && visit.hostSessionId && visit.hostSessionId !== sessionId) {
    return { role: 'away', member, hostSessionId: visit.hostSessionId };
  }
  return { role: 'member', member };
}

// Everything both callables need about one instance, read in the transaction
async function load(tx, deps, uid, sessionId) {
  const P = paths(deps);
  const session = await read(tx, deps, P.session(sessionId));
  if (!session) fail('not-found');
  const [cohort, group, stored] = await Promise.all([
    read(tx, deps, P.cohort(session.cohortId)),
    read(tx, deps, P.group(session.groupId)),
    read(tx, deps, P.window(sessionId)),
  ]);
  if (!cohort || !group) fail('not-found');
  const trackId = session.trackId || group.trackId;
  const now = deps.now();
  const windowHours = getSetting(cohort, trackId, 'feedback.windowHours');
  const graceHours = getSetting(cohort, trackId, 'feedback.offlineGraceHours');
  const win = windowOf({ session, stored, windowHours, now });
  const place = await roleOn(tx, deps, P, { session, sessionId, group, uid });
  return { P, session, cohort, group, trackId, now, win, graceHours, place };
}

function textsFor(win, zone, home, startAt, now) {
  return {
    zone,
    todayText: formatDateTime(now, zone).split(', ')[0], // "Tue 17 Nov": the page says "today's session" only then
    zoneAbbr: zoneAbbr(win.closesAt, zone),
    startsText: formatDateTime(startAt, zone),
    opensText: formatDateTime(win.opensAt, zone),
    closesText: formatTime(win.closesAt, zone),
    closesFull: formatDateTime(win.closesAt, zone),
    closesHome: formatDateTime(win.closesAt, home),
  };
}

// ---------- feedbackView ----------

// data: { sessionId, zone? (the browser's) }. The answer comes back only to its own person (I34).
export async function feedbackView(deps, caller, data = {}) {
  const uid = needUid(caller);
  const sessionId = needId(data.sessionId);
  return deps.db.runTransaction(async (tx) => {
    const L = await load(tx, deps, uid, sessionId);
    const { P, session, cohort, group, trackId, now, win, place } = L;
    const track = trackOf(cohort, trackId);
    const zone = personZone(deps, cohort, place.member?.tz, data.zone);
    const startAt = ms(session.startsAt);
    const base = {
      serverNow: now,
      sessionId,
      cohort: { id: session.cohortId, name: cohort.name || '' },
      track: { id: trackId, name: track?.name || '' },
      group: { id: session.groupId, name: group.name || '' },
      number: session.number,
      title: sessionTitle(track, session.number),
      startsAt: startAt,
      opensAt: win.opensAt,
      closesAt: win.closesAt,
      windowState: win.state,
      ...textsFor(win, zone, homeZone(deps, cohort), startAt, now),
    };
    if (place.role === 'facilitator') return { ...base, state: 'facilitator' };
    if (place.role === 'away') return { ...base, state: 'away', hostSessionId: place.hostSessionId };
    if (place.role === 'not-expected') return { ...base, state: 'notExpected' };

    const ranBy = session.substituteUids?.length ? session.substituteUids : group.facilitatorUids || [];
    const [me, ...facUsers] = await Promise.all([read(tx, deps, P.user(uid)), ...ranBy.slice(0, 2).map((f) => read(tx, deps, P.user(f)))]);
    const answerId = `${sessionId}_${uid}`;
    const answer = await read(tx, deps, P.answer(sessionId, uid));
    const priv = answer?.hasPrivate ? await read(tx, deps, P.private(answerId)) : null;
    const mine = answer
      ? { values: answer.values || {}, private: priv?.text || '', receivedAt: ms(answer.receivedAt), editedAt: ms(answer.editedAt), credit: answer.credit === true }
      : null;
    const state = { Pending: 'notYet', Open: answer ? 'sent' : 'open', Closed: 'closed', Final: 'closed', Void: 'void', Cancelled: 'cancelled' }[win.state];
    return {
      ...base,
      state,
      asVisitor: place.role === 'visitor',
      firstName: firstName(me),
      facilitator: joinNames(facUsers.map(firstName)),
      form: formFor(cohort, trackId),
      answer: mine,
      canEdit: win.state === 'Open',
      graceHours: L.graceHours,
      // the privacy line: "Your facilitator sees answers without names, once a week, when 4 or more have answered"
      digest: { cadence: getSetting(cohort, trackId, 'digest.cadence'), minAnswers: getSetting(cohort, trackId, 'digest.minAnswers') },
    };
  });
}

// ---------- sendFeedback (E49) ----------

// data: { sessionId, answers: { value, facilitation, ... }, private?, clientId, queued?: { writtenAt, offsetMs,
// offsetMeasuredAt } }. Returns { status: 'sent' | 'edited' | 'repeat', markedPresent, credit, asVisitor, closesAt,
// closesText, serverNow }.
export async function sendFeedback(deps, caller, data = {}) {
  const uid = needUid(caller);
  const sessionId = needId(data.sessionId);
  const clientId = data.clientId;
  if (typeof clientId !== 'string' || !FEEDBACK.clientId.test(clientId)) fail('bad-request');
  const queued = parseQueued(data.queued);

  const result = await deps.db.runTransaction(async (tx) => {
    const L = await load(tx, deps, uid, sessionId);
    const { P, session, cohort, group, trackId, now, win, place } = L;
    if (place.role === 'facilitator') fail('facilitator');
    if (place.role === 'away') fail('away', { hostSessionId: place.hostSessionId });
    if (place.role === 'not-expected') fail('not-expected');

    const answerId = `${sessionId}_${uid}`;
    const answerPath = P.answer(sessionId, uid);
    const existing = await read(tx, deps, answerPath);
    const zone = personZone(deps, cohort, place.member?.tz, data.zone);
    const out = (status, extra) => ({
      status,
      asVisitor: place.role === 'visitor',
      number: session.number,
      closesAt: win.closesAt,
      closesText: formatTime(win.closesAt, zone),
      serverNow: now,
      ...extra,
    });
    // the same submission again (a retry after a lost reply, the offline queue sending twice): nothing changes
    if (existing && existing.clientId === clientId) {
      return { result: out('repeat', { markedPresent: existing.credit === true, credit: existing.credit === true }) };
    }

    const time = acceptTime({ win, now, queued, graceHours: L.graceHours });
    const form = formFor(cohort, trackId);
    const values = checkAnswers(form, data.answers);
    const privateText = checkPrivate(data.private);
    const k = session.number;
    const common = { cohortId: session.cohortId, sessionId, groupId: session.groupId, trackId, number: k, uid };
    const actor = { uid, role: 'participant' };

    if (existing) {
      // edit until the window closes (a queued edit written before the close counts too, G-A3)
      const edits = (existing.edits || 0) + 1;
      if (edits > FEEDBACK.maxEdits) fail('too-many-edits');
      tx.set(deps.db.doc(answerPath), { ...existing, values, formVersion: form.version, hasPrivate: !!privateText, editedAt: now, editWrittenAt: time.writtenAt, edits, clientId });
      writePrivate(tx, deps, P, answerId, common, privateText, existing.hasPrivate === true, now);
      await event(deps, tx, {
        cohortId: session.cohortId,
        type: 'answer.edit',
        actor,
        object: answerPath,
        before: { edits: existing.edits || 0 },
        after: { edits, via: time.via, formVersion: form.version },
        key: `${answerId}:answerEdit:${edits}`,
      });
      return { result: out('edited', { markedPresent: existing.credit === true, credit: existing.credit === true }), notify: false };
    }

    // first answer for (person, instance) (G-A2, I14); one credit per session number (I18)
    const asVisitor = place.role === 'visitor';
    const markPath = P.mark(session.cohortId, uid, k);
    const mark = await read(tx, deps, markPath);
    const creditedElsewhere = mark && FEEDBACK.credited.includes(mark.value) && mark.sessionId !== sessionId;
    const credit = !creditedElsewhere && !(mark && mark.final === true);
    tx.set(deps.db.doc(answerPath), {
      ...common,
      asVisitor,
      formVersion: form.version,
      values,
      hasPrivate: !!privateText,
      receivedAt: now,
      writtenAt: time.writtenAt,
      via: time.via,
      edits: 0,
      credit,
      void: false,
      clientId,
    });
    writePrivate(tx, deps, P, answerId, common, privateText, false, now);
    await event(deps, tx, {
      cohortId: session.cohortId,
      type: 'answer.receive',
      actor,
      object: answerPath,
      before: null,
      after: { asVisitor, credit, via: time.via, formVersion: form.version, number: k },
      key: `${answerId}:answerReceive:1`,
    });
    return { result: out('sent', { markedPresent: credit, credit }), first: true, notify: !testModeOn(cohort, null), cohortId: session.cohortId };
  });

  // T24 writes the mark (and settles the record) in its own transaction. A failure here never loses the credit: the
  // window close judges every answer again (attendance.js judge).
  if (result.first && typeof deps.onAnswer === 'function') {
    try {
      await deps.onAnswer({ sessionId, uid });
    } catch (e) {
      deps.log?.warn?.('feedback: onAnswer failed; the window close will judge it', { sessionId, code: e?.code });
    }
  }

  // E49: push "sent, thank you" after the commit, never in test mode; a failed push never fails the send
  if (result.notify && deps.notify?.send) {
    try {
      await deps.notify.send({ uid, kind: 'feedback', cohortId: result.cohortId, data: { sessionId } });
    } catch {
      /* the answer is saved; the page shows its own confirmation */
    }
  }
  return result.result;
}

function writePrivate(tx, deps, P, answerId, common, text, had, now) {
  const ref = deps.db.doc(P.private(answerId));
  if (text) tx.set(ref, { cohortId: common.cohortId, sessionId: common.sessionId, groupId: common.groupId, uid: common.uid, text, at: now });
  else if (had) tx.delete(ref);
}

// ---------- the admin Feedback screen (G17) ----------

const ADMIN_FIELDS = ['worked', 'better', 'other', 'docs'];
const HIDE_REASON_MAX = 500;

// plain reads (the overview writes nothing): db.doc(path).get(), db.collection(name).where(f, '==', v).get()
async function readDoc(deps, path) {
  const snap = await deps.db.doc(path).get();
  return snap && snap.exists !== false ? snap.data() : null;
}
async function readWhere(deps, name, field, value) {
  const q = await deps.db.collection(name).where(field, '==', value).get();
  return q.docs.map((d) => ({ id: d.id, ...d.data() }));
}
// LOGIC 4.2 has(): attendance.js resolveActor (the team.js rule: 2-step, accessEndsAt)
async function teamActor(deps, caller, cohortId) {
  if (typeof deps.actorFor === 'function') return deps.actorFor(caller, cohortId);
  return resolveActor(deps.db, caller, cohortId, { now: deps.now(), ...(deps.twoStep ? { twoStep: deps.twoStep } : {}) });
}
const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

// data: { cohortId, zone? }. Returns the input of feedback.model.js buildFeedback (INTEGRATION-G17.md section 3).
export async function feedbackOverview(deps, caller, data = {}) {
  needUid(caller);
  const cohortId = needId(data.cohortId);
  const who = await teamActor(deps, caller, cohortId);
  const admin = who?.admin === true;
  const powers = admin ? [] : who?.powers || [];
  if (!who || (!admin && !['feedback', 'reports', 'attendance'].some((p) => powers.includes(p)))) fail('not-allowed');
  const P = paths(deps);
  const cohort = await readDoc(deps, P.cohort(cohortId));
  if (!cohort) fail('not-found');
  const home = homeZone(deps, cohort);
  const zone = isZone(data.zone) ? data.zone : home;
  const now = deps.now();
  const groups = (await readWhere(deps, 'groups', 'cohortId', cohortId)).map((g) => ({ id: g.id, name: g.name || '', trackId: g.trackId ?? null, facilitatorUids: g.facilitatorUids || [], memberUids: g.memberUids || [] }));
  const byGroup = new Map(groups.map((g) => [g.id, g]));
  const leads = groups.filter((g) => g.facilitatorUids.includes(caller.uid)).map((g) => g.id);
  const sessions = await readWhere(deps, 'sessions', 'cohortId', cohortId);
  const answers = (await readWhere(deps, 'answers', 'cohortId', cohortId)).filter((a) => a.void !== true);
  const canRead = admin || powers.includes('feedback') || powers.includes('reports');
  const canName = admin || powers.includes('feedback');
  const outSessions = [];
  for (const s of sessions) {
    const g = byGroup.get(s.groupId);
    const stored = await readDoc(deps, P.window(s.id));
    const trackId = s.trackId || g?.trackId || null;
    const win = windowOf({ session: s, stored, windowHours: getSetting(cohort, trackId, 'feedback.windowHours'), now });
    const mine = answers.filter((a) => a.sessionId === s.id);
    const exp = expectedSenders({ session: s, group: g });
    const scores = canRead && mine.length ? { value: avg(mine.map((a) => a.values?.value).filter(Number.isInteger)), facilitation: avg(mine.map((a) => a.values?.facilitation).filter(Number.isInteger)) } : null;
    outSessions.push({ id: s.id, groupId: s.groupId, number: s.number, startsAt: ms(s.startsAt), status: s.status, window: { state: win.state, closesAt: win.closesAt }, expected: exp.all.length, sent: mine.length, scores });
  }
  const outAnswers = [];
  const people = {};
  if (canRead) {
    for (const a of answers) {
      const values = {};
      for (const f of ADMIN_FIELDS) if (typeof a.values?.[f] === 'string' && a.values[f].trim()) values[f] = a.values[f];
      if (!Object.keys(values).length) continue; // only answers with some words in them
      const answerId = `${a.sessionId}_${a.uid}`;
      const named = canName && !leads.includes(a.groupId); // R12, case 18, I26: never for a group the viewer leads
      const row = { answerId, sessionId: a.sessionId, values, hidden: a.hiddenFromFacilitator === true, version: a.hideVersion ?? 0 };
      if (row.hidden && a.hiddenReason) row.hiddenReason = a.hiddenReason;
      if (named) {
        row.uid = a.uid;
        if (!(a.uid in people)) people[a.uid] = { name: (await readDoc(deps, P.user(a.uid)))?.name || '' };
        row.name = people[a.uid].name;
        if (a.hasPrivate) {
          const priv = await readDoc(deps, P.private(answerId));
          if (priv?.text) row.private = priv.text;
        }
      }
      outAnswers.push(row);
    }
  }
  return {
    now,
    homeZone: home,
    zone,
    viewer: { uid: caller.uid, role: admin ? 'admin' : 'operator', powers, leads },
    cohort: { id: cohortId, name: cohort.name || '', status: cohort.status ?? null, tracks: (cohort.tracks || []).map((t) => ({ id: t.id, name: t.name || '' })), settings: cohort.settings || {}, settingsVersion: cohort.settingsVersion ?? cohort.version ?? 0 },
    groups: groups.map(({ memberUids: _m, ...g }) => g),
    sessions: outSessions,
    answers: outAnswers,
    people,
  };
}

// data: { answerId, hidden, reason, version }. Sets answers/{answerId}.hiddenFromFacilitator, read by digest.js
// compose and T28 buildDigest. The reason stays on the answer for the team; the event carries no free text.
export async function feedbackHide(deps, caller, data = {}) {
  const uid = needUid(caller);
  const answerId = needId(data.answerId);
  const hidden = data.hidden === true;
  const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
  if (hidden && !reason) fail('reason-needed');
  if (reason.length > HIDE_REASON_MAX) fail('bad-request', { field: 'reason' });
  const P = paths(deps);
  const path = `answers/${answerId}`;
  const a0 = await readDoc(deps, path);
  if (!a0) fail('not-found');
  const who = await teamActor(deps, caller, a0.cohortId);
  if (!who || !(who.admin === true || (who.powers || []).includes('feedback'))) fail('not-allowed');
  const group = await readDoc(deps, P.group(a0.groupId));
  if ((group?.facilitatorUids || []).includes(uid)) fail('conflict'); // LOGIC 4.3 "Hide a comment": not their own group
  // before the digest: a Sent or Skipped digest that covers the session can not be changed
  const digests = await readWhere(deps, 'digests', 'groupId', a0.groupId);
  if (digests.some((d) => (d.sessionIds || []).includes(a0.sessionId) && ['Sent', 'Skipped'].includes(d.state))) fail('digest-done');
  return deps.db.runTransaction(async (tx) => {
    const a = await read(tx, deps, path);
    if (!a) fail('not-found');
    const version = a.hideVersion ?? 0;
    if (Number.isInteger(data.version) && data.version !== version) fail('stale');
    if ((a.hiddenFromFacilitator === true) === hidden) return { hidden, version, unchanged: true };
    const now = deps.now();
    tx.set(deps.db.doc(path), { ...a, hiddenFromFacilitator: hidden, hiddenReason: hidden ? reason : null, hiddenBy: uid, hiddenAt: now, hideVersion: version + 1 });
    await event(deps, tx, {
      cohortId: a.cohortId,
      type: hidden ? 'answer.hide' : 'answer.unhide',
      actor: { uid, role: who.admin ? 'admin' : 'operator', ...(who.admin ? {} : { power: 'feedback' }) },
      object: path,
      before: { hidden: a.hiddenFromFacilitator === true },
      after: { hidden },
      key: `${answerId}:hide:${version + 1}`,
    });
    return { hidden, version: version + 1 };
  });
}

// ---------- the callables, for the coordinator's onCall wrapper ----------

// Each takes the onCall request ({ auth, data }) and returns plain data; errors are FeedbackError (toHttpsError).
export function callables(deps) {
  const wrap = (fn) => (request) => fn(deps, request?.auth, request?.data || {});
  return { feedbackView: wrap(feedbackView), sendFeedback: wrap(sendFeedback), feedbackOverview: wrap(feedbackOverview), feedbackHide: wrap(feedbackHide) };
}
