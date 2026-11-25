// The admin server pieces the finished admin v2 screens call (2.11, gap filler G1). INTEGRATION-G1.md registers them.
//
//   cohortSetup        T09: { op: 'create' | 'save' | 'preview' | 'homeZone' | 'orgSettings' | 'testMode' | 'testRead' } (the last two G18). Create a cohort, save its settings,
//                      tracks and overrides, and the "who it affects" preview (G-R1). LOGIC 4.3 "Create cohort",
//                      "Change cohort or track settings", "Change automation mode".
//                      op 'applications' (12 Nov 2026, the applications switch plan): open, schedule, close, reopen
//                      or cancel applications of one cohort. Owner or admin only, one cohort.applications event.
//   approvals          LOGIC 1.1 object 30 (the Needs you items) as one service: add, peek and resolve inside another
//                      module's transaction (T14, T19, T21, T24, T25 call add(tx, ...)), and the team's list, approve,
//                      decline and snooze ("Not now", T08). An event for each.
//   cohortNames        T08: { uids } -> { people: { uid: { name, phone? } } }, for the team only, in their cohorts.
//   serverTime         T08: {} -> { now } (LOGIC 0.1: the browser clock is never trusted).
//   orgSettings        T08 and T09: the settings/org record { homeZone, adminCount, connectors } for the team.
//   writeCohortStats   cohortStats/{cohortId}: the counts the Today page shows (attendance and feedback per track, at
//                      risk, applications, waiting items, and today's autopilot counts for operators without auditRead).
//
// Who may do what (LOGIC 4.2): admins (deps.isAdmin, src/reminders.js isAdminCaller) everything here. An operator
// (staff/{uid} role 'operator', T10) only with the power for that cohort (its list or '*'), a second step in this
// sign-in (team.js defaultTwoStep, the same rule as the Team screen) and only until the cohort's accessEndsAt.
//
// Every change writes one events/{id} entry with T02's writeEvent, in the same transaction (I28). A projection
// (cohortStats) is derived data and writes no event, as T07's public cohort cache.
//
// Everything outside this file comes in through deps (BUILD-BRIEF: no real Google or Firebase here):
//   db          Admin SDK Firestore (doc, collection, where, get, runTransaction with tx.get/set/update/delete)
//   writeEvent  (tx, {cohortId, type, actor, object, before, after, reason, key?}) T02
//   isAdmin     async (auth) -> bool
//   now         () -> ms (server time). twoStep (auth) -> bool (default team.js defaultTwoStep)
//   runner      T04 job runner, optional: approve(approvalId, actor) for items a job holds, schedule(input) for E54b
//   handlers    optional { [kind]: { approve?(ctx), decline?(ctx) } } for kinds another module carries out
//   profileOf   optional async (uid) -> { name, phone? }; default users/{uid}
//   logger      optional console-like
//
// Times: nothing here formats a time for a person; the stats day is the org's home zone (shared/time.js). No date,
// zone or cohort id is written in this file.

import { COHORT_V2, G10_PATTERNS, OPERATOR, V2_PATTERNS } from '../../shared/schemas/cohort-limits.js';
import { cohortConfig, powersIn } from '../../shared/schemas/cohort.js';
import { getSetting, isAllowed, isKnownKey, isLocked, SPECS, storageOf } from '../../shared/settings.js';
import { atLocalTime, isZone, localDate, zonedParts } from '../../shared/time.js';
import { applicationsState, MOVED_ON, msOf as msOfField, TAKING, windowOf } from '../../shared/logic/applications.js';
import { finalMisses, MARK } from './attendance.js';
import { testModeOn } from './jobs.js';
import { ALL_COHORTS_EVENT, cohortOpen, defaultTwoStep } from './team.js';

export const APPROVALS = 'approvals';
export const STATS = 'cohortStats';
export const ORG_DOC = 'settings/org';
export const LOCK_MS = 5 * 60 * 1000; // LOGIC 4.4: a lock lasts 5 minutes
export const REMOVAL_SNOOZE_DAYS = 7; // LOGIC 3.2 and R7
export const MAX_UIDS = 200;
export const PAYLOAD_MAX = 20000; // characters of JSON in an approval payload
const DAY = 24 * 60 * 60 * 1000;
const IN_MAX = 30; // Firestore 'in' takes at most 30 values

const ID_RE = new RegExp(V2_PATTERNS.ID);
const UID_RE = new RegExp(V2_PATTERNS.UID);
const TRACK_RE = new RegExp(V2_PATTERNS.TRACK_ID);
const KIND_RE = /^[a-z][A-Za-z0-9]{0,59}$/;
const POWERS = new Set(OPERATOR.powers);

// ---------- Approval kinds (LOGIC 1.1 object 30 and 3.2, plus the kinds later tasks proposed) ----------
// power: the power that decides it, with `approve` (an item's own powerNeeded wins). adminOnly: never an operator.
// act: what Approve does here. 'ack' marks it Done (the team handled it: a flag); 'job' hands it to the T04 runner
// (any item with a job field); 'screen' is decided on its own screen by its own module (approve here only when a
// handler is registered for it). Decline and Not now work for every kind.
export const KINDS = Object.freeze({
  decisionBatch: { power: 'decide', act: 'screen' }, // T12 send
  publishGroups: { power: 'groups', act: 'screen' },
  removal: { power: 'people', act: 'screen' }, // T24 + T16 undo
  switchNeedsLook: { power: 'groups', act: 'screen' },
  trackChange: { power: 'groups', act: 'screen' },
  nextCohort: { power: 'groups', act: 'screen' },
  didNotComplete: { power: 'certificates', act: 'screen' },
  testimonial: { power: 'testimonials', act: 'screen' },
  inviteFacilitate: { power: 'people', act: 'screen' },
  facilitatorsBack: { power: 'people', act: 'screen' },
  noCheckin: { power: 'sessions', act: 'ack' },
  checkinConflict: { power: 'sessions', act: 'screen' },
  lowFormShare: { power: 'attendance', act: 'screen' },
  notHeldNoDate: { power: 'sessions', act: 'screen' },
  moveRequest: { power: 'sessions', act: 'screen' },
  notPlaced: { power: 'groups', act: 'screen' }, // T19 notPlacedDecide
  noSubstitute: { power: 'sessions', act: 'screen' },
  calendarFailed: { power: 'sessions', act: 'screen' },
  googleSignIn: { power: null, act: 'ack', adminOnly: true },
  bounce: { power: 'people', act: 'ack' },
  belowMin: { power: 'groups', act: 'ack' }, // Approve = keep it running
  lowConfirmRate: { power: 'people', act: 'screen' }, // T15 override
  concern: { power: 'people', act: 'ack' },
  inboxReply: { power: 'people', act: 'ack' },
  attendanceClaim: { power: 'attendance', act: 'screen' }, // T24
  reflectionReopen: { power: 'certificates', act: 'screen' },
  rollover: { power: 'people', act: 'screen' },
  ambassadorBadge: { power: 'growth', act: 'screen', adminOnly: true },
  goLive: { power: null, act: 'screen', adminOnly: true },
  connectorProblem: { power: null, act: 'ack', adminOnly: true }, // G18: a connector check failed
  // proposed by later tasks
  confirmNudges: { power: 'people', act: 'screen' }, // T14
  missedEmail: { power: 'attendance', act: 'screen' }, // T24
  waitlistOffer: { power: 'people', act: 'screen' }, // T15
  waitlistClose: { power: 'people', act: 'screen' }, // T15
  slackTask: { power: 'people', act: 'ack' }, // T21: done by hand in Slack
});

const OPEN_STATES = new Set(['Waiting', 'NotNow']);

export class AdminApiError extends Error {
  constructor(code, reason, message, details) {
    super(message);
    this.code = code; // an HttpsError code
    this.reason = reason; // a stable key for the screen
    if (details !== undefined) this.details = details;
  }
}

export const MESSAGES = {
  signIn: 'Sign in first.',
  unverified: 'Verify your email first.',
  notTeam: 'Only the team can do this.',
  twoStep: 'Sign in again with your second step to do this.',
  noPower: 'You need a power for this cohort that you do not have.',
  adminOnly: 'Only an admin can do this.',
  badRequest: 'Something in the request is not right.',
  noCohort: 'That cohort does not exist.',
  exists: 'A cohort with that id exists.',
  closed: 'This cohort is closed. Its settings can not change.',
  locked: 'That setting is fixed. It always runs on its own.',
  badValue: 'One of the values is not allowed.',
  unknownKey: 'One of the settings does not exist.',
  noTrackLevel: 'That setting can not change for one track.',
  orgLevel: 'That setting is for the whole organisation. An admin changes it in the org settings.',
  removeTrack: 'A track can only be removed while the cohort is being planned.',
  formatFixed: 'The format can not change once onboarding has started.',
  problems: 'Fix the problems first.',
  stale: 'Someone changed this while you looked. Open it again.',
  noApproval: 'That item is gone.',
  notOpen: 'Someone already decided this.',
  conflict: 'Someone else on the team must decide this.',
  handling: 'Someone on the team is handling this.',
  ownScreen: 'Decide this on its own screen.',
  badZone: 'That time zone does not exist.',
  tooMany: `At most ${MAX_UIDS} people at a time.`,
  // op 'applications' (the applications switch plan, sections 4 and 5)
  notAdmin: 'Only the owner or an admin can open or close applications.',
  closeBeforeOpen: 'Applications must close after they open.',
  closePast: 'The close date has already passed.',
  openPast: 'The open date has already passed. Open applications now instead.',
  startBeforeClose: 'The course must start after applications close.',
  noHomeZone: 'Set the home zone in Settings first.',
  otherOpen: 'Another cohort is taking applications at the same time. Close it first.',
  needNameTrack: 'Give the cohort a name and turn on a track first.',
  needDate: 'Choose the dates first.',
  wrongState: 'That can not be done while applications are in this state.',
  movedOn: 'This cohort has moved on to Reviewing. Applications can not open again.',
  badDate: 'That date does not exist. Write it as YYYY-MM-DD.',
  dateTooFar: 'Applications can open and close at most 2 years from today.',
  startTooFar: 'The course must start within a year of applications closing.',
};
const fail = (code, reason, details) => new AdminApiError(code, reason, MESSAGES[reason] || MESSAGES.badRequest, details);

// ---------- small pure helpers (exported for the tests) ----------

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export const millis = (v) =>
  v == null ? null : typeof v === 'number' ? v : v instanceof Date ? v.getTime() : typeof v.toMillis === 'function' ? v.toMillis() : typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null;
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

// approvals/{kind}_{subject}: the subject ref with '/' made '_' (the id jobs.js, slack.js and attendance.js use too)
export function subjectRefOf(subject) {
  if (typeof subject === 'string') return subject;
  if (subject && typeof subject.path === 'string') return subject.path;
  if (isPlain(subject) && typeof subject.collection === 'string' && typeof subject.id === 'string') return `${subject.collection}/${subject.id}`;
  return null;
}
export const approvalIdFor = (kind, subject) => `${kind}_${String(subjectRefOf(subject) ?? '').replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 200);

// the freshness token of an item (LOGIC 4.4 fresh). An item a job holds keeps `version` as the job's version (T04
// needs it unchanged to run the job), so its token is `rev`; every other item uses `version`.
export const tokenOf = (d) => (d?.job ? (d.rev ?? 0) : (d?.version ?? 0));
const tokenField = (d) => (d?.job ? 'rev' : 'version');
// (an untouched job item also takes the job version the screen read, as T08 sends a.version)
export const fresh = (d, v) => v == null || v === tokenOf(d) || (Boolean(d?.job) && d.rev == null && v === d.version);

export const powerOf = (a) => a?.powerNeeded ?? KINDS[a?.kind]?.power ?? null;

// The person an item is about (LOGIC 4.2 conflict): nobody decides their own item.
export function subjectUid(a) {
  const s = a?.subject;
  const fromMap = isPlain(s) ? s.uid ?? s.personId : null;
  const ref = subjectRefOf(s) || a?.subjectRef || '';
  const m = /^members\/.+_([A-Za-z0-9-]{1,128})$/.exec(ref);
  return fromMap || a?.payload?.uid || a?.data?.uid || (m ? m[1] : null);
}

export function snoozeDaysFor(a, cohort, org) {
  if (a?.kind === 'removal') return REMOVAL_SNOOZE_DAYS;
  return getSetting(cohort || {}, null, 'needsYou.snoozeDays', org);
}

// "Priya S.": first name and the initial of the last (I37: rows carry names only through this callable)
export function shortName(name) {
  const parts = str(name, 100).split(' ').filter(Boolean);
  if (!parts.length) return '';
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

// ---------- settings: what a patch changes, and the checks (LOGIC 4.3, 5.7) ----------

export const CONFIG_FIELDS = Object.freeze(['name', 'format', 'tracks', 'sessionCount', 'sessionLengthMin', 'settings']);
export const FORMATS = Object.freeze(['weekly', 'flexible', 'intensive']);
const CREATE_FIELDS = new Set([...CONFIG_FIELDS, 'number', 'status', 'system', 'duplicatedFrom', 'createdBy', 'form']);
const CLOSED = new Set(['Closed', 'Archived']);

// ---------- test mode (G18 4.2; REVIEW-CODE-3 M2) ----------

export const TEST_FIELDS = Object.freeze(['testMode', 'testRecipients', 'dryRun']);
export const CONNECTORS = Object.freeze(['calendar', 'email', 'slack', 'push']);
export const CONNECTOR_STATES = Object.freeze(['connected', 'needed', 'problem']);
const AUTO_KEY = new RegExp(G10_PATTERNS.AUTO_KEY);
const TEST_EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

// every automation key either record names in testMode (besides `all`)
const testKeys = (...cs) => [...new Set(cs.flatMap((c) => (isPlain(c?.testMode) ? Object.keys(c.testMode).filter((k) => k !== 'all') : [])))];

// Go live: any automation (the `all` default or one named auto.* key) whose test mode is on before and off after
// (jobs.js testModeOn). The same rule as src/astro/admin-v2/cohort-setup.testmode.js goesLive (a test checks both).
export function goesLive(before, after) {
  return [null, ...testKeys(before, after)].some((k) => testModeOn(before, k) && !testModeOn(after, k));
}

// lower case, unique, at most COHORT_V2.maxTestRecipients, each a short email address; null when not a list of them
export function cleanEmails(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const x of list) {
    if (typeof x !== 'string') return null;
    const e = x.trim().toLowerCase();
    if (!e || e.length > COHORT_V2.email.max || !TEST_EMAIL.test(e)) return null;
    if (!out.includes(e)) out.push(e);
  }
  return out.length > COHORT_V2.maxTestRecipients ? null : out;
}

// the fields of a test mode record that are not right (an empty list is a sound record)
export function testFieldProblems(c) {
  const bad = [];
  const tm = c.testMode;
  if (tm !== undefined && typeof tm !== 'boolean' && !(isPlain(tm) && Object.entries(tm).every(([k, v]) => (k === 'all' || (AUTO_KEY.test(k) && isKnownKey(k))) && typeof v === 'boolean'))) bad.push('testMode');
  if (c.testRecipients !== undefined) {
    const r = cleanEmails(c.testRecipients);
    if (!r || r.length !== c.testRecipients.length) bad.push('testRecipients');
  }
  const anyOn = testModeOn(c) || testKeys(c).some((k) => testModeOn(c, k));
  if (anyOn && !(Array.isArray(c.testRecipients) && c.testRecipients.length)) bad.push('testRecipients');
  if (c.dryRun !== undefined && !(isPlain(c.dryRun) && Object.keys(c.dryRun).length <= COHORT_V2.maxDryRun && Object.entries(c.dryRun).every(([k, v]) => AUTO_KEY.test(k) && isKnownKey(k) && v === true))) bad.push('dryRun');
  return [...new Set(bad)];
}

const RUNNING = new Set(['Running', 'Closing']);
const FORMAT_FIXED = new Set(['Onboarding', 'Running', 'Closing', 'Closed', 'Archived']);
// the rules whose change while running needs the G-R1 preview (as T09's GUARDED_KEYS)
export const GUARDED_KEYS = Object.freeze(['sessionCount', 'sessionLengthMin', 'feedback.windowHours', 'feedback.offlineGraceHours', 'checkin.deadlineHours', 'attendance.claimHours', 'attendance.claimsPerCohort', 'attendance.minFormShare', 'maxMissed', 'reflectionRequired', 'projectRequired']);

export function applyPatch(before, patch) {
  const after = clone(before) || {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete after[k];
    else after[k] = clone(v);
  }
  return after;
}

// Every setting stored at the cohort level or as a track override, as 'trackId|key' -> value ('' for the cohort)
function storedSettings(c) {
  const out = new Map();
  for (const [k, v] of Object.entries(c?.settings?.windows || {})) out.set(`|${k}`, v);
  for (const [k, v] of Object.entries(c?.settings?.automations || {})) out.set(`|${k}`, v);
  for (const f of ['sessionCount', 'sessionLengthMin']) if (c?.[f] !== undefined) out.set(`|${f}`, c[f]);
  for (const t of c?.tracks || []) for (const [k, v] of Object.entries(t?.overrides || {})) out.set(`${t.id}|${k}`, v);
  return out;
}

// The changes a save makes: [{ trackId, key, before, after, power }]. power is 'automations' for a mode, else
// 'settings'. Throws AdminApiError for a change nobody may make (Locked, unknown, org level, a bad value).
export function settingChanges(before, after) {
  const out = [];
  const b = storedSettings(before);
  const a = storedSettings(after);
  const bad = [];
  for (const id of new Set([...b.keys(), ...a.keys()])) {
    if (same(b.get(id), a.get(id))) continue;
    const [tid, key] = [id.slice(0, id.indexOf('|')) || null, id.slice(id.indexOf('|') + 1)];
    const value = a.get(id);
    if (!isKnownKey(key)) { bad.push({ trackId: tid, key, reason: 'unknownKey' }); continue; }
    if (isLocked(key)) { bad.push({ trackId: tid, key, reason: 'locked' }); continue; }
    const where = storageOf(key);
    if (where.scope === 'org') { bad.push({ trackId: tid, key, reason: 'orgLevel' }); continue; }
    if (tid == null ? where.cohort == null : !where.track) { bad.push({ trackId: tid, key, reason: tid == null ? 'unknownKey' : 'noTrackLevel' }); continue; }
    if (value !== undefined && !isAllowed(key, value)) { bad.push({ trackId: tid, key, reason: 'badValue' }); continue; }
    // a value under the wrong map (a mode in windows, a number in automations)
    const inAutomations = tid == null && after?.settings?.automations && Object.hasOwn(after.settings.automations, key);
    if (value !== undefined && tid == null && where.cohort === 'settings.automations' && !inAutomations) { bad.push({ trackId: tid, key, reason: 'badValue' }); continue; }
    if (value !== undefined && tid == null && where.cohort === 'settings.windows' && inAutomations) { bad.push({ trackId: tid, key, reason: 'badValue' }); continue; }
    out.push({ trackId: tid, key, before: b.get(id), after: value, power: SPECS[key].allowed.kind === 'mode' ? 'automations' : 'settings' });
  }
  if (bad.length) throw fail('invalid-argument', bad[0].reason, { problems: bad });
  // the record's own fields and the tracks (all 'settings', LOGIC 4.1 "creating a track")
  for (const f of ['name', 'format']) if (!same(before?.[f], after?.[f])) out.push({ trackId: null, key: f, before: before?.[f], after: after?.[f], power: 'settings' });
  const tb = new Map((before?.tracks || []).map((t) => [t.id, t]));
  const ta = new Map((after?.tracks || []).map((t) => [t.id, t]));
  for (const [id, t] of ta) {
    const o = tb.get(id);
    if (!o) out.push({ trackId: id, key: 'track', before: null, after: t.name, power: 'settings' });
    else for (const f of ['name', 'description', 'active']) if (!same(o[f], t[f])) out.push({ trackId: id, key: `track.${f}`, before: o[f], after: t[f], power: 'settings' });
  }
  for (const [id, t] of tb) if (!ta.has(id)) out.push({ trackId: id, key: 'track', before: t.name, after: null, power: 'settings' });
  if (!same([...tb.keys()], [...ta.keys()]) && tb.size === ta.size && [...ta.keys()].every((id) => tb.has(id))) {
    out.push({ trackId: null, key: 'track.order', before: [...tb.keys()], after: [...ta.keys()], power: 'settings' });
  }
  return out;
}

// The checks of a whole record (the server half of T09 problems(): G-T1, G-T3, sizes, the reflection day)
export function recordProblems(c) {
  const out = [];
  const add = (trackId, key) => out.push({ trackId, key });
  if (!str(c?.name, 200)) add(null, 'name');
  if (c?.format !== undefined && !FORMATS.includes(c.format)) add(null, 'format');
  const parsed = cohortConfig.safeParse(c || {});
  if (!parsed.success) for (const i of parsed.error.issues) add(null, i.path.join('.') || 'record');
  const tracks = Array.isArray(c?.tracks) ? c.tracks : [];
  if (!tracks.length) add(null, 'tracks');
  else if (!tracks.some((t) => t?.active !== false)) add(null, 'tracks');
  if (out.length) return out; // the numbers below need a sound record
  const v = (tid, k) => getSetting(c, tid, k);
  for (const tid of [null, ...tracks.map((t) => t.id)]) {
    const L = v(tid, 'sessionLengthMin');
    const W = v(tid, 'feedback.windowHours');
    if (W * 60 < L + 60) add(tid, 'feedback.windowHours');
    const r = v(tid, 'feedback.reminderHours');
    if (r !== 'off' && L + r * 60 >= W * 60) add(tid, 'feedback.reminderHours');
    if (v(tid, 'maxMissed') >= v(tid, 'sessionCount')) add(tid, 'maxMissed');
    if (tid != null && !(v(tid, 'groupMin') <= v(tid, 'groupTarget') && v(tid, 'groupTarget') <= v(tid, 'groupMax'))) add(tid, 'groupTarget');
    if (v(tid, 'reflection.reopenDay') <= v(tid, 'reflection.openDays')) add(tid, 'reflection.reopenDay');
  }
  return out;
}

// G-R1 "who it affects": every running participant record placed by its final misses against maxMissed of its track
export const RUNNING_STATUSES = Object.freeze(['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending']);
export function affects(record, members, marksByUid) {
  const out = { onTrack: 0, atRisk: 0, outOfReach: 0, byTrack: {} };
  for (const m of members) {
    if (m.role !== 'participant' || !RUNNING_STATUSES.includes(m.status)) continue;
    const misses = finalMisses(marksByUid.get(m.uid) || []);
    const max = getSetting(record, m.trackId ?? null, 'maxMissed');
    const where = misses > max ? 'outOfReach' : misses === max && misses > 0 ? 'atRisk' : 'onTrack';
    out[where] += 1;
    const t = (out.byTrack[m.trackId || 'none'] ||= { onTrack: 0, atRisk: 0, outOfReach: 0 });
    t[where] += 1;
  }
  return out;
}

// The autopilot strip types (kept in step with src/astro/admin-v2/today.model.js AUTOPILOT, which the functions can
// not import): key -> event types
export const AUTOPILOT_TYPES = Object.freeze({
  emails: ['email', 'email.batch', 'email.send'],
  calendar: ['calendar.write', 'calendar.sync'],
  forms: ['answer.receive'],
  held: ['checkin.save', 'session.held'],
  moved: ['session.move'],
  passOn: ['offer.passOn'],
  digests: ['digest.send'],
});
export function autopilotCounts(events) {
  const out = Object.fromEntries(Object.keys(AUTOPILOT_TYPES).map((k) => [k, 0]));
  for (const e of events) {
    for (const [k, types] of Object.entries(AUTOPILOT_TYPES)) {
      if (!types.includes(e.type)) continue;
      if (k === 'held' && e.type === 'checkin.save' && !(e.after?.result === 'Held' || e.after?.status === 'Held')) continue;
      out[k] += e.type === 'email.batch' && Number.isInteger(e.after?.count) && e.after.count > 0 ? e.after.count : 1;
    }
  }
  return out;
}

// ---------- op 'applications': small pure helpers ----------

export const APP_ACTIONS = Object.freeze(['open', 'schedule', 'close', 'reopen', 'cancel']);
const APP_DATE = /^\d{4}-\d\d-\d\d$/;
// the lock every open, schedule, reopen, close and cancel reads and writes in its own transaction, so two presses on two
// cohorts at the same moment can not both open overlapping windows: { windows: { [cohortId]: { name, openAt, closeAt } } }
// (milliseconds, closeAt null when open ended). Only the server writes it (firestore.rules settings/{doc}).
export const APPLICATIONS_LOCK = 'settings/applications';
export const MAX_AHEAD_MS = 2 * 365 * DAY; // open and close at most 2 years after now
export const MAX_START_AFTER_CLOSE_MS = 365 * DAY; // the course starts at most 1 year after applications close
// a real calendar date: 2026-02-31 and month 13 are refused, never rolled over
export function realDate(s) {
  if (typeof s !== 'string' || !APP_DATE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
const isoOf = (ms) => (ms == null ? null : new Date(ms).toISOString());
const WEEKDAY_WORD = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const MONTH_WORD = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "Mon 7 Dec" in the home zone (no zone: the date in UTC)
export function dayWords(ms, zone) {
  const p = zonedParts(ms, zone && isZone(zone) ? zone : 'UTC');
  return `${WEEKDAY_WORD[p.weekday]} ${p.day} ${MONTH_WORD[p.month - 1]}`;
}
// "Cohort 2 is taking applications until Mon 7 Dec. Close it first." (plan section 4)
function otherOpen(o, os, zone) {
  const name = str(o.name, 200) || o.id;
  const until = os.closeAt != null ? ` until ${dayWords(os.closeAt, zone)}` : '';
  const text = os.state === 'scheduled'
    ? `${name} is scheduled to take applications${os.openAt != null ? ` from ${dayWords(os.openAt, zone)}` : ''}. Change its dates first.`
    : `${name} is taking applications${until}. Close it first.`;
  return new AdminApiError('failed-precondition', 'otherOpen', text, { cohortId: o.id, name, state: os.state, openAt: os.openAt, closeAt: os.closeAt });
}

// ---------- the module ----------

export function createAdminApi(deps) {
  const { db, writeEvent, isAdmin } = deps;
  if (!db || typeof writeEvent !== 'function' || typeof isAdmin !== 'function') throw new TypeError('createAdminApi: db, writeEvent and isAdmin are required');
  const now = deps.now || (() => Date.now());
  const twoStep = deps.twoStep || defaultTwoStep;
  const handlers = deps.handlers || {};
  const log = deps.logger || console;
  const stamp = deps.stamp || ((ms) => new Date(ms));
  const ev = (tx, input) => writeEvent(tx, input, { db });

  // ----- who is asking (LOGIC 4.2) -----
  async function actorOf(auth) {
    if (!auth?.uid) throw fail('unauthenticated', 'signIn');
    if (auth.token?.email_verified !== true) throw fail('permission-denied', 'unverified');
    const admin = (await isAdmin(auth)) === true;
    let staff = null;
    if (!admin) {
      const s = await db.doc(`staff/${auth.uid}`).get();
      staff = s.exists ? s.data() : null;
    }
    return { uid: auth.uid, admin, staff, operator: staff?.role === OPERATOR.role, twoStep: twoStep(auth) === true, role: admin ? 'admin' : 'operator' };
  }
  const needTeam = (a) => {
    if (a.admin) return;
    if (!a.operator) throw fail('permission-denied', 'notTeam');
    if (!a.twoStep) throw fail('permission-denied', 'twoStep');
  };
  // has(p, power, c): admin, or an operator holding it there (or in '*'), with 2-step, while the cohort is open
  const has = (a, power, cohortId, cohort) => a.admin || (a.operator && a.twoStep && cohortOpen(cohort, now()) && powersIn(a.staff, cohortId).includes(power));
  const hasAll = (a, power) => a.admin || (a.operator && a.twoStep && (a.staff?.powers?.[OPERATOR.allCohorts] || []).includes(power));
  const eventActor = (a, power) => ({ uid: a.uid, role: a.role, ...(a.admin || !power ? {} : { power }) });

  async function readCohort(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw fail('invalid-argument', 'badRequest');
    const s = await db.doc(`cohorts/${id}`).get();
    if (!s.exists) throw fail('not-found', 'noCohort');
    return s.data() || {};
  }

  async function readOrg() {
    const s = await db.doc(ORG_DOC).get();
    return s.exists ? s.data() || {} : {};
  }

  async function membersOf(cohortId) {
    const q = await db.collection('members').where('cohortId', '==', cohortId).get();
    return q.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  async function marksOf(cohortId) {
    const q = await db.collection('marks').where('cohortId', '==', cohortId).get();
    const by = new Map();
    for (const d of q.docs) {
      const m = d.data();
      if (!by.has(m.uid)) by.set(m.uid, []);
      by.get(m.uid).push(m);
    }
    return by;
  }

  // =============== cohortSetup (T09) ===============

  async function create(a, data) {
    const { id, record } = data;
    if (typeof id !== 'string' || !ID_RE.test(id) || !isPlain(record)) throw fail('invalid-argument', 'badRequest');
    // LOGIC 4.3: isAdmin(p, any) or has(p, settings, all). Creating needs the all-cohorts grant
    if (!hasAll(a, 'settings')) throw fail('permission-denied', a.admin || a.operator ? (a.twoStep ? 'noPower' : 'twoStep') : 'notTeam');
    const extra = Object.keys(record).filter((k) => !CREATE_FIELDS.has(k));
    if (extra.length) throw fail('invalid-argument', 'badRequest', { fields: extra });
    if (record.status !== undefined && record.status !== 'Planning') throw fail('invalid-argument', 'badRequest', { fields: ['status'] });
    if (record.system !== undefined && record.system !== 'v2') throw fail('invalid-argument', 'badRequest', { fields: ['system'] });
    const doc = { ...clone(record), status: 'Planning', system: 'v2', createdBy: a.uid };
    // throws on a Locked, unknown or bad value; RULES-ATTACK C4: every power the new settings name, for all cohorts
    const needed = [...new Set(settingChanges({}, doc).map((c) => c.power))];
    const lacking = needed.filter((p) => !hasAll(a, p));
    if (lacking.length) throw fail('permission-denied', 'noPower', { powers: lacking });
    const problems = recordProblems(doc);
    if (problems.length) throw fail('failed-precondition', 'problems', { problems });
    if (doc.duplicatedFrom !== undefined) {
      if (typeof doc.duplicatedFrom !== 'string' || !ID_RE.test(doc.duplicatedFrom)) throw fail('invalid-argument', 'badRequest', { fields: ['duplicatedFrom'] });
      const src = await db.doc(`cohorts/${doc.duplicatedFrom}`).get();
      if (!src.exists) throw fail('not-found', 'noCohort');
      if (!a.admin && !has(a, 'settings', doc.duplicatedFrom, src.data())) throw fail('permission-denied', 'noPower');
    }
    const t = now();
    const ref = db.doc(`cohorts/${id}`);
    await db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) throw fail('already-exists', 'exists');
      tx.set(ref, { ...doc, settingsVersion: 1, createdAt: stamp(t), updatedAt: stamp(t) });
      await ev(tx, {
        cohortId: id,
        type: 'cohort.create',
        actor: eventActor(a, 'settings'),
        object: `cohorts/${id}`,
        before: null,
        after: { name: doc.name, status: doc.status, system: doc.system, format: doc.format, tracks: (doc.tracks || []).map((x) => x.id), ...(doc.duplicatedFrom ? { duplicatedFrom: doc.duplicatedFrom } : {}) },
      });
    });
    return { ok: true, id };
  }

  async function save(a, data) {
    const { id, patch } = data;
    if (!isPlain(patch) || !Object.keys(patch).length) throw fail('invalid-argument', 'badRequest');
    const extra = Object.keys(patch).filter((k) => !CONFIG_FIELDS.includes(k));
    if (extra.length) throw fail('invalid-argument', 'badRequest', { fields: extra });
    const reason = str(data.reason, 1000);
    const ref = db.doc(`cohorts/${id}`);
    const out = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw fail('not-found', 'noCohort');
      const before = snap.data() || {};
      if (data.version != null && data.version !== (before.settingsVersion ?? 0)) throw fail('aborted', 'stale');
      if (CLOSED.has(before.status)) throw fail('failed-precondition', 'closed');
      const after = applyPatch(before, patch);
      const list = settingChanges(before, after);
      if (!list.length) return { ok: true, changes: [], version: before.settingsVersion ?? 0 };
      // powers: settings for non-mode keys, automations for mode keys, in this cohort
      const needed = [...new Set(list.map((c) => c.power))];
      const missing = needed.filter((p) => !has(a, p, id, before));
      if (missing.length) throw fail('permission-denied', a.operator && !a.twoStep ? 'twoStep' : 'noPower', { powers: missing });
      if (list.some((c) => c.key === 'track' && c.after == null) && before.status !== 'Planning' && before.status !== undefined) throw fail('failed-precondition', 'removeTrack');
      if (list.some((c) => c.key === 'format') && FORMAT_FIXED.has(before.status)) throw fail('failed-precondition', 'formatFixed');
      const problems = recordProblems(after);
      if (problems.length) throw fail('failed-precondition', 'problems', { problems });
      const version = (before.settingsVersion ?? 0) + 1;
      tx.set(ref, { ...after, settingsVersion: version, updatedAt: stamp(now()), updatedBy: a.uid });
      const b = {}, f = {};
      for (const k of Object.keys(patch)) {
        if (before[k] !== undefined) b[k] = before[k];
        if (after[k] !== undefined) f[k] = after[k];
      }
      await ev(tx, {
        cohortId: id,
        type: 'setting.change',
        actor: eventActor(a, needed.length === 1 ? needed[0] : 'settings'),
        object: `cohorts/${id}`,
        before: b,
        after: { ...f, settingsVersion: version },
        reason: reason || undefined,
      });
      return { ok: true, changes: list.map(({ trackId, key }) => ({ trackId, key })), version, guarded: RUNNING.has(before.status) && list.some((c) => GUARDED_KEYS.includes(c.key)), after };
    });
    // "Also recompute the sessions already held" (E78 then E54b): one job, keyed by the settings version
    if (out.guarded && data.recomputePast === true) {
      if (deps.runner?.schedule) {
        await deps.runner.schedule({ job: 'attendanceRecompute', objectRef: `cohorts/${id}`, version: out.version, cohortId: id, runAt: now(), data: { by: a.uid } });
        out.recompute = 'queued';
      } else out.recompute = 'notConnected';
    }
    let affected;
    if (out.guarded) affected = affects(out.after, await membersOf(id), await marksOf(id));
    delete out.after;
    return { ...out, ...(affected ? { affects: affected } : {}) };
  }

  async function preview(a, data) {
    const cohort = await readCohort(data.id);
    if (!has(a, 'settings', data.id, cohort) && !has(a, 'automations', data.id, cohort)) throw fail('permission-denied', a.operator && !a.twoStep ? 'twoStep' : 'noPower');
    const record = isPlain(data.record) ? { ...cohort, ...data.record } : cohort;
    return affects(record, await membersOf(data.id), await marksOf(data.id));
  }

  // The org's home zone (LOGIC 1.1 object 1; set in the setup assistant): admin only, org level
  async function homeZone(a, data) {
    if (!a.admin) throw fail('permission-denied', 'adminOnly');
    const zone = data.homeZone;
    if (typeof zone !== 'string' || !isZone(zone)) throw fail('invalid-argument', 'badZone');
    const ref = db.doc(ORG_DOC);
    return db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const before = s.exists ? s.data() || {} : {};
      if (before.homeZone === zone) return { ok: true, homeZone: zone, changed: false };
      tx.set(ref, { ...before, homeZone: zone, updatedAt: stamp(now()), updatedBy: a.uid });
      await ev(tx, { cohortId: ALL_COHORTS_EVENT, type: 'org.homeZone', actor: eventActor(a), object: ORG_DOC, before: { homeZone: before.homeZone ?? null }, after: { homeZone: zone }, reason: str(data.reason, 1000) || undefined });
      return { ok: true, homeZone: zone, changed: true };
    });
  }

  // The team addresses every cohort's test mail goes to (G18 4.1): admin only, org level (LOGIC 4.1)
  async function orgSettingsSave(a, data) {
    if (!a.admin) throw fail('permission-denied', 'adminOnly');
    const patch = isPlain(data.patch) ? data.patch : null;
    if (!patch || Object.keys(patch).some((k) => k !== 'testTeamEmails')) throw fail('invalid-argument', 'badRequest');
    const list = cleanEmails(patch.testTeamEmails);
    if (!list) throw fail('invalid-argument', 'badRequest', { field: 'testTeamEmails' });
    const ref = db.doc(ORG_DOC);
    return db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const before = s.exists ? s.data() || {} : {};
      const was = Array.isArray(before.settings?.testTeamEmails) ? before.settings.testTeamEmails : [];
      if (same(was, list)) return { ok: true, changed: false, settings: { ...(before.settings || {}), testTeamEmails: list } };
      const settings = { ...(isPlain(before.settings) ? before.settings : {}), testTeamEmails: list };
      tx.set(ref, { ...before, settings, updatedAt: stamp(now()), updatedBy: a.uid });
      await ev(tx, { cohortId: ALL_COHORTS_EVENT, type: 'org.settings', actor: eventActor(a), object: ORG_DOC, before: { testTeamEmails: was }, after: { testTeamEmails: list }, reason: str(data.reason, 1000) || undefined });
      return { ok: true, changed: true, settings };
    });
  }

  // Test mode, its team addresses and dry runs of one cohort (G18 4.2). automations (or admin) to change them; turning
  // any part of test mode off (Go live, the same goesLive as cohort-setup.testmode.js) is admin only, never grantable.
  async function testModeSave(a, data) {
    const id = data.id;
    const patch = isPlain(data.patch) ? data.patch : null;
    if (!patch || !Object.keys(patch).length || Object.keys(patch).some((k) => !TEST_FIELDS.includes(k))) throw fail('invalid-argument', 'badRequest');
    const ref = db.doc(`cohorts/${id}`);
    const pref = db.doc(`cohortPrivate/${id}`); // the team's test addresses: server only (rules), never on the cohort record
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const psnap = await tx.get(pref);
      if (!snap.exists) throw fail('not-found', 'noCohort');
      const { testRecipients: stray, ...record } = snap.data() || {};
      const priv = psnap.exists ? psnap.data() || {} : {};
      const have = Array.isArray(priv.testRecipients) ? priv.testRecipients : stray; // an older record may still hold them
      const before = { ...record, ...(have !== undefined ? { testRecipients: have } : {}) };
      if (CLOSED.has(before.status)) throw fail('failed-precondition', 'closed');
      if (!a.admin && !has(a, 'automations', id, before)) throw fail('permission-denied', a.operator && !a.twoStep ? 'twoStep' : 'noPower');
      const after = { ...before };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete after[k];
        else after[k] = clone(v);
      }
      const bad = testFieldProblems(after);
      if (bad.length) throw fail('invalid-argument', 'badRequest', { fields: bad });
      if (goesLive(before, after) && !a.admin) throw fail('permission-denied', 'adminOnly', { goLive: true });
      const changed = TEST_FIELDS.filter((k) => !same(before[k], after[k]));
      if (!changed.length) return { ok: true, changed: [] };
      const { testRecipients: recipients, ...publicAfter } = after;
      tx.set(ref, { ...publicAfter, updatedAt: stamp(now()), updatedBy: a.uid });
      if (changed.includes('testRecipients') || stray !== undefined) {
        const next = { ...priv };
        if (recipients === undefined) delete next.testRecipients;
        else next.testRecipients = recipients;
        tx.set(pref, next);
      }
      // the event log holds how many addresses, never the addresses themselves
      const pick = (o) => Object.fromEntries(changed.map((k) => [k, k === 'testRecipients' ? (Array.isArray(o[k]) ? { count: o[k].length } : null) : o[k] === undefined ? null : clone(o[k])]));
      await ev(tx, { cohortId: id, type: 'testMode.change', actor: eventActor(a, a.admin ? undefined : 'automations'), object: `cohorts/${id}`, before: pick(before), after: { ...pick(after), goLive: goesLive(before, after) }, reason: str(data.reason, 1000) || undefined });
      return { ok: true, changed, goLive: goesLive(before, after) };
    });
  }

  // The connector status the Settings screen reads (settings/org.connectors, G18 4.3). A check job (T04 cron) calls
  // this with what it found; a failed one opens an admin only connectorProblem item. Merge: nothing else is touched.
  async function recordConnectors(results, { cohortId = null } = {}) {
    const clean = {};
    for (const [name, r] of Object.entries(isPlain(results) ? results : {})) {
      if (!CONNECTORS.includes(name)) continue;
      const status = typeof r === 'string' ? r : r?.status;
      if (!CONNECTOR_STATES.includes(status)) continue;
      clean[name] = { status, checkedAt: stamp(now()), ...(typeof r?.account === 'string' ? { account: str(r.account, 120) } : {}), ...(typeof r?.note === 'string' ? { note: str(r.note, 300) } : {}) };
    }
    if (!Object.keys(clean).length) return { written: [] };
    await db.doc(ORG_DOC).set({ connectors: clean }, { merge: true });
    const problems = Object.keys(clean).filter((n) => clean[n].status === 'problem');
    if (problems.length && typeof cohortId === 'string' && ID_RE.test(cohortId)) {
      await db.runTransaction(async (tx) => {
        for (const n of problems) await approvals.add(tx, { kind: 'connectorProblem', cohortId, subject: `connectors/${n}`, payload: { connector: n, note: clean[n].note ?? null } });
      });
    }
    return { written: Object.keys(clean), problems };
  }

  // The team's test addresses of one cohort, read from the server only cohortPrivate/{id} (the screen cannot read it).
  // Admin, or an operator with automations in that cohort (the power that may change them).
  async function testRead(a, data) {
    const cohort = await readCohort(data.id);
    if (!a.admin && !has(a, 'automations', data.id, cohort)) throw fail('permission-denied', a.operator && !a.twoStep ? 'twoStep' : 'noPower');
    const p = (await db.doc(`cohortPrivate/${data.id}`).get()).data() || {};
    return { testRecipients: Array.isArray(p.testRecipients) ? p.testRecipients : [] };
  }

  // =============== op 'applications' (the applications switch plan, sections 4 to 6) ===============
  // { id, action: 'open' | 'schedule' | 'close' | 'reopen' | 'cancel', openDate?, closeDate?, startDate?, version }
  // Dates are YYYY-MM-DD in the home zone: an open date means 9:00 am, a close date 11:59 pm, a start date 0:00 (the
  // cohort.firstWeekStart anchor's time). "Now" is this server's clock, never the browser's. Owner or admin only:
  // an operator is refused even with the settings power. One transaction per press, with one cohort.applications event.
  // Writes only the new names (status 'Applications open', openAt, closeAt, firstWeekStart) and applicationsUndo, what
  // cancel puts back (the status and dates from before the first Open or Schedule). settingsVersion goes up by one.
  async function applications(a, d) {
    if (!a.admin) throw fail('permission-denied', 'notAdmin');
    const action = d.action;
    if (!APP_ACTIONS.includes(action)) throw fail('invalid-argument', 'badRequest', { field: 'action' });
    if (!Number.isInteger(d.version)) throw fail('invalid-argument', 'badRequest', { field: 'version' });
    for (const k of ['openDate', 'closeDate', 'startDate']) {
      if (d[k] != null && d[k] !== '' && !(typeof d[k] === 'string' && APP_DATE.test(d[k]))) throw fail('invalid-argument', 'badRequest', { field: k });
      if (d[k] && !realDate(d[k])) throw fail('invalid-argument', 'badDate', { field: k });
    }
    const id = d.id;
    await readCohort(id);
    const t = now();
    const dated = action !== 'close' && action !== 'cancel';
    const org = dated ? await readOrg() : {};
    // the other cohorts that take applications, read before the transaction: they catch a cohort the lock does not name
    // (Cohort 2 on v1, a cohort opened by the seed script). The lock below, read and written inside the transaction,
    // is what stops two presses at the same moment.
    const others = dated
      ? (await db.collection('cohorts').where('status', 'in', [...TAKING]).get()).docs.filter((s) => s.id !== id).map((s) => ({ id: s.id, ...(s.data() || {}) }))
      : [];
    const ref = db.doc(`cohorts/${id}`);
    const lockRef = db.doc(APPLICATIONS_LOCK);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const lockSnap = await tx.get(lockRef);
      if (!snap.exists) throw fail('not-found', 'noCohort');
      const before = snap.data() || {};
      const lock = lockSnap.exists && isPlain(lockSnap.data()?.windows) ? lockSnap.data().windows : {};
      // the real cohort of every other lock entry, read in this transaction: an entry blocks only while its cohort
      // exists, still takes applications and its window has not ended. Anything else is stale (a cohort deleted, or its
      // status changed outside this action) and is dropped from the lock below.
      const named = {};
      for (const oid of Object.keys(lock)) {
        if (oid === id || !ID_RE.test(oid)) continue;
        const os = await tx.get(db.doc(`cohorts/${oid}`));
        named[oid] = os.exists ? os.data() || {} : null;
      }
      const LIVE = ['scheduled', 'open', 'closing'];
      const liveEntry = (oid) => {
        const c = named[oid];
        return Boolean(c) && TAKING.includes(c.status) && LIVE.includes(applicationsState(c, t).state);
      };
      if (d.version !== (before.settingsVersion ?? 0)) throw fail('aborted', 'stale', { version: before.settingsVersion ?? 0 });
      const st = applicationsState(before, t);
      const win = windowOf(before);
      const zone = [before.homeZone, org.homeZone].find(isZone) || null;
      const at = (date, hhmm) => (date ? atLocalTime(date, hhmm, zone) : null);
      const after = { ...before };
      const set = (k, ms) => { if (ms == null) delete after[k]; else after[k] = stamp(ms); };

      const needZone = () => { if (!zone) throw fail('failed-precondition', 'noHomeZone'); };
      const needNameTrack = () => {
        const tracks = Array.isArray(before.tracks) ? before.tracks : [];
        const on = tracks.some((x) => (typeof x === 'string' ? x.trim() !== '' : isPlain(x) && x.active !== false));
        if (!str(before.name, 200) || !on) throw fail('failed-precondition', 'needNameTrack');
      };
      // the checks of section 4 on a window (ms), then no other cohort taking applications in it
      const checkWindow = (openAt, closeAt, startAt) => {
        if (closeAt <= t) throw fail('failed-precondition', 'closePast');
        if (openAt != null && closeAt <= openAt) throw fail('failed-precondition', 'closeBeforeOpen');
        if (startAt != null && startAt <= closeAt) throw fail('failed-precondition', 'startBeforeClose');
        if ((openAt != null && openAt > t + MAX_AHEAD_MS) || closeAt > t + MAX_AHEAD_MS) throw fail('failed-precondition', 'dateTooFar');
        if (startAt != null && startAt > closeAt + MAX_START_AFTER_CLOSE_MS) throw fail('failed-precondition', 'startTooFar');
        // the lock first (it is in this transaction), then the cohorts read before it
        for (const [oid, w] of Object.entries(lock)) {
          if (oid === id || !liveEntry(oid)) continue;
          const os = applicationsState(named[oid], t); // the cohort's own window, never only the lock's copy
          if ((os.openAt ?? -Infinity) < closeAt && (os.closeAt ?? Infinity) > (openAt ?? t)) throw otherOpen({ id: oid, name: named[oid].name ?? w?.name }, os, zone);
        }
        for (const o of others) {
          const os = applicationsState(o, t);
          if (!['scheduled', 'open', 'closing'].includes(os.state)) continue;
          const oOpen = os.openAt ?? -Infinity;
          const oClose = os.closeAt ?? Infinity;
          if (oOpen < closeAt && oClose > (openAt ?? t)) throw otherOpen(o, os, zone);
        }
      };
      const keepUndo = () => {
        // the first Open or Schedule keeps what was there; a later one (Open now instead, new dates) keeps that
        if (st.state === 'notset' && !isPlain(before.applicationsUndo)) {
          after.applicationsUndo = { status: before.status ?? null, openAt: before.openAt ?? null, closeAt: before.closeAt ?? null };
        }
      };

      // close or cancel on a cohort that no longer takes applications (its status changed outside this action) while the
      // lock still names it: clear its entry only, so an admin can always recover from the Admin screen
      const taking = TAKING.includes(before.status) && LIVE.includes(st.state);
      if ((action === 'close' || action === 'cancel') && !taking && Object.hasOwn(lock, id)) {
        const cleared = Object.fromEntries(Object.entries(lock).filter(([oid, w]) => oid !== id && isPlain(w) && liveEntry(oid)));
        tx.set(lockRef, { windows: cleared, updatedAt: stamp(t), updatedBy: a.uid });
        await ev(tx, {
          cohortId: id,
          type: 'cohort.applications',
          actor: eventActor(a),
          object: `cohorts/${id}`,
          before: { lock: true, status: before.status ?? null },
          after: { lock: false, action, lockCleared: true },
          reason: str(d.reason, 1000) || undefined,
        });
        return { ok: true, action, version: before.settingsVersion ?? 0, lockCleared: true, state: st.state, openAt: st.openAt, closeAt: st.closeAt, startAt: st.startAt, msLeft: st.msLeft, at: t };
      }

      if (action === 'open' || action === 'schedule') {
        if (st.state !== 'notset' && st.state !== 'scheduled') throw fail('failed-precondition', 'wrongState', { state: st.state });
        if (MOVED_ON.includes(before.status)) throw fail('failed-precondition', 'wrongState', { state: st.state });
        needNameTrack();
        needZone();
        if (!d.closeDate || (action === 'schedule' && !d.openDate)) throw fail('invalid-argument', 'needDate');
        const openAt = action === 'open' ? t : at(d.openDate, '09:00');
        if (action === 'schedule' && openAt <= t) throw fail('failed-precondition', 'openPast');
        const closeAt = at(d.closeDate, '23:59');
        const startAt = d.startDate ? at(d.startDate, '00:00') : win.startAt;
        checkWindow(openAt, closeAt, startAt);
        keepUndo();
        after.status = 'Applications open';
        set('openAt', openAt);
        set('closeAt', closeAt);
        if (d.startDate) set('firstWeekStart', startAt);
      } else if (action === 'close') {
        if (st.state !== 'open' && st.state !== 'closing') throw fail('failed-precondition', 'wrongState', { state: st.state });
        set('closeAt', t);
      } else if (action === 'reopen') {
        if (MOVED_ON.includes(before.status)) throw fail('failed-precondition', 'movedOn');
        if (!['open', 'closing', 'closed'].includes(st.state)) throw fail('failed-precondition', 'wrongState', { state: st.state });
        needZone();
        if (!d.closeDate) throw fail('invalid-argument', 'needDate');
        const closeAt = at(d.closeDate, '23:59');
        const startAt = d.startDate ? at(d.startDate, '00:00') : win.startAt;
        checkWindow(win.openAt, closeAt, startAt);
        set('closeAt', closeAt);
        if (d.startDate) set('firstWeekStart', startAt);
      } else {
        // cancel: the undo of Open or Schedule. Never on an old 'open' cohort (it has no Planning to go back to).
        if (before.status !== 'Applications open' || !['scheduled', 'open', 'closing'].includes(st.state)) throw fail('failed-precondition', 'wrongState', { state: st.state });
        const undo = isPlain(before.applicationsUndo) ? before.applicationsUndo : null;
        after.status = 'Planning';
        if (undo) {
          for (const k of ['openAt', 'closeAt']) {
            if (undo[k] == null) delete after[k];
            else after[k] = undo[k];
          }
        }
        delete after.applicationsUndo;
      }

      const version = (before.settingsVersion ?? 0) + 1;
      tx.set(ref, { ...after, settingsVersion: version, updatedAt: stamp(t), updatedBy: a.uid });
      // the lock: this cohort's window while it takes or will take applications; past windows are dropped
      const nextLock = {};
      for (const [oid, w] of Object.entries(lock)) {
        if (oid === id || !isPlain(w) || !liveEntry(oid)) continue; // stale entries go
        nextLock[oid] = w;
      }
      const mine = applicationsState(after, t);
      if (['scheduled', 'open', 'closing'].includes(mine.state)) nextLock[id] = { name: str(after.name, 200) || id, openAt: mine.openAt, closeAt: mine.closeAt };
      tx.set(lockRef, { windows: nextLock, updatedAt: stamp(t), updatedBy: a.uid });
      const view = (c) => {
        const w = windowOf(c);
        return { status: c.status ?? null, openAt: isoOf(w.openAt), closeAt: isoOf(w.closeAt), firstWeekStart: isoOf(msOfField(c.firstWeekStart)) };
      };
      await ev(tx, {
        cohortId: id,
        type: 'cohort.applications',
        actor: eventActor(a),
        object: `cohorts/${id}`,
        before: view(before),
        after: { ...view(after), action, settingsVersion: version },
        reason: str(d.reason, 1000) || undefined,
      });
      const s = applicationsState(after, t);
      return { ok: true, action, version, state: s.state, openAt: s.openAt, closeAt: s.closeAt, startAt: s.startAt, msLeft: s.msLeft, at: t };
    });
  }

  async function cohortSetup(auth, data) {
    const d = isPlain(data) ? data : {};
    const a = await actorOf(auth);
    if (d.op === 'applications') return applications(a, d); // owner or admin only, checked there (no operator path)
    needTeam(a);
    switch (d.op) {
      case 'create': return create(a, d);
      case 'save': await readCohort(d.id); return save(a, d);
      case 'preview': return preview(a, d);
      case 'homeZone': return homeZone(a, d);
      case 'orgSettings': return orgSettingsSave(a, d);
      case 'testMode': await readCohort(d.id); return testModeSave(a, d);
      case 'testRead': return testRead(a, d);
      default: throw fail('invalid-argument', 'badRequest');
    }
  }

  // =============== approvals (LOGIC 1.1 object 30) ===============

  function checkAdd(input) {
    const { kind, cohortId, subject } = input || {};
    const ref = subjectRefOf(subject);
    if (typeof kind !== 'string' || !KIND_RE.test(kind)) throw fail('invalid-argument', 'badRequest', { field: 'kind' });
    if (typeof cohortId !== 'string' || !ID_RE.test(cohortId)) throw fail('invalid-argument', 'badRequest', { field: 'cohortId' });
    if (!ref || ref.length > 220) throw fail('invalid-argument', 'badRequest', { field: 'subject' });
    // RULES-ATTACK R2: an admin only kind is stored with no powerNeeded, so the rules' list never shows it to an operator
    const adminOnly = KINDS[kind]?.adminOnly === true || input.adminOnly === true;
    const power = adminOnly ? null : input.powerNeeded ?? KINDS[kind]?.power ?? null;
    if (power !== null && !POWERS.has(power)) throw fail('invalid-argument', 'badRequest', { field: 'powerNeeded' });
    if (!KINDS[kind] && input.powerNeeded == null) throw fail('invalid-argument', 'badRequest', { field: 'kind' }); // a new kind names its power
    for (const k of ['payload', 'preview']) {
      if (input[k] !== undefined && !isPlain(input[k])) throw fail('invalid-argument', 'badRequest', { field: k });
      if (input[k] !== undefined && JSON.stringify(input[k]).length > PAYLOAD_MAX) throw fail('invalid-argument', 'badRequest', { field: k });
    }
    if (input.contactUid != null && !(typeof input.contactUid === 'string' && UID_RE.test(input.contactUid))) throw fail('invalid-argument', 'badRequest', { field: 'contactUid' });
    return { ref, power, adminOnly };
  }

  const approvals = {
    idFor: approvalIdFor,

    // Read an item inside a transaction, before any write (Firestore reads come first). Pass the result to add or
    // resolve as opts.existing so they keep a snoozed item snoozed and never log a change that did not happen.
    async peek(tx, kind, subject) {
      const s = await tx.get(db.doc(`${APPROVALS}/${approvalIdFor(kind, subject)}`));
      return s.exists ? s.data() : null;
    },

    // add(tx, { kind, cohortId, subject, payload?, preview? {title, text, action?}, powerNeeded?, contactUid?, href?,
    //   trackId?, actor? }, { existing? }) -> { id, created }
    // I30: one item per subject and kind (the id). An open item gets the new payload (version + 1, state, Not now and
    // age kept); a closed or missing one starts again as Waiting. Without opts.existing (callers that wrote before
    // they could read) it writes the whole item as Waiting.
    async add(tx, input, opts = {}) {
      const { ref, power, adminOnly } = checkAdd(input);
      const id = approvalIdFor(input.kind, ref);
      const t = now();
      const known = Object.hasOwn(opts, 'existing');
      const was = known ? opts.existing : undefined;
      const body = {
        cohortId: input.cohortId,
        kind: input.kind,
        subject: isPlain(input.subject) ? clone(input.subject) : ref,
        subjectRef: ref,
        powerNeeded: power,
        ...(adminOnly ? { adminOnly: true } : {}), // marked: no powerNeeded, so no operator ever lists it (RULES-ATTACK R2)
        payload: clone(input.payload) ?? {},
        ...(input.preview ? { preview: clone(input.preview) } : {}),
        ...(input.contactUid ? { contactUid: input.contactUid } : {}),
        ...(typeof input.href === 'string' ? { href: input.href.slice(0, 500) } : {}),
        ...(typeof input.trackId === 'string' && TRACK_RE.test(input.trackId) ? { trackId: input.trackId } : {}),
        updatedAt: stamp(t),
      };
      const aref = db.doc(`${APPROVALS}/${id}`);
      const actor = input.actor || 'system';
      if (was && OPEN_STATES.has(was.state)) {
        const version = (was.version ?? 0) + 1;
        tx.set(aref, { ...body, version }, { merge: true });
        await ev(tx, { cohortId: input.cohortId, type: 'approval.update', actor, object: `${APPROVALS}/${id}`, before: { state: was.state, version: was.version ?? 0 }, after: { state: was.state, version } });
        return { id, created: false };
      }
      tx.set(aref, { ...body, state: 'Waiting', askAgainAt: null, version: (was?.version ?? 0) + 1, lockedBy: null, lockedAt: null, createdAt: stamp(t) });
      await ev(tx, { cohortId: input.cohortId, type: 'approval.create', actor, object: `${APPROVALS}/${id}`, before: was ? { state: was.state } : known ? null : undefined, after: { state: 'Waiting', kind: input.kind } });
      return { id, created: true };
    },

    // resolve(tx, { kind, subject, by?, reason?, state? 'Done' | 'Expired', cohortId? }, { existing? })
    // The module that owns the subject closes its item (a check-in came, the misses are back within the rule).
    async resolve(tx, input, opts = {}) {
      const ref = subjectRefOf(input?.subject);
      if (!ref || typeof input.kind !== 'string' || !KIND_RE.test(input.kind)) throw fail('invalid-argument', 'badRequest');
      const state = input.state === 'Expired' ? 'Expired' : 'Done';
      const known = Object.hasOwn(opts, 'existing');
      const was = opts.existing;
      if (known && !(was && OPEN_STATES.has(was.state))) return { id: approvalIdFor(input.kind, ref), changed: false };
      const id = approvalIdFor(input.kind, ref);
      const t = now();
      const by = typeof input.by === 'string' ? input.by : input.by?.uid;
      tx.set(db.doc(`${APPROVALS}/${id}`), { kind: input.kind, subjectRef: ref, state, outcome: str(input.reason, 200) || null, decidedBy: by || 'system', decidedAt: stamp(t), lockedBy: null, lockedAt: null, updatedAt: stamp(t) }, { merge: true });
      const cohortId = was?.cohortId ?? input.cohortId;
      if (typeof cohortId === 'string' && ID_RE.test(cohortId)) {
        await ev(tx, { cohortId, type: 'approval.resolve', actor: by && UID_RE.test(by) && by !== 'system' ? { uid: by } : 'system', object: `${APPROVALS}/${id}`, before: was ? { state: was.state } : undefined, after: { state }, reason: str(input.reason, 1000) || undefined });
      } else log.warn?.('approval resolved without a cohortId: no event', id);
      return { id, changed: true };
    },
  };

  // may this person decide this item (LOGIC 4.1 approve plus the item's power; 3.2 admin only kinds)
  function canDecide(a, item, cohort) {
    if (KINDS[item.kind]?.adminOnly) return a.admin;
    const power = powerOf(item);
    if (a.admin) return true;
    return has(a, 'approve', item.cohortId, cohort) && (!power || has(a, power, item.cohortId, cohort));
  }

  // Load an item and check the decision may be made by this person now
  async function decidable(a, data, { needReason = false } = {}) {
    const d = isPlain(data) ? data : {};
    if (typeof d.approvalId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(d.approvalId)) throw fail('invalid-argument', 'badRequest');
    const ref = db.doc(`${APPROVALS}/${d.approvalId}`);
    const snap = await ref.get();
    if (!snap.exists) throw fail('not-found', 'noApproval');
    const item = snap.data();
    const cohort = await readCohort(item.cohortId).catch(() => null);
    if (!cohort) throw fail('not-found', 'noCohort');
    if (!canDecide(a, item, cohort)) throw fail('permission-denied', a.operator && !a.twoStep ? 'twoStep' : KINDS[item.kind]?.adminOnly ? 'adminOnly' : 'noPower');
    const reason = str(d.reason, 1000);
    // LOGIC 4.2 conflict(p, x): the item is about them, or about a member of a group they lead (REVIEW-CODE-3 L4)
    const who = subjectUid(item);
    let me = who === a.uid;
    if (!me && who && typeof item.cohortId === 'string') {
      const m = await db.doc(`members/${item.cohortId}_${who}`).get();
      const gid = m.exists ? m.data()?.groupId : null;
      if (gid) {
        const g = await db.doc(`groups/${gid}`).get();
        me = g.exists && (g.data()?.facilitatorUids || []).includes(a.uid);
      }
    }
    if (me && !(a.admin && reason)) throw fail('permission-denied', 'conflict');
    if (needReason && !reason) throw fail('invalid-argument', 'badRequest', { field: 'reason' });
    return { ref, id: d.approvalId, item, cohort, reason, version: d.version ?? null, override: me };
  }

  // the checks every decision repeats inside its transaction (the item may have moved since the read)
  function stillOpen(item, a, version, t) {
    if (!item) throw fail('not-found', 'noApproval');
    if (!OPEN_STATES.has(item.state)) throw fail('failed-precondition', 'notOpen', { state: item.state });
    if (!fresh(item, version)) throw fail('aborted', 'stale', { version: tokenOf(item) });
    const lockedAt = millis(item.lockedAt);
    if (item.lockedBy && item.lockedBy !== a.uid && lockedAt != null && t - lockedAt < LOCK_MS) throw fail('aborted', 'handling', { by: item.lockedBy });
  }

  async function listApprovals(auth, data) {
    const a = await actorOf(auth);
    needTeam(a);
    const d = isPlain(data) ? data : {};
    const cohort = await readCohort(d.cohortId);
    const states = Array.isArray(d.states) && d.states.length && d.states.every((s) => ['Waiting', 'NotNow', 'Done', 'Declined', 'Expired'].includes(s)) ? d.states.slice(0, 5) : ['Waiting', 'NotNow'];
    const q = await db.collection(APPROVALS).where('cohortId', '==', d.cohortId).where('state', 'in', states).get();
    const t = now();
    const items = q.docs
      .map((s) => ({ id: s.id, ...s.data() }))
      .filter((x) => canDecide(a, x, cohort))
      .map((x) => ({
        id: x.id,
        kind: x.kind,
        state: x.state,
        subjectRef: x.subjectRef ?? subjectRefOf(x.subject),
        powerNeeded: powerOf(x),
        version: tokenOf(x),
        askAgainAt: millis(x.askAgainAt),
        due: x.state === 'Waiting' || (x.state === 'NotNow' && (millis(x.askAgainAt) ?? 0) <= t),
        createdAt: millis(x.createdAt),
        preview: x.preview ?? (x.prepared?.preview ? { text: String(x.prepared.preview) } : null),
        payload: x.payload ?? x.data ?? null,
        contactUid: x.contactUid ?? null,
        href: x.href ?? null,
        act: x.job ? 'job' : KINDS[x.kind]?.act ?? 'screen',
        handling: x.lockedBy && x.lockedBy !== a.uid && t - (millis(x.lockedAt) ?? 0) < LOCK_MS ? x.lockedBy : null,
      }))
      .sort((x, y) => (x.createdAt ?? 0) - (y.createdAt ?? 0) || (x.id < y.id ? -1 : 1));
    return { items, at: t };
  }

  async function approveApproval(auth, data) {
    const a = await actorOf(auth);
    needTeam(a);
    const c = await decidable(a, data);
    const first = c.item;
    const act = first.job && deps.runner?.approve ? 'job' : handlers[first.kind]?.approve ? 'handler' : first.job ? 'screen' : KINDS[first.kind]?.act ?? 'screen';
    if (act === 'screen') throw fail('failed-precondition', 'ownScreen', { href: first.href ?? null, kind: first.kind });
    const actor = eventActor(a, 'approve');
    const t = now();

    if (act === 'ack') {
      return db.runTransaction(async (tx) => {
        const item = (await tx.get(c.ref)).data();
        stillOpen(item, a, c.version, t);
        const field = tokenField(item);
        const next = tokenOf(item) + 1;
        tx.update(c.ref, { state: 'Done', outcome: 'approved', decidedBy: a.uid, decidedAt: stamp(t), lockedBy: null, lockedAt: null, [field]: next, updatedAt: stamp(t) });
        await ev(tx, { cohortId: item.cohortId, type: 'approval.done', actor, object: `${APPROVALS}/${c.id}`, before: { state: item.state }, after: { state: 'Done' }, reason: c.reason || (c.override ? 'admin override' : undefined) });
        return { ok: true, state: 'Done', version: next };
      });
    }

    // job or handler: claim the item (lock + token), act, then finish
    const claimed = await db.runTransaction(async (tx) => {
      const item = (await tx.get(c.ref)).data();
      stillOpen(item, a, c.version, t);
      const field = tokenField(item);
      const next = tokenOf(item) + 1;
      // a job held item goes back to Waiting (T04 runs only a Waiting item), even from Not now
      tx.update(c.ref, { ...(act === 'job' ? { state: 'Waiting' } : {}), lockedBy: a.uid, lockedAt: stamp(t), approvedBy: a.uid, approvedAt: stamp(t), [field]: next, updatedAt: stamp(t) });
      await ev(tx, { cohortId: item.cohortId, type: 'approval.approve', actor, object: `${APPROVALS}/${c.id}`, before: { state: item.state }, after: { state: item.state, approvedBy: a.uid }, reason: c.reason || (c.override ? 'admin override' : undefined) });
      return { item, next };
    });

    if (act === 'job') {
      // T04 runs the held job as this person; the runner marks the item Done (approval.done) when it finishes
      const result = await deps.runner.approve(c.id, { uid: a.uid, role: a.role, ...(a.admin ? {} : { power: 'approve' }) });
      return { ok: true, state: 'Approved', ran: result?.status ?? null, version: claimed.next };
    }

    let result;
    try {
      result = await handlers[claimed.item.kind].approve({ approval: { id: c.id, ...claimed.item }, actor, reason: c.reason, cohort: c.cohort, db, now: t });
    } catch (e) {
      // put the item back as it was for the next person (the lock goes, the token stays moved)
      await db.runTransaction(async (tx) => {
        tx.update(c.ref, { lockedBy: null, lockedAt: null, updatedAt: stamp(now()) });
      });
      throw e;
    }
    return db.runTransaction(async (tx) => {
      const item = (await tx.get(c.ref)).data();
      const next = tokenOf(item) + 1;
      tx.update(c.ref, { state: 'Done', outcome: 'approved', decidedBy: a.uid, decidedAt: stamp(now()), lockedBy: null, lockedAt: null, [tokenField(item)]: next, updatedAt: stamp(now()) });
      await ev(tx, { cohortId: item.cohortId, type: 'approval.done', actor, object: `${APPROVALS}/${c.id}`, before: { state: item.state }, after: { state: 'Done' } });
      return { ok: true, state: 'Done', version: next, result: result ?? null };
    });
  }

  async function declineApproval(auth, data) {
    const a = await actorOf(auth);
    needTeam(a);
    const c = await decidable(a, data);
    const t = now();
    const actor = eventActor(a, 'approve');
    const out = await db.runTransaction(async (tx) => {
      const item = (await tx.get(c.ref)).data();
      stillOpen(item, a, c.version, t);
      const next = tokenOf(item) + 1;
      tx.update(c.ref, { state: 'Declined', outcome: 'declined', decidedBy: a.uid, decidedAt: stamp(t), reason: c.reason || null, lockedBy: null, lockedAt: null, [tokenField(item)]: next, updatedAt: stamp(t) });
      await ev(tx, { cohortId: item.cohortId, type: 'approval.decline', actor, object: `${APPROVALS}/${c.id}`, before: { state: item.state }, after: { state: 'Declined' }, reason: c.reason || undefined });
      return { item, next };
    });
    let result = null;
    const h = handlers[out.item.kind]?.decline;
    if (h) {
      try {
        result = await h({ approval: { id: c.id, ...out.item }, actor, reason: c.reason, cohort: c.cohort, db, now: t });
      } catch (e) {
        log.error?.('approval decline handler failed', c.id, e?.message);
        result = { error: 'handlerFailed' };
      }
    }
    return { ok: true, state: 'Declined', version: out.next, ...(result ? { result } : {}) };
  }

  // "Not now" (T08): { approvalId, version } -> { ok } | { stale: true }. removal 7 days (R7), else needsYou.snoozeDays
  async function snoozeApproval(auth, data) {
    const a = await actorOf(auth);
    needTeam(a);
    const c = await decidable(a, data);
    const t = now();
    const org = await readOrg();
    try {
      return await db.runTransaction(async (tx) => {
        const item = (await tx.get(c.ref)).data();
        stillOpen(item, a, c.version, t);
        const days = snoozeDaysFor(item, c.cohort, org);
        const askAgainAt = t + days * DAY;
        const next = tokenOf(item) + 1;
        tx.update(c.ref, { state: 'NotNow', askAgainAt: stamp(askAgainAt), snoozedBy: a.uid, snoozedAt: stamp(t), lockedBy: null, lockedAt: null, [tokenField(item)]: next, updatedAt: stamp(t) });
        await ev(tx, { cohortId: item.cohortId, type: 'approval.snooze', actor: eventActor(a, 'approve'), object: `${APPROVALS}/${c.id}`, before: { state: item.state, askAgainAt: millis(item.askAgainAt) }, after: { state: 'NotNow', askAgainAt, days } });
        return { ok: true, askAgainAt, days, version: next };
      });
    } catch (e) {
      if (e instanceof AdminApiError && (e.reason === 'stale' || e.reason === 'notOpen' || e.reason === 'handling')) return { stale: true, reason: e.reason };
      throw e;
    }
  }

  // =============== cohortNames, serverTime, orgSettings (T08) ===============

  // The cohorts an operator covers with any power (null = every cohort: a '*' grant)
  function coveredCohorts(a, cohorts) {
    if (a.admin) return null;
    const p = a.staff?.powers || {};
    // RULES-ATTACK C5: a '*' grant covers the open cohorts only
    if ((p[OPERATOR.allCohorts] || []).length) return new Set([...cohorts.keys()].filter((id) => cohortOpen(cohorts.get(id), now())));
    return new Set(Object.keys(p).filter((id) => (p[id] || []).length && cohorts.has(id) && cohortOpen(cohorts.get(id), now())));
  }

  async function cohortNames(auth, data) {
    const a = await actorOf(auth);
    needTeam(a);
    const uids = Array.isArray(data?.uids) ? [...new Set(data.uids)] : null;
    if (!uids || uids.some((u) => typeof u !== 'string' || !UID_RE.test(u))) throw fail('invalid-argument', 'badRequest');
    if (uids.length > MAX_UIDS) throw fail('invalid-argument', 'tooMany');
    if (!uids.length) return { people: {} };
    const cohorts = new Map((await db.collection('cohorts').get()).docs.map((d) => [d.id, d.data() || {}]));
    const covered = coveredCohorts(a, cohorts);
    // the person's cohorts (member records), to keep an operator to their own cohorts and to show phones only with people
    const seen = new Map(uids.map((u) => [u, new Set()]));
    for (const c of chunks(uids, IN_MAX)) {
      const q = await db.collection('members').where('uid', 'in', c).get();
      for (const d of q.docs) {
        const m = d.data();
        seen.get(m.uid)?.add(m.cohortId);
      }
    }
    // team members' own names are visible to the team (who did what); the team is small, so one read
    const staffUids = new Set((await db.collection('staff').get()).docs.map((d) => d.id));
    const profileOf = deps.profileOf || (async (uid) => {
      const s = await db.doc(`users/${uid}`).get();
      return s.exists ? s.data() : null;
    });
    const people = {};
    for (const uid of uids) {
      const theirs = [...(seen.get(uid) || [])];
      const visible = staffUids.has(uid) || theirs.some((c) => covered == null || covered.has(c));
      if (!visible) continue;
      let p = null;
      try {
        p = await profileOf(uid);
      } catch (e) {
        log.warn?.('cohortNames: profile not read', uid, e?.message);
      }
      const name = shortName(p?.name || p?.displayName || '');
      const entry = { name };
      const phoneOk = theirs.some((c) => cohorts.has(c) && (has(a, 'people', c, cohorts.get(c)) || has(a, 'sessions', c, cohorts.get(c))));
      if (phoneOk && typeof p?.phone === 'string' && p.phone.trim()) entry.phone = str(p.phone, 30);
      people[uid] = entry;
    }
    return { people };
  }

  async function serverTime(auth) {
    if (!auth?.uid) throw fail('unauthenticated', 'signIn');
    return { now: now() };
  }

  async function orgSettings(auth) {
    const a = await actorOf(auth);
    needTeam(a);
    const org = await readOrg();
    return {
      homeZone: isZone(org.homeZone) ? org.homeZone : null,
      adminCount: Number.isInteger(org.adminCount) ? org.adminCount : null,
      connectors: isPlain(org.connectors) ? org.connectors : {},
      ...(isPlain(org.settings) ? { settings: org.settings } : {}),
    };
  }

  // =============== cohortStats/{cohortId} ===============
  // Counts the Today page shows. Run it on a schedule (every 15 minutes) and after big changes; it is idempotent
  // (a whole document each time). Reads: members, marks, sessions + answers, approvals, applications, events today.
  async function writeCohortStats(cohortId, opts = {}) {
    const cohort = await readCohort(cohortId);
    const org = await readOrg();
    const t = now();
    const zone = isZone(org.homeZone) ? org.homeZone : null;
    const members = await membersOf(cohortId);
    const marks = await marksOf(cohortId);
    const trackOf = new Map(members.map((m) => [m.uid, m.trackId]));
    const tracks = {};
    const tr = (id) => (tracks[id || 'none'] ||= { participants: 0, onTrack: 0, atRisk: 0, outOfReach: 0, notPlaced: 0, attended: 0, missed: 0, attendance: null, answers: 0, feedback: null });
    for (const tk of cohort.tracks || []) tr(tk.id);
    for (const m of members) {
      if (m.role !== 'participant') continue;
      const x = tr(m.trackId);
      if (['Placed', 'OnTrack', 'AtRisk', 'OutOfReach', 'RemovalPending', 'Eligible', 'Certified'].includes(m.status)) x.participants += 1;
      if (m.status === 'OnTrack' || m.status === 'Placed') x.onTrack += 1;
      if (m.status === 'AtRisk') x.atRisk += 1;
      if (m.status === 'OutOfReach' || m.status === 'RemovalPending') x.outOfReach += 1;
      if (m.status === 'NotPlaced') x.notPlaced += 1;
    }
    for (const [uid, list] of marks) {
      const x = tr(trackOf.get(uid));
      for (const mk of list) {
        if (mk.final !== true) continue;
        if (mk.value === MARK.ATTENDED || mk.value === MARK.ELSEWHERE) x.attended += 1;
        else if (mk.value === MARK.MISSED) x.missed += 1;
      }
    }
    // feedback: the mean of one scale question of the answers (T23 scale 1 to 10), shown on 1 to 5
    const field = opts.feedbackField || deps.feedbackField || 'value';
    const scaleMax = opts.feedbackScaleMax || deps.feedbackScaleMax || 10;
    const sessions = (await db.collection('sessions').where('cohortId', '==', cohortId).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    const sums = {};
    for (const c of chunks(sessions.map((s) => s.id), IN_MAX)) {
      const q = await db.collection('answers').where('sessionId', 'in', c).get();
      for (const d of q.docs) {
        const ans = d.data();
        if (ans.void === true) continue;
        const v = ans.values?.[field]; // T23 stores answers as values (REVIEW-CODE-3 M4)
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        const tid = sessions.find((s) => s.id === ans.sessionId)?.trackId ?? trackOf.get(ans.uid);
        const s = (sums[tid || 'none'] ||= { n: 0, sum: 0 });
        s.n += 1;
        s.sum += v;
      }
    }
    for (const [id, x] of Object.entries(tracks)) {
      const seen = x.attended + x.missed;
      x.attendance = seen ? Math.round((x.attended / seen) * 1000) / 1000 : null;
      const s = sums[id];
      x.answers = s?.n ?? 0;
      x.feedback = s?.n ? Math.round((1 + ((s.sum / s.n - 1) * 4) / (scaleMax - 1)) * 10) / 10 : null;
    }
    if (tracks.none && !tracks.none.participants && !tracks.none.answers && !tracks.none.attended && !tracks.none.missed) delete tracks.none;

    const appr = (await db.collection(APPROVALS).where('cohortId', '==', cohortId).where('state', 'in', ['Waiting', 'NotNow']).get()).docs.map((d) => d.data());
    let applications = null;
    try {
      const q = db.collection('applications').where('cohortId', '==', cohortId);
      applications = typeof q.count === 'function' ? (await q.count().get()).data().count : (await q.get()).size;
    } catch (e) {
      log.warn?.('cohortStats: applications not counted', e?.message);
    }
    // today's autopilot counts in the home zone, so operators without auditRead see the strip too (T08)
    let autopilot = null;
    if (zone) {
      const since = atLocalTime(localDate(t, zone), '00:00', zone);
      const q = await db.collection('events').where('cohortId', '==', cohortId).where('at', '>=', stamp(since)).orderBy('at', 'desc').get(); // index events (cohortId, at desc)
      autopilot = { since, until: t, ...autopilotCounts(q.docs.map((d) => d.data())) };
    }
    const doc = {
      cohortId,
      at: stamp(t),
      ...(zone ? { day: localDate(t, zone) } : {}),
      counts: {
        applications,
        participants: members.filter((m) => m.role === 'participant').length,
        facilitators: members.filter((m) => m.role === 'facilitator').length,
        waiting: appr.filter((x) => x.state === 'Waiting').length,
        notNow: appr.filter((x) => x.state === 'NotNow').length,
      },
      tracks,
      autopilot,
    };
    await db.doc(`${STATS}/${cohortId}`).set(doc);
    return doc;
  }

  // Every open cohort's stats (for one scheduler, through T04 runner.cron)
  async function writeAllCohortStats() {
    const snap = await db.collection('cohorts').get();
    const done = [];
    for (const d of snap.docs) {
      const c = d.data() || {};
      if (c.system !== 'v2' || CLOSED.has(c.status)) continue;
      try {
        await writeCohortStats(d.id);
        done.push(d.id);
      } catch (e) {
        log.error?.('cohortStats failed', d.id, e?.message);
      }
    }
    // the admin count on settings/org (T08 system health: "only one admin")
    const admins = await db.collection('staff').where('role', '==', 'admin').get();
    const org = await readOrg();
    // merge: a home zone or connector write between the read and this one is kept (REVIEW-CODE-3 L2)
    if (org.adminCount !== admins.size) await db.doc(ORG_DOC).set({ adminCount: admins.size }, { merge: true });
    return { cohorts: done, adminCount: admins.size };
  }

  return {
    approvals,
    recordConnectors,
    readOrg,
    writeCohortStats,
    writeAllCohortStats,
    // the bodies of the callables: (req.auth, req.data)
    callables: { cohortSetup, listApprovals, approveApproval, declineApproval, snoozeApproval, cohortNames, serverTime, orgSettings },
  };
}

// The onCall wrappers for index.js: wireAdminApi({ onCall, HttpsError }, api, opts) -> { cohortSetup, ... }
export function wireAdminApi({ onCall, HttpsError }, api, opts = {}) {
  const wrap = (fn) =>
    onCall({ region: 'asia-south1', timeoutSeconds: 60, maxInstances: 3, ...opts }, async (req) => {
      try {
        return await fn(req.auth, req.data);
      } catch (e) {
        if (e instanceof AdminApiError) throw new HttpsError(e.code, e.message, { reason: e.reason, ...(e.details ? { details: e.details } : {}) });
        throw e;
      }
    });
  return Object.fromEntries(Object.entries(api.callables).map(([name, fn]) => [name, wrap(fn)]));
}
