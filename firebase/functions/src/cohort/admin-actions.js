// Admin People and Sessions actions (2.11, gap filler G21). The server for the buttons T30 drew with no callable behind
// them (src/astro/admin-v2/people.*, sessions.*, INTEGRATION-T30.md section 8):
//
//   remindFeedback   Sessions sheet "Remind the N left": one feedback reminder to every expected sender of this
//                    instance who has not sent the form, only while its window is open (LOGIC E52 by hand, 2.8).
//   emailSelected    People "Email selected": a short team email to chosen people of the cohort (LOGIC 4.3 "Send ad
//                    hoc email": power emails, recipients inside the cohort, opt-outs; caps stay with the sender).
//   addFacilitator   People "Add facilitator": a facilitator record Invited, by hand (LOGIC 2.5, E10, E17, G-F1 typo
//                    check, I7, I35 on acceptance) and the invite email per auto.facilitatorDetails.
//   skipWeek         Sessions "Skip a week for all": every group (or one group, or one track) loses one cohort week;
//                    each Scheduled session from that week on moves one week later in the group's zone, so the
//                    count stays and the series grows one week (LOGIC E32). Windows follow (T24 scheduleWindow), the
//                    calendar follows (T20 moveInstance) and a short notice goes (R10), both through a T04 job under
//                    auto.skipAdd (Automatic, Ask me first, Off).
//   addSession       Sessions "Add session": session k + 1 for one group (LOGIC E33), its window (T24) and its
//                    calendar event (T20 addSession) through a T04 job under auto.skipAdd.
//
//   const aa = createAdminActions(deps)
//   aa.remindFeedback(auth, data) ...      the five actions; aa.callables wraps them for index.js (req.auth, req.data)
//   aa.executors                           undo executors (T16) for the five, by kind
//   aa.jobs                                T04 job specs to register: adminSkipFollowUp, adminAddFollowUp
//
// Who (LOGIC 4.2, 4.3): an admin (deps.isAdmin), or an operator with the power in this cohort, a second step in this
// sign-in and the cohort's accessEndsAt not passed (team.js livePowers, the one helper every module asks).
//   remindFeedback sessions or attendance (the screen shows the button for either); emailSelected emails;
//   addFacilitator people; skipWeek and addSession sessions.
//
// Every change writes events through T02's writeEvent(tx, input, { db }) in the same transaction, with cohortId (I28).
// Idempotent: reminders and notices by dedupeKey (keys.js) per person and object version; a team email by the
// screen's requestId; a facilitator by cohort and email; a skipped week by cohort, group and Monday; an added session
// by its number (sessions/{groupId}-s{k}). Test mode (jobs.js testModeOn) is ON unless the cohort turned it off; the
// outbox row carries it and the sender writes to the team only. Nothing here talks to Google, Slack or a mail server.
//
// deps = {
//   db           Admin SDK Firestore (doc, collection, where, get, runTransaction)
//   writeEvent   events.js writeEvent (default); called (tx, input, { db })
//   isAdmin      async (auth) -> bool (src/reminders.js isAdminCaller)
//   twoStep?     (auth) -> bool (team.js defaultTwoStep)      now? () -> ms      getSetting? shared/settings.js
//   authAdmin?   Admin SDK Auth (getUserByEmail), to bind a facilitator invite to an existing account
//   runner?      T04 job runner: schedule(input). Needed by skipWeek and addSession (the calendar follow-up)
//   calendar?    T20 calendar service: moveInstance, addSession (used by the jobs)
//   attendance?  T24 service: scheduleWindow({ sessionId })   onSessionMoved? T26 rq.onSessionMoved({ sessionId })
//   undo?        T16 service: hold(...). When given, every action that mails others or changes the calendar is held
//   homeZone?    the org's home zone when settings/org has none (tests); logger?
// }
//
// Times: stored as Date (firebase-admin makes a Timestamp); every time a person reads is made by the mail builder in
// their zone (T22 data.mjs); the facts here are instants and zones. No date, zone or cohort id is written in this file.

import { canMove, facilitator as facilitatorTable, instance as instanceTable } from '../../shared/logic/index.js';
import { SESSION, V2_PATTERNS } from '../../shared/schemas/cohort-limits.js';
import { sessionDoc } from '../../shared/schemas/cohort.js';
import { getSetting as defaultGetSetting } from '../../shared/settings.js';
import { addDaysInZone, addDaysToDate, atLocalTime, isZone, localDate, WEEKDAYS, zonedParts } from '../../shared/time.js';
import { writeEvent as defaultWriteEvent } from './events.js';
import { testModeOn } from './jobs.js';
import { dedupeKey } from './keys.js';
import { defaultTwoStep, livePowers, cohortOpen } from './team.js';
import { createHash } from 'node:crypto';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const OUTBOX = 'outbox';
export const TEAM_EMAILS = 'teamEmails';
export const SKIPS = 'sessionSkips';
export const FACILITATORS = 'facilitators';
// a held facilitator add waits here with the email and the name (server only; the undo hold keeps only the id)
export const INVITES = 'facilitatorInvites';
const trackName = (cohort, id) => (cohort?.tracks || []).find((t) => t?.id === id)?.name || id;
export const WINDOWS = 'windows'; // T24 windows/{sessionId} (shared/schemas windowDoc)
export const ORG_DOC = 'settings/org';
export const MAX_RECIPIENTS = 100;
export const SUBJECT = Object.freeze({ min: 3, max: 120 });
export const BODY = Object.freeze({ min: 10, max: 4000 });
export const REASON_MAX = 500;
export const GROUP_LIVE = Object.freeze(['Published', 'Running']);
// participant records that no longer get the group's mail
export const GONE = Object.freeze(['Removed', 'Withdrew', 'MovedToNext']);
// the feedback form page (T23)
export const FORM_PATH = '/account/feedback';
export const ACCOUNT_PATH = '/account';

export const TEMPLATES = Object.freeze({
  reminder: 'feedbackReminder', // cohort-feedback-reminder (E52)
  note: 'teamNote', // cohort-team-note: NEW, T22 to add (INTEGRATION-G21.md)
  invite: 'facilitatorInvite', // cohort-facilitator-invite, alias of cohort-facilitator-welcome (E17)
  skipped: 'sessionSkipped', // cohort-session-skipped, alias of cohort-session-cancelled (kind skipped, R10)
});
// the dedupeKey template part (keys.js: lower camel); one manual reminder per person per instance version
const KEYS = Object.freeze({ reminder: 'teamFeedbackReminder', note: 'teamNote', invite: 'facilitatorInvite', skipped: 'sessionSkipped' });

export const JOBS = Object.freeze({ skip: 'adminSkipFollowUp', add: 'adminAddFollowUp' });
export const UNDO_KINDS = Object.freeze({
  remind: 'adminActions.remindFeedback',
  email: 'adminActions.emailSelected',
  facilitator: 'adminActions.addFacilitator',
  skip: 'adminActions.skipWeek',
  add: 'adminActions.addSession',
});
export const AUTOMATION = Object.freeze({ skipAdd: 'auto.skipAdd', invite: 'auto.facilitatorDetails', reminder: 'auto.feedbackReminder' });

const ID_RE = new RegExp(V2_PATTERNS.ID);
const UID_RE = new RegExp(V2_PATTERNS.UID);
const TRACK_RE = new RegExp(V2_PATTERNS.TRACK_ID);
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const REQUEST_RE = /^[A-Za-z0-9_-]{8,64}$/;
const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;

// ---------- errors ----------

export class AdminActionError extends Error {
  // code: an HttpsError code for index.js; reason: a stable key for the screen; problems: details, when there are some
  constructor(code, reason, message, problems = []) {
    super(message);
    this.name = 'AdminActionError';
    this.code = code;
    this.reason = reason;
    this.problems = problems;
  }
}

// Plain words for every refusal (the screens show them as they are)
export const MESSAGES = {
  signIn: 'Sign in first.',
  unverified: 'Verify your email first.',
  notTeam: 'Only the team can do this.',
  twoStep: 'Turn on 2-step sign-in first. No 2-step, no team actions.',
  accessEnded: "This cohort's team access has ended.",
  noPower: 'You do not have the power for this in this cohort.',
  noCohort: 'That cohort does not exist.',
  noHomeZone: 'The organisation has no home time zone yet. Set it in Settings.',
  noSession: 'That session does not exist in this cohort.',
  noGroup: 'That group does not exist in this cohort.',
  windowClosed: 'The feedback form for this session is not open now, so there is nobody to remind.',
  badRequest: 'Something in the request is not right.',
  badSubject: `Write a subject of ${SUBJECT.min} to ${SUBJECT.max} characters.`,
  badBody: `Write a message of ${BODY.min} to ${BODY.max} characters.`,
  noRecipients: 'Choose at least one person.',
  tooMany: `Choose at most ${MAX_RECIPIENTS} people at a time.`,
  notInCohort: 'Some of the people you chose are not in this cohort.',
  badEmail: 'That email address does not look right.',
  badName: 'Write their name.',
  noTrack: 'Choose one of this cohort’s tracks.',
  self: 'You can not add yourself. Someone else on the team must do it.',
  participantHere: 'This person is a participant in this cohort, so they can not also facilitate in it.',
  otherFacilitatorState: 'This person already has a facilitator place in this cohort.',
  badWeek: 'Choose a week.',
  cannotSkip: 'That week can not be skipped. See the list of problems.',
  nothingToSkip: 'No group meets in that week.',
  notWired: 'The calendar follow-up is not connected on this server yet.',
  badStart: 'Choose a start time in the future.',
  badNumber: 'The session list changed. Reload and try again.',
  tooManySessions: `A group can have at most ${SESSION.number.max} sessions.`,
  clash: 'That time clashes with another session of this group or of its facilitators.',
  pastAccessEnd: "That time is after this cohort's access ends.",
};

const fail = (code, reason, problems) => {
  throw new AdminActionError(code, reason, MESSAGES[reason] || MESSAGES.badRequest, problems);
};

// ---------- small pure helpers (exported for the tests) ----------

export function ms(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
  if (typeof v === 'string') {
    const n = Date.parse(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const plainText = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim();
const uniq = (list) => [...new Set(list)];
const sha = (s) => createHash('sha256').update(String(s), 'utf8').digest('hex');
const lower = (s) => String(s ?? '').trim().toLowerCase();
const zoneOf = (member, homeZone) => (isZone(member?.tz) ? member.tz : homeZone);
const groupZoneOf = (group, homeZone) => (isZone(group?.schedule?.tz) ? group.schedule.tz : homeZone);

// The cohort week (Monday 00:00 to the next Monday 00:00 in the home zone, LOGIC 5.5) that holds a home zone date
export function weekRange(date, homeZone) {
  if (typeof date !== 'string' || !DATE_RE.test(date) || !isZone(homeZone)) return null;
  const noon = atLocalTime(date, '12:00', homeZone);
  const monday = addDaysToDate(date, -WEEKDAYS.indexOf(zonedParts(noon, homeZone).weekday));
  return { monday, start: atLocalTime(monday, '00:00', homeZone), end: atLocalTime(addDaysToDate(monday, 7), '00:00', homeZone) };
}

// G-F1: a domain one or two letters away from a common one, or a misspelt ending. Returns the suggestion or null.
export const COMMON_DOMAINS = Object.freeze([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com',
  'icloud.com', 'proton.me', 'protonmail.com', 'rediffmail.com', 'aisafetyindia.org',
]);
const ENDINGS = { con: 'com', cmo: 'com', ocm: 'com', comm: 'com', cm: 'com', om: 'com', ogr: 'org', orgg: 'org', rog: 'org', nte: 'net', ent: 'net' };
function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
export function typoSuggestion(email, known = COMMON_DOMAINS) {
  const at = String(email || '').lastIndexOf('@');
  if (at < 1) return null;
  const domain = lower(email.slice(at + 1));
  if (known.includes(domain)) return null;
  const close = known.find((k) => distance(domain, k) <= 2);
  if (close) return close;
  const parts = domain.split('.');
  const end = parts[parts.length - 1];
  if (ENDINGS[end]) return [...parts.slice(0, -1), ENDINGS[end]].join('.');
  return null;
}

// LOGIC 2.8: the window is open now. A windows/{id} record (T24) wins; before it exists, start to start + W.
export function windowOpenNow({ session, win, windowHours, now }) {
  if (!session || ['Cancelled', 'NotHeld'].includes(session.status)) return false;
  const start = ms(session.startsAt);
  if (start == null || now < start) return false;
  if (win) {
    if (win.state !== 'Open') return false;
    const close = ms(win.extendedUntil) ?? ms(win.closesAt);
    return close != null && now < close;
  }
  return now < start + windowHours * HOUR;
}

// Opted out of our email? The account page's switch (users/{uid}.emailOptOut, emailOptOutAt) and the unsubscribe link
// (optouts/{uid}.optOut, at): the later one wins. Same rule as src/reminders.js optedOut (not imported: it loads the
// functions runtime). A hard bounce or complaint also stops mail (LOGIC 3.3 rule 6).
export function mailBlocked(profile, optout) {
  const p = profile || {};
  if (['hardBounce', 'complaint'].includes(p.emailStatus)) return true;
  const pSet = 'emailOptOut' in p;
  const oSet = !!optout && 'optOut' in optout;
  if (!oSet) return p.emailOptOut === true;
  if (!pSet) return optout.optOut === true;
  return (ms(optout.at) ?? -1) >= (ms(p.emailOptOutAt) ?? -1) ? optout.optOut === true : p.emailOptOut === true;
}

// Facilitator clash check for planned starts: for each changed session, any other session (of its group, or of
// another group one of its facilitators leads) whose time overlaps. sessions: [{ id, groupId, start, minutes }].
export function clashes(changed, others, facilitatorsOf) {
  const out = [];
  const facs = (gid) => facilitatorsOf.get(gid) || [];
  for (const c of changed) {
    for (const o of others) {
      if (o.id === c.id) continue;
      const overlap = c.start < o.start + o.minutes * MIN && o.start < c.start + c.minutes * MIN;
      if (!overlap) continue;
      const shared = o.groupId === c.groupId ? ['group'] : facs(c.groupId).filter((u) => facs(o.groupId).includes(u));
      if (shared.length) out.push({ sessionId: c.id, with: o.id, why: o.groupId === c.groupId ? 'sameGroup' : 'facilitator' });
    }
  }
  return out;
}

// ---------- request parsing (shape only) ----------

const obj = (d) => (d && typeof d === 'object' && !Array.isArray(d) ? d : {});
const idOf = (v) => (typeof v === 'string' && ID_RE.test(v) ? v : null);
const needCohortId = (d) => idOf(obj(d).cohortId) || fail('invalid-argument', 'badRequest');
const reasonOf = (v) => (v == null ? '' : oneLine(v, REASON_MAX));

export function parseEmail(data) {
  const d = obj(data);
  const cohortId = needCohortId(d);
  if (!Array.isArray(d.uids) || d.uids.length === 0) fail('invalid-argument', 'noRecipients');
  const uids = uniq(d.uids);
  if (uids.length > MAX_RECIPIENTS) fail('invalid-argument', 'tooMany');
  if (!uids.every((u) => typeof u === 'string' && UID_RE.test(u))) fail('invalid-argument', 'badRequest');
  const subject = oneLine(d.subject, SUBJECT.max + 1);
  if (subject.length < SUBJECT.min || subject.length > SUBJECT.max) fail('invalid-argument', 'badSubject');
  const body = plainText(d.body);
  if (body.length < BODY.min || body.length > BODY.max) fail('invalid-argument', 'badBody');
  if (typeof d.requestId !== 'string' || !REQUEST_RE.test(d.requestId)) fail('invalid-argument', 'badRequest');
  return { cohortId, uids, subject, body, requestId: d.requestId };
}

export function parseFacilitator(data) {
  const d = obj(data);
  const cohortId = needCohortId(d);
  const email = lower(d.email);
  if (!EMAIL_RE.test(email) || email.length > 254) fail('invalid-argument', 'badEmail');
  const name = oneLine(d.name, 101);
  if (!name || name.length > 100) fail('invalid-argument', 'badName');
  if (typeof d.trackId !== 'string' || !TRACK_RE.test(d.trackId)) fail('invalid-argument', 'noTrack');
  return { cohortId, email, name, trackId: d.trackId, confirmSpelling: d.confirmSpelling === true };
}

export function parseSkip(data) {
  const d = obj(data);
  const cohortId = needCohortId(d);
  if (typeof d.weekOf !== 'string' || !DATE_RE.test(d.weekOf)) fail('invalid-argument', 'badWeek');
  const groupId = d.groupId == null ? null : idOf(d.groupId) || fail('invalid-argument', 'badRequest');
  const trackId = d.trackId == null ? null : (typeof d.trackId === 'string' && TRACK_RE.test(d.trackId) ? d.trackId : fail('invalid-argument', 'badRequest'));
  return { cohortId, weekOf: d.weekOf, groupId, trackId, reason: reasonOf(d.reason), preview: d.preview === true };
}

export function parseAdd(data) {
  const d = obj(data);
  const cohortId = needCohortId(d);
  const groupId = idOf(d.groupId) || fail('invalid-argument', 'noGroup');
  const startsAt = ms(d.startsAt);
  if (startsAt == null) fail('invalid-argument', 'badStart');
  if (!Number.isSafeInteger(d.number) || d.number < SESSION.number.min) fail('invalid-argument', 'badNumber');
  if (d.number > SESSION.number.max) fail('failed-precondition', 'tooManySessions');
  return { cohortId, groupId, startsAt, number: d.number, reason: reasonOf(d.reason), preview: d.preview === true };
}

// ---------- the service ----------

export function createAdminActions(deps = {}) {
  const { db, isAdmin } = deps;
  if (!db || typeof db.runTransaction !== 'function' || typeof isAdmin !== 'function') throw new TypeError('createAdminActions needs db and isAdmin');
  const writeEvent = deps.writeEvent || defaultWriteEvent;
  const twoStep = deps.twoStep || defaultTwoStep;
  const now = deps.now || (() => Date.now());
  const getSetting = deps.getSetting || defaultGetSetting;
  const log = deps.logger || console;
  const stamp = (t) => new Date(t);

  const doc = (path) => db.doc(path);
  const data = (snap) => (snap?.exists ? { id: snap.id, ...snap.data() } : null);
  const setting = (cohort, trackId, key) => getSetting(cohort ?? null, trackId ?? null, key);
  const ev = (tx, input) => writeEvent(tx, input, { db });

  async function homeZoneOf(get = (r) => r.get()) {
    const org = data(await get(doc(ORG_DOC)));
    const z = org?.homeZone ?? deps.homeZone ?? null;
    if (!isZone(z)) fail('failed-precondition', 'noHomeZone');
    return z;
  }

  // LOGIC 4.2 has(p, power, c) for any of `anyOf`. Returns the actor and the cohort record.
  async function teamActor(auth, cohortId, anyOf) {
    if (!auth?.uid) fail('unauthenticated', 'signIn');
    if (auth.token?.email_verified !== true) fail('permission-denied', 'unverified');
    const cohort = data(await doc(`cohorts/${cohortId}`).get());
    if (!cohort) fail('not-found', 'noCohort');
    const t = now();
    const email = lower(auth.token?.email);
    if ((await isAdmin(auth)) === true) return { actor: { uid: auth.uid, role: 'admin', admin: true, powers: [], power: null, email }, cohort };
    const staff = data(await doc(`staff/${auth.uid}`).get());
    if (staff?.role !== 'operator') fail('permission-denied', 'notTeam');
    if (twoStep(auth) !== true) fail('permission-denied', 'twoStep');
    if (!cohortOpen(cohort, t)) fail('permission-denied', 'accessEnded');
    const powers = livePowers({ staff, auth, cohort, cohortId, now: t, twoStep });
    const power = anyOf.find((p) => powers.includes(p));
    if (!power) fail('permission-denied', 'noPower');
    return { actor: { uid: auth.uid, role: 'operator', admin: false, powers, power, email }, cohort };
  }
  const eventActor = (a) => (a ? { uid: a.uid, role: a.role, ...(a.power ? { power: a.power } : {}) } : 'system');
  const tableActor = (a) => ({ admin: a?.admin === true, powers: a?.powers || [] });

  // the outbox row of LOGIC 1.1 object 36, the shape attendance.js and requests.js write
  function queueMail(tx, { key, template, cohortId, toUid = null, toEmail = null, zone, testMode, at, facts }) {
    tx.create(db.collection(OUTBOX).doc(key), {
      templateKey: template,
      cohortId,
      ...(toUid ? { toPersonId: toUid } : {}),
      ...(toEmail ? { toEmail } : {}),
      zoneUsed: zone,
      dedupeKey: key,
      scheduledAt: stamp(at),
      status: 'Queued',
      testMode: testMode !== false,
      data: facts,
    });
  }

  // Undo (LOGIC 3.3 rule 5): hold the action for undo.seconds when T16 is wired; else run it now
  async function heldOrRun({ kind, actor, cohort, trackId = null, objectRef, payload, key, automation, reason }, run) {
    if (deps.undo && typeof deps.undo.hold === 'function') {
      // privacy: the hold keeps the actor's uid, role and powers, never their email (undo holds are kept for days)
      const { email: _e, ...who } = actor;
      const h = await deps.undo.hold({ cohort, trackId, actor: eventActor(actor), kind, objectRef, payload: { ...payload, actor: who }, jobKey: key, automation, reason: reason || kind });
      return { state: 'held', ...h };
    }
    return run(payload, actor);
  }

  // ===== remindFeedback (E52 by hand) =====

  async function remindFeedback(auth, input) {
    const d = obj(input);
    const cohortId = needCohortId(d);
    const sessionId = idOf(d.sessionId) || fail('invalid-argument', 'noSession');
    const { actor, cohort } = await teamActor(auth, cohortId, ['sessions', 'attendance']);
    // the check before any hold, so the screen hears "closed" at once
    await runRemind({ cohortId, sessionId }, actor, { check: true });
    return heldOrRun({ kind: UNDO_KINDS.remind, actor, cohort, objectRef: `sessions/${sessionId}`, payload: { cohortId, sessionId }, key: `${sessionId}:remindFeedback:${now()}`, reason: 'feedback reminder' }, (p, a) => runRemind(p, a));
  }

  async function runRemind({ cohortId, sessionId }, actor, { check = false } = {}) {
    const at = now();
    return db.runTransaction(async (tx) => {
      const session = data(await tx.get(doc(`sessions/${sessionId}`)));
      if (!session || session.cohortId !== cohortId) fail('not-found', 'noSession');
      const cohort = data(await tx.get(doc(`cohorts/${cohortId}`)));
      if (!cohort) fail('not-found', 'noCohort');
      const group = data(await tx.get(doc(`groups/${session.groupId}`)));
      if (!group) fail('not-found', 'noGroup');
      const homeZone = await homeZoneOf((r) => tx.get(r));
      const trackId = session.trackId ?? group.trackId ?? null;
      const W = setting(cohort, trackId, 'feedback.windowHours');
      const win = data(await tx.get(doc(`${WINDOWS}/${sessionId}`)));
      if (!windowOpenNow({ session, win, windowHours: W, now: at })) fail('failed-precondition', 'windowClosed');
      // expected senders (LOGIC 5.5): members at the start, not away visiting, not Not held for them (R2), plus visitors
      const visitors = uniq(session.visitorUids || []);
      const candidates = uniq([...(group.memberUids || []).filter((u) => !visitors.includes(u)), ...visitors]);
      const people = [];
      for (const uid of candidates) {
        const member = data(await tx.get(doc(`members/${cohortId}_${uid}`)));
        const visit = visitors.includes(uid) ? null : data(await tx.get(doc(`visits/${sessionId}_${uid}`)));
        const answer = data(await tx.get(doc(`answers/${sessionId}_${uid}`)));
        const key = dedupeKey(KEYS.reminder, sessionId, session.version ?? 0, uid);
        const sent = data(await tx.get(db.collection(OUTBOX).doc(key)));
        people.push({ uid, member, visit, answer, key, sent });
      }
      const expected = people.filter((p) => visitors.includes(p.uid) || (p.member && !GONE.includes(p.member.status) && p.visit?.state !== 'Booked' && !(p.member.notHeldForThem || []).includes(session.number)));
      const left = expected.filter((p) => !p.answer || p.answer.void === true);
      const toSend = left.filter((p) => !p.sent);
      const summary = { expected: expected.length, left: left.length, sent: toSend.length, already: left.length - toSend.length };
      if (check) return { state: 'ok', ...summary };
      if (!left.length) return { state: 'nobody', ...summary };
      if (!toSend.length) return { state: 'already', ...summary };
      const testMode = testModeOn(cohort, AUTOMATION.reminder);
      const start = ms(session.startsAt);
      const closesAt = win ? ms(win.extendedUntil) ?? ms(win.closesAt) : start + W * HOUR;
      for (const p of toSend) {
        queueMail(tx, {
          key: p.key,
          template: TEMPLATES.reminder,
          cohortId,
          toUid: p.uid,
          zone: zoneOf(p.member, homeZone),
          testMode,
          at,
          facts: { number: session.number, startAt: start, closesAt, windowHours: W, groupName: group.name, groupZone: groupZoneOf(group, homeZone), formPath: `${FORM_PATH}?session=${encodeURIComponent(sessionId)}`, byTeam: true },
        });
      }
      ev(tx, { cohortId, type: 'session.feedbackRemind', actor: eventActor(actor), object: `sessions/${sessionId}`, before: null, after: { sent: toSend.length, left: left.length, expected: expected.length, version: session.version ?? 0, testMode } });
      return { state: 'sent', ...summary };
    });
  }

  // ===== emailSelected (ad hoc team email) =====

  async function emailSelected(auth, input) {
    const req = parseEmail(input);
    const { actor, cohort } = await teamActor(auth, req.cohortId, ['emails']);
    await runEmail(req, actor, { check: true });
    return heldOrRun({ kind: UNDO_KINDS.email, actor, cohort, objectRef: `${TEAM_EMAILS}/${req.cohortId}_${req.requestId}`, payload: req, key: `${req.cohortId}_${req.requestId}:teamEmail:0`, reason: 'team email' }, (p, a) => runEmail(p, a));
  }

  async function runEmail({ cohortId, uids, subject, body, requestId }, actor, { check = false } = {}) {
    const at = now();
    const recordRef = doc(`${TEAM_EMAILS}/${cohortId}_${requestId}`);
    return db.runTransaction(async (tx) => {
      const prev = data(await tx.get(recordRef));
      if (prev) return { state: 'already', sent: prev.sent ?? 0, skipped: prev.skipped ?? 0, requestId };
      const cohort = data(await tx.get(doc(`cohorts/${cohortId}`)));
      if (!cohort) fail('not-found', 'noCohort');
      const homeZone = await homeZoneOf((r) => tx.get(r));
      const rows = [];
      const outside = [];
      for (const uid of uids) {
        const member = data(await tx.get(doc(`members/${cohortId}_${uid}`)));
        if (!member) {
          outside.push(uid);
          continue;
        }
        const profile = data(await tx.get(doc(`users/${uid}`)));
        const optout = data(await tx.get(doc(`optouts/${uid}`)));
        rows.push({ uid, member, profile, blocked: !profile || mailBlocked(profile, optout) });
      }
      // never to people outside the grant's cohorts (LOGIC 4.1 emails): the whole send is refused
      if (outside.length) fail('failed-precondition', 'notInCohort', outside.map((uid) => ({ uid, reason: 'notInCohort' })));
      const send = rows.filter((r) => !r.blocked);
      const skipped = rows.length - send.length;
      if (check) return { state: 'ok', sent: send.length, skipped };
      const testMode = testModeOn(cohort);
      for (const r of send) {
        queueMail(tx, {
          key: dedupeKey(KEYS.note, `${cohortId}_${requestId}`, 0, r.uid),
          template: TEMPLATES.note,
          cohortId,
          toUid: r.uid,
          zone: zoneOf(r.member, homeZone),
          testMode,
          at,
          facts: { subject, body, trackId: r.member.trackId ?? null },
        });
      }
      tx.set(recordRef, { cohortId, requestId, subject, body, uids: send.map((r) => r.uid), sent: send.length, skipped, by: actor.uid, testMode, createdAt: stamp(at) });
      ev(tx, { cohortId, type: 'email.teamSent', actor: eventActor(actor), object: `${TEAM_EMAILS}/${cohortId}_${requestId}`, before: null, after: { sent: send.length, skipped, subject, bodyLength: body.length, testMode } });
      return { state: 'sent', sent: send.length, skipped, requestId };
    });
  }

  // ===== addFacilitator (E10, E17) =====

  async function addFacilitator(auth, input) {
    const req = parseFacilitator(input);
    const { actor, cohort } = await teamActor(auth, req.cohortId, ['people']);
    if (!actor.admin && actor.email && actor.email === req.email) fail('permission-denied', 'self');
    const tracks = Array.isArray(cohort.tracks) ? cohort.tracks : [];
    if (!tracks.some((t) => t && t.id === req.trackId && t.active !== false)) fail('invalid-argument', 'noTrack');
    // G-F1 before anything is written: the screen asks "did you mean ...?" and sends confirmSpelling to go on
    const suggestion = typoSuggestion(req.email);
    if (suggestion && !req.confirmSpelling) {
      return { state: 'checkSpelling', suggestion: `${req.email.slice(0, req.email.lastIndexOf('@') + 1)}${suggestion}` };
    }
    let uid = null;
    if (deps.authAdmin && typeof deps.authAdmin.getUserByEmail === 'function') {
      try {
        const user = await deps.authAdmin.getUserByEmail(req.email);
        // I35: the record binds to an account only when its email is verified; otherwise acceptance binds it later
        uid = user?.uid && user.emailVerified === true ? user.uid : null;
      } catch (e) {
        if (e?.code !== 'auth/user-not-found') throw e;
      }
    }
    if (uid && uid === actor.uid) fail('permission-denied', 'self');
    await runFacilitator({ ...req, uid }, actor, { check: true });
    // privacy: the email and the name wait in a server only invite record; the undo hold keeps only its id and the uid
    const inviteId = facilitatorIdFor(req.cohortId, uid, req.email);
    if (deps.undo && typeof deps.undo.hold === 'function') {
      await db.doc(`${INVITES}/${inviteId}`).set({ cohortId: req.cohortId, trackId: req.trackId, email: req.email, name: req.name, uid: uid ?? null, by: actor.uid, createdAt: stamp(now()) });
    }
    const payload = deps.undo && typeof deps.undo.hold === 'function' ? { cohortId: req.cohortId, trackId: req.trackId, uid: uid ?? null, inviteId } : { ...req, uid };
    return heldOrRun({ kind: UNDO_KINDS.facilitator, actor, cohort, trackId: req.trackId, objectRef: `${FACILITATORS}/${facilitatorIdFor(req.cohortId, uid, req.email)}`, payload, key: `${facilitatorIdFor(req.cohortId, uid, req.email)}:facilitatorAdd:0`, automation: AUTOMATION.invite, reason: 'facilitator added' }, (p, a) => runFacilitator(p, a));
  }

  async function runFacilitator(p, actor, { check = false } = {}) {
    let { cohortId, email, name, trackId, uid } = p;
    if (p.inviteId && !email) {
      // a held add: the email and the name come from the server only invite record, read at run time
      const inv = data(await db.doc(`${INVITES}/${p.inviteId}`).get());
      if (!inv) return { state: 'gone' };
      ({ email, name } = inv);
    }
    const at = now();
    const id = facilitatorIdFor(cohortId, uid, email);
    const ref = doc(`${FACILITATORS}/${id}`);
    // I4: one record per person per cohort, by account and by invited email
    const byEmail = await db.collection(FACILITATORS).where('cohortId', '==', cohortId).where('invitedEmail', '==', email).get();
    const sameEmail = byEmail.docs.find((s) => s.id !== id);
    return db.runTransaction(async (tx) => {
      const prev = data(await tx.get(ref));
      if (prev || sameEmail) {
        const rec = prev || { id: sameEmail.id, ...sameEmail.data() };
        if (rec.state === 'Invited' || rec.state === 'Accepted') return { state: 'already', facilitatorId: rec.id, recordState: rec.state };
        fail('failed-precondition', 'otherFacilitatorState');
      }
      const cohort = data(await tx.get(doc(`cohorts/${cohortId}`)));
      if (!cohort) fail('not-found', 'noCohort');
      const homeZone = await homeZoneOf((r) => tx.get(r));
      const member = uid ? data(await tx.get(doc(`members/${cohortId}_${uid}`))) : null;
      // I7: never a participant and a facilitator in one cohort
      if (member?.role === 'participant') fail('failed-precondition', 'participantHere');
      if (member?.role === 'facilitator' && member.status !== 'Invited') fail('failed-precondition', 'otherFacilitatorState');
      const ok = canMove(facilitatorTable, null, 'Invited', { actor: tableActor(actor), event: 'invite', domainChecked: true, isParticipantInCohort: false });
      if (!ok) fail('permission-denied', 'noPower');
      const mode = setting(cohort, trackId, AUTOMATION.invite);
      if (check) return { state: 'ok', mode };
      const testMode = testModeOn(cohort, AUTOMATION.invite);
      tx.set(ref, { cohortId, trackId, personId: uid, invitedEmail: email, name, state: 'Invited', source: 'team', addedBy: actor.uid, version: 1, createdAt: stamp(at), updatedAt: stamp(at) });
      // the People screen lists members/{cohortId}_{uid}: made now when the account is known (acceptance does it otherwise)
      if (uid && !member) tx.set(doc(`members/${cohortId}_${uid}`), { cohortId, uid, role: 'facilitator', trackId, status: 'Invited', createdAt: stamp(at), updatedAt: stamp(at) });
      const facts = { name, firstName: name.split(/\s+/)[0], trackId, accountPath: `${ACCOUNT_PATH}?cohort=${encodeURIComponent(cohortId)}&invite=${encodeURIComponent(id)}`, invitedEmail: email };
      const key = dedupeKey(KEYS.invite, id, 1);
      let invite = 'off';
      if (mode === 'Automatic') {
        queueMail(tx, { key, template: TEMPLATES.invite, cohortId, toUid: uid, toEmail: email, zone: homeZone, testMode, at, facts });
        invite = 'queued';
      } else if (mode === 'AskFirst') {
        tx.set(doc(`approvals/facilitatorInvite_${id}`), {
          cohortId,
          trackId,
          kind: 'facilitatorInvite',
          subject: `${FACILITATORS}/${id}`,
          subjectRef: `${FACILITATORS}/${id}`,
          // privacy: no email or name in the item; Approve reads them from facilitators/{id} at send time
          payload: { mail: { key, template: TEMPLATES.invite, toUid: uid, facilitatorId: id, zone: homeZone, testMode, facts: { trackId: facts.trackId, accountPath: facts.accountPath } } },
          preview: { title: 'Send a facilitator invite', text: `A new facilitator for the ${trackName(cohort, trackId)} track`, action: 'Send invite' },
          state: 'Waiting',
          powerNeeded: 'people',
          version: 1,
          createdAt: stamp(at),
          updatedAt: stamp(at),
        });
        invite = 'waiting';
      }
      ev(tx, { cohortId, type: 'facilitator.add', actor: eventActor(actor), object: `${FACILITATORS}/${id}`, before: null, after: { state: 'Invited', trackId, account: !!uid, invite, testMode } });
      return { state: 'added', facilitatorId: id, invite, account: !!uid };
    });
  }

  // ===== skipWeek (E32) =====

  async function skipWeek(auth, input) {
    const req = parseSkip(input);
    const { actor, cohort } = await teamActor(auth, req.cohortId, ['sessions']);
    const plan = await planSkip(req, cohort);
    if (req.preview) return { state: 'preview', ...publicPlan(plan) };
    if (plan.problems.length) fail('failed-precondition', 'cannotSkip', plan.problems);
    if (!plan.groups.length) {
      if (plan.already.length) return { state: 'done', week: plan.week.monday, groups: plan.already, untouched: plan.untouched };
      fail('failed-precondition', 'nothingToSkip');
    }
    if (!deps.runner || typeof deps.runner.schedule !== 'function') fail('failed-precondition', 'notWired');
    const payload = { cohortId: req.cohortId, weekOf: req.weekOf, groupId: req.groupId, trackId: req.trackId, reason: req.reason };
    return heldOrRun({ kind: UNDO_KINDS.skip, actor, cohort, trackId: req.trackId, objectRef: `cohorts/${req.cohortId}`, payload, key: `${req.cohortId}_${plan.week.monday}:skipWeek:${req.groupId || req.trackId || 'all'}`, automation: AUTOMATION.skipAdd, reason: req.reason || 'skip a week' }, (p, a) => runSkip(p, a));
  }

  async function planSkip({ cohortId, weekOf, groupId, trackId }, cohort) {
    const t = now();
    const homeZone = await homeZoneOf();
    const week = weekRange(weekOf, homeZone);
    if (!week) fail('invalid-argument', 'badWeek');
    const groupSnap = await db.collection('groups').where('cohortId', '==', cohortId).get();
    const allGroups = groupSnap.docs.map(data);
    if (groupId && !allGroups.some((g) => g.id === groupId)) fail('not-found', 'noGroup');
    const chosen = allGroups.filter((g) => GROUP_LIVE.includes(g.status) && (!groupId || g.id === groupId) && (!trackId || g.trackId === trackId));
    const sessSnap = await db.collection('sessions').where('cohortId', '==', cohortId).get();
    const sessions = sessSnap.docs.map(data).filter((s) => s.status !== 'Cancelled');
    const accessEnd = ms(cohort.accessEndsAt);
    const problems = [];
    const groups = [];
    const untouched = [];
    const already = [];
    for (const g of chosen) {
      const gz = groupZoneOf(g, homeZone);
      // done before (a retried request, a second tap): that group is left as it is
      if ((await doc(`${SKIPS}/${cohortId}_${g.id}_${week.monday}`).get()).exists) {
        already.push({ groupId: g.id, name: g.name, state: 'already', sessions: 0 });
        continue;
      }
      const gs = sessions.filter((s) => s.groupId === g.id).sort((a, b) => ms(a.startsAt) - ms(b.startsAt));
      const inWeek = gs.filter((s) => ms(s.startsAt) >= week.start && ms(s.startsAt) < week.end);
      if (!inWeek.length) {
        untouched.push({ groupId: g.id, name: g.name, why: 'noSession' });
        continue;
      }
      const started = inWeek.filter((s) => s.status !== 'Scheduled' || ms(s.startsAt) <= t);
      if (started.length) {
        problems.push(...started.map((s) => ({ groupId: g.id, sessionId: s.id, number: s.number, reason: 'started' })));
        continue;
      }
      const from = ms(inWeek[0].startsAt);
      const shift = gs
        .filter((s) => s.status === 'Scheduled' && ms(s.startsAt) >= from)
        .map((s) => {
          const start = ms(s.startsAt);
          const to = addDaysInZone(start, 7, gz);
          return { sessionId: s.id, number: s.number, version: s.version, from: start, to, durationMin: s.durationMin, trackId: s.trackId ?? g.trackId };
        });
      for (const s of shift) if (accessEnd != null && s.to >= accessEnd) problems.push({ groupId: g.id, sessionId: s.sessionId, number: s.number, reason: 'pastAccessEnd' });
      groups.push({ group: g, groupZone: gz, shift });
    }
    // facilitator clashes once every planned move is in place (one group skipped while a shared facilitator's other
    // group is not, say)
    const moved = new Map(groups.flatMap((x) => x.shift.map((s) => [s.sessionId, s])));
    const facilitatorsOf = new Map(allGroups.map((g) => [g.id, g.facilitatorUids || []]));
    const after = sessions.map((s) => ({ id: s.id, groupId: s.groupId, start: moved.get(s.id)?.to ?? ms(s.startsAt), minutes: s.durationMin || 0 }));
    const changed = after.filter((s) => moved.has(s.id));
    for (const c of clashes(changed, after, facilitatorsOf)) problems.push({ groupId: after.find((s) => s.id === c.sessionId).groupId, sessionId: c.sessionId, with: c.with, reason: c.why === 'sameGroup' ? 'clash' : 'facilitatorClash' });
    return { week, homeZone, groups, untouched, already, problems };
  }

  const publicPlan = (plan) => ({
    week: { monday: plan.week.monday, start: plan.week.start, end: plan.week.end, homeZone: plan.homeZone },
    groups: plan.groups.map((x) => ({ groupId: x.group.id, name: x.group.name, groupZone: x.groupZone, sessions: x.shift.map((s) => ({ sessionId: s.sessionId, number: s.number, from: s.from, to: s.to })) })),
    untouched: plan.untouched,
    already: plan.already,
    problems: plan.problems,
  });

  async function runSkip({ cohortId, weekOf, groupId = null, trackId = null, reason = '' }, actor) {
    const cohort = data(await doc(`cohorts/${cohortId}`).get());
    if (!cohort) fail('not-found', 'noCohort');
    const plan = await planSkip({ cohortId, weekOf, groupId, trackId }, cohort);
    if (plan.problems.length) fail('failed-precondition', 'cannotSkip', plan.problems);
    const W = (tr) => setting(cohort, tr, 'feedback.windowHours');
    const deadlineH = (tr) => setting(cohort, tr, 'checkin.deadlineHours');
    const out = [...plan.already];
    // one transaction per group: at most 20 sessions, so well under Firestore's 500 writes
    for (const { group, shift } of plan.groups) {
      const markerId = `${cohortId}_${group.id}_${plan.week.monday}`;
      const markerRef = doc(`${SKIPS}/${markerId}`);
      const at = now();
      const r = await db.runTransaction(async (tx) => {
        if ((await tx.get(markerRef)).exists) return { state: 'already' };
        const current = [];
        for (const s of shift) current.push(data(await tx.get(doc(`sessions/${s.sessionId}`))));
        // first decision wins (LOGIC 4.4 fresh): anything that moved since the plan leaves this group alone
        const stale = current.some((c, i) => !c || c.version !== shift[i].version || c.status !== 'Scheduled' || ms(c.startsAt) !== shift[i].from || ms(c.startsAt) <= at);
        if (stale) return { state: 'changed' };
        const written = [];
        for (const [i, s] of shift.entries()) {
          if (!canMove(instanceTable, 'Scheduled', 'Scheduled', { actor: tableActor(actor), event: 'move', now: at, startAt: s.from, gm: { M1: true, M2: true, M3: true, M4: true, M5: true } })) fail('permission-denied', 'noPower');
          const version = (current[i].version ?? 0) + 1;
          const deadline = s.to + (W(s.trackId) + deadlineH(s.trackId)) * HOUR;
          tx.set(doc(`sessions/${s.sessionId}`), { startsAt: stamp(s.to), version, movedFrom: stamp(s.from), checkInDeadlineAt: stamp(deadline), updatedAt: stamp(at) }, { merge: true });
          ev(tx, { cohortId, type: 'session.skipWeek', actor: eventActor(actor), object: `sessions/${s.sessionId}`, before: { startsAt: new Date(s.from).toISOString(), version: current[i].version }, after: { startsAt: new Date(s.to).toISOString(), version, weekOf: plan.week.monday }, reason: reason || undefined });
          written.push({ sessionId: s.sessionId, number: s.number, from: s.from, to: s.to, version, durationMin: s.durationMin });
        }
        tx.set(markerRef, { cohortId, groupId: group.id, trackId: group.trackId, weekOf: plan.week.monday, sessions: written, by: actor.uid, reason: reason || null, createdAt: stamp(at) });
        return { state: 'skipped', written };
      });
      out.push({ groupId: group.id, name: group.name, state: r.state, sessions: r.written?.length ?? 0 });
      if (r.state !== 'skipped') continue;
      // after the commit: the windows follow (T24, Locked), visits and substitutes are re-checked (T26), and the
      // calendar and the notice go through one T04 job per group under auto.skipAdd
      for (const s of r.written) await afterInstanceChange(s.sessionId, true);
      await deps.runner.schedule({ job: JOBS.skip, objectRef: `${SKIPS}/${markerId}`, version: 0, cohortId, trackId: group.trackId ?? null, runAt: now(), data: { markerId } });
    }
    return { state: 'done', week: plan.week.monday, groups: out, untouched: plan.untouched };
  }

  async function afterInstanceChange(sessionId, moved) {
    const steps = [];
    if (deps.attendance && typeof deps.attendance.scheduleWindow === 'function') steps.push(() => deps.attendance.scheduleWindow({ sessionId }));
    if (moved && typeof deps.onSessionMoved === 'function') steps.push(() => deps.onSessionMoved({ sessionId }));
    for (const step of steps) {
      try {
        await step();
      } catch (e) {
        // the change is committed; a failed follow-up is logged and retried by its owner's sweep, never rolled back
        log.warn('admin-actions: follow-up failed', sessionId, e?.message);
      }
    }
  }

  // ===== addSession (E33) =====

  async function addSession(auth, input) {
    const req = parseAdd(input);
    const { actor, cohort } = await teamActor(auth, req.cohortId, ['sessions']);
    const check = await runAdd(req, actor, { check: true });
    if (req.preview || check.state === 'already') return check;
    if (!deps.runner || typeof deps.runner.schedule !== 'function') fail('failed-precondition', 'notWired');
    return heldOrRun({ kind: UNDO_KINDS.add, actor, cohort, trackId: check.trackId, objectRef: `sessions/${check.sessionId}`, payload: { cohortId: req.cohortId, groupId: req.groupId, startsAt: req.startsAt, number: req.number, reason: req.reason }, key: `${check.sessionId}:addSession:0`, automation: AUTOMATION.skipAdd, reason: req.reason || 'session added' }, (p, a) => runAdd(p, a));
  }

  async function runAdd({ cohortId, groupId, startsAt, number, reason = '' }, actor, { check = false } = {}) {
    const at = now();
    const sessionId = `${groupId}-s${number}`; // groups.js sessionIdFor
    // the reads a transaction can not query: the group's sessions and its facilitators' other groups
    const group0 = data(await doc(`groups/${groupId}`).get());
    if (!group0 || group0.cohortId !== cohortId) fail('not-found', 'noGroup');
    const facGroups = new Map([[groupId, group0]]);
    for (const f of group0.facilitatorUids || []) {
      const snap = await db.collection('groups').where('cohortId', '==', cohortId).where('facilitatorUids', 'array-contains', f).get();
      for (const g of snap.docs.map(data)) facGroups.set(g.id, g);
    }
    const others = [];
    for (const gid of facGroups.keys()) {
      const snap = await db.collection('sessions').where('groupId', '==', gid).get();
      others.push(...snap.docs.map(data).filter((s) => s.status !== 'Cancelled'));
    }
    const out = await db.runTransaction(async (tx) => {
      const existing = data(await tx.get(doc(`sessions/${sessionId}`)));
      if (existing) {
        if (ms(existing.startsAt) === startsAt) return { state: 'already', sessionId, number };
        fail('aborted', 'badNumber');
      }
      const cohort = data(await tx.get(doc(`cohorts/${cohortId}`)));
      if (!cohort) fail('not-found', 'noCohort');
      const group = data(await tx.get(doc(`groups/${groupId}`)));
      if (!group || group.cohortId !== cohortId) fail('not-found', 'noGroup');
      if (!GROUP_LIVE.includes(group.status)) fail('failed-precondition', 'noGroup');
      const homeZone = await homeZoneOf((r) => tx.get(r));
      const mine = others.filter((s) => s.groupId === groupId);
      const next = Math.max(0, ...mine.map((s) => s.number || 0), ...(await existingNumbers(tx, groupId, mine))) + 1;
      if (number !== next) fail('aborted', 'badNumber');
      if (number > SESSION.number.max) fail('failed-precondition', 'tooManySessions');
      if (!(startsAt > at)) fail('invalid-argument', 'badStart');
      const accessEnd = ms(cohort.accessEndsAt);
      if (accessEnd != null && startsAt >= accessEnd) fail('failed-precondition', 'pastAccessEnd');
      const trackId = group.trackId;
      const durationMin = group.schedule?.durationMin || setting(cohort, trackId, 'sessionLengthMin');
      const facilitatorsOf = new Map([...facGroups].map(([id, g]) => [id, g.facilitatorUids || []]));
      const list = others.map((s) => ({ id: s.id, groupId: s.groupId, start: ms(s.startsAt), minutes: s.durationMin || 0 }));
      const found = clashes([{ id: sessionId, groupId, start: startsAt, minutes: durationMin }], list, facilitatorsOf);
      if (found.length) fail('failed-precondition', 'clash', found);
      if (!canMove(instanceTable, null, 'Scheduled', { actor: tableActor(actor), event: 'create', gm: { M1: true, M2: true, M3: true, M4: true, M5: true } })) fail('permission-denied', 'noPower');
      const W = setting(cohort, trackId, 'feedback.windowHours');
      const deadline = startsAt + (W + setting(cohort, trackId, 'checkin.deadlineHours')) * HOUR;
      const rec = { cohortId, groupId, trackId, number, startsAt: stamp(startsAt), durationMin, status: 'Scheduled', version: 1, checkInDeadlineAt: stamp(deadline), createdAt: stamp(at), updatedAt: stamp(at) };
      const okShape = sessionDoc.safeParse(rec);
      if (!okShape.success) fail('invalid-argument', 'badRequest');
      const summary = { state: check ? 'ok' : 'added', sessionId, number, trackId, startsAt, durationMin, groupZone: groupZoneOf(group, homeZone) };
      if (check) return summary;
      tx.create(doc(`sessions/${sessionId}`), rec);
      ev(tx, { cohortId, type: 'session.add', actor: eventActor(actor), object: `sessions/${sessionId}`, before: null, after: { number, startsAt: new Date(startsAt).toISOString(), groupId, version: 1 }, reason: reason || undefined });
      return summary;
    });
    if (check || out.state !== 'added') return out;
    await afterInstanceChange(sessionId, false);
    await deps.runner.schedule({ job: JOBS.add, objectRef: `sessions/${sessionId}`, version: 1, cohortId, trackId: out.trackId ?? null, runAt: now(), data: { groupId, sessionId } });
    return out;
  }

  // Cancelled sessions keep their number, so k + 1 counts them too (the reads above left them out)
  async function existingNumbers(tx, groupId, mine) {
    const nums = [];
    const top = Math.max(0, ...mine.map((s) => s.number || 0));
    for (let k = top + 1; k <= SESSION.number.max; k += 1) {
      const s = await tx.get(doc(`sessions/${groupId}-s${k}`));
      if (!s.exists) break;
      nums.push(k);
    }
    return nums;
  }

  // ===== T04 jobs: the calendar follow-up and the notice, under auto.skipAdd =====

  const calCtx = (ctx) => ({ testMode: ctx.testMode, teamEmails: ctx.teamEmails, dryRun: ctx.dryRun === true });
  const noCalendar = (e) => e?.status === 404 || e?.reason === 'noInstance' || /no calendar/i.test(String(e?.message));

  async function skipFollowUp(ctx) {
    const marker = data(await db.doc(ctx.objectRef).get());
    if (!marker) return { state: 'gone' };
    const group = data(await doc(`groups/${marker.groupId}`).get());
    const result = { moved: 0, noCalendar: 0, notices: 0 };
    if (deps.calendar && typeof deps.calendar.moveInstance === 'function') {
      for (const s of marker.sessions || []) {
        try {
          const r = await deps.calendar.moveInstance({ groupId: marker.groupId, sessionId: s.sessionId, version: s.version, startAt: s.to, durationMin: s.durationMin, ctx: calCtx(ctx) });
          if (r?.changed) result.moved += 1;
        } catch (e) {
          if (!noCalendar(e)) throw e; // the runner retries with backoff (T04)
          result.noCalendar += 1;
        }
      }
    } else result.noCalendar = (marker.sessions || []).length;
    // R10: one short notice per person, about the first session that moved
    const first = (marker.sessions || [])[0];
    if (group && first) {
      result.notices = await db.runTransaction(async (tx) => {
        const homeZone = await homeZoneOf((r) => tx.get(r));
        const visitors = data(await tx.get(doc(`sessions/${first.sessionId}`)))?.visitorUids || [];
        const uids = uniq([...(group.memberUids || []), ...(group.facilitatorUids || []), ...visitors]);
        const rows = [];
        for (const uid of uids) {
          const key = dedupeKey(KEYS.skipped, marker.id, 0, uid);
          const sent = (await tx.get(db.collection(OUTBOX).doc(key))).exists;
          const member = data(await tx.get(doc(`members/${marker.cohortId}_${uid}`)));
          if (!sent && member && !GONE.includes(member.status)) rows.push({ uid, key, member });
        }
        const at = now();
        for (const r of rows) {
          queueMail(tx, { key: r.key, template: TEMPLATES.skipped, cohortId: marker.cohortId, toUid: r.uid, zone: zoneOf(r.member, homeZone), testMode: ctx.testMode, at, facts: { kind: 'skipped', number: first.number, startAt: first.from, newStartAt: first.to, groupName: group.name, groupZone: groupZoneOf(group, homeZone), sessionMinutes: first.durationMin } });
        }
        if (rows.length) ev(tx, { cohortId: marker.cohortId, type: 'session.skipNotice', actor: eventActor(ctx.actor?.uid ? ctx.actor : null), object: `${SKIPS}/${marker.id}`, before: null, after: { notices: rows.length, testMode: ctx.testMode !== false } });
        return rows.length;
      });
    }
    return result;
  }

  async function addFollowUp(ctx) {
    const s = data(await db.doc(ctx.objectRef).get());
    if (!s || s.status === 'Cancelled') return { state: 'gone' };
    if (!deps.calendar || typeof deps.calendar.addSession !== 'function') return { calendar: 'none' };
    try {
      const r = await deps.calendar.addSession({ groupId: s.groupId, sessionId: s.id, startAt: ms(s.startsAt), durationMin: s.durationMin, ctx: calCtx(ctx) });
      return { calendar: r?.changed ? 'added' : 'already' };
    } catch (e) {
      if (noCalendar(e)) return { calendar: 'none' };
      throw e;
    }
  }

  // job specs for runner.register(name, spec): plain names, no dots (jobs.js JOB_NAME)
  const jobs = {
    [JOBS.skip]: {
      automation: AUTOMATION.skipAdd,
      provider: 'calendar',
      approval: { kind: 'skipAdd', power: 'sessions' },
      run: skipFollowUp,
      plan: async (ctx) => {
        const m = data(await db.doc(ctx.objectRef).get());
        return { groupId: m?.groupId ?? null, sessions: (m?.sessions || []).length, weekOf: m?.weekOf ?? null };
      },
    },
    [JOBS.add]: {
      automation: AUTOMATION.skipAdd,
      provider: 'calendar',
      approval: { kind: 'skipAdd', power: 'sessions' },
      run: addFollowUp,
      plan: async (ctx) => {
        const s = data(await db.doc(ctx.objectRef).get());
        return { sessionId: s?.id ?? null, number: s?.number ?? null, startsAt: ms(s?.startsAt) };
      },
    },
  };

  // admin-api.js createAdminApi({ handlers }): Approve on a facilitatorInvite item sends the invite. The address and the
  // name are read now from the facilitator record (server only), never kept in the item.
  const approvalHandlers = {
    facilitatorInvite: {
      async approve({ approval }) {
        const m = approval?.payload?.mail;
        if (!m || typeof m.facilitatorId !== 'string') fail('failed-precondition', 'badItem');
        return db.runTransaction(async (tx) => {
          const rec = data(await tx.get(doc(`${FACILITATORS}/${m.facilitatorId}`)));
          if (!rec || rec.state !== 'Invited') return { state: 'skipped', why: rec ? rec.state : 'gone' };
          const name = rec.name || '';
          queueMail(tx, { key: m.key, template: m.template, cohortId: rec.cohortId, toUid: m.toUid ?? rec.personId ?? null, toEmail: rec.invitedEmail, zone: m.zone, testMode: m.testMode, at: now(), facts: { ...m.facts, name, firstName: name.split(/\s+/)[0], invitedEmail: rec.invitedEmail } });
          return { state: 'sent' };
        });
      },
    },
  };

  // T16 executors: the held action runs as the person who asked for it
  const exec = (fn) => (job) => fn(job.payload, job.payload?.actor || job.actor);
  const executors = {
    [UNDO_KINDS.remind]: exec(runRemind),
    [UNDO_KINDS.email]: exec(runEmail),
    [UNDO_KINDS.facilitator]: exec(runFacilitator),
    [UNDO_KINDS.skip]: exec(runSkip),
    [UNDO_KINDS.add]: exec(runAdd),
  };

  const callables = {
    remindFeedback: (req) => remindFeedback(req.auth, req.data),
    cohortEmailSelected: (req) => emailSelected(req.auth, req.data),
    cohortAddFacilitator: (req) => addFacilitator(req.auth, req.data),
    cohortSkipWeek: (req) => skipWeek(req.auth, req.data),
    cohortAddSession: (req) => addSession(req.auth, req.data),
  };

  return { remindFeedback, emailSelected, addFacilitator, skipWeek, addSession, planSkip, jobs, executors, approvalHandlers, callables };
}

// facilitators/{cohortId}_{uid} as decisions.js writes it; before an account exists, a stable id from the email
export function facilitatorIdFor(cohortId, uid, email) {
  return uid ? `${cohortId}_${uid}` : `${cohortId}_e${sha(lower(email)).slice(0, 24)}`;
}
