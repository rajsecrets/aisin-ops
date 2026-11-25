// Settings for the cohort system: every key of LOGIC.md 3.1 (the 52 automations) and 5.3 (windows, deadlines,
// reminders), plus the track numbers of LOGIC 1.1 and 5.4. Pure data and one lookup; the only import is the schema
// data (cohort-limits.js) so the modes and the Locked list are written once.
//
//   getSetting(cohort, trackId, key, org?)
//     track override > cohort setting > default (the owner's build answer, 3 Nov). Org keys (access.endDays,
//     referral.cookieDays) skip the cohort and the track and read org.settings, then the default.
//     A stored value the key does not allow is skipped, so a Locked automation is always Automatic and a bad number
//     never reaches a timer. An unknown key throws: a typo must never quietly read undefined.
//
// Where the cohort record keeps them (shared/schemas/cohort.js is the truth; storageOf(key) says the same):
//   automations    cohort.settings.automations['auto.digest'] = 'Automatic' | 'AskFirst' | 'Off'
//                  (the five Locked ones are never stored, so they read their default, Automatic)
//   windows        cohort.settings.windows['feedback.windowHours'] = 6   (keys with a dot, area.name)
//   track numbers  cohort.sessionCount and cohort.sessionLengthMin on the record itself; the other track numbers
//                  (groupMax, maxMissed ...) have no cohort level and live only as track overrides
//   track override cohort.tracks = [{ id, overrides: { groupMax: 7, 'auto.digest': 'Off', ... } }]
//
// Dates and anchors are never written here (R8): cohort.openAt and cohort.closeAt are null until the admin sets
// them; the other anchors are gaps from an anchor ({ from, days, at }) that the scheduler resolves with shared/time.js.
//
// The three application dates (the applications switch plan, section 2): cohort.openAt, cohort.closeAt and
// cohort.firstWeekStart live at the top of the record (openAt, closeAt, firstWeekStart, Firestore Timestamps written
// only by the server). storageOf(key).top names that field; getSetting reads it first (as an ISO text with Z), then
// the older copy in settings.windows, so cohorts set up before the change keep their dates until the one time move
// (firebase/scripts/migrate-application-dates.mjs). Admin, Cohorts still writes settings.windows (storageOf(key).cohort)
// until its dates go through the server action.

import { COHORT_V2, V2_PATTERNS } from './schemas/cohort-limits.js';

// The three modes, spelled as the schema stores them
export const MODES = Object.freeze([...COHORT_V2.modes]);
const AUTOMATIC = 'Automatic';
const ASK = 'AskFirst';
const OFF = 'Off';
if (![AUTOMATIC, ASK, OFF].every((m) => MODES.includes(m)) || MODES.length !== 3) {
  throw new Error('shared/settings.js: the modes in cohort-limits.js changed');
}

// Allowed values per kind
const int = (min, max, { off = false } = {}) => ({ kind: 'int', min, max, off });
const oneOf = (...values) => ({ kind: 'oneOf', values });
const bool = { kind: 'bool' };
const hhmm = { kind: 'hhmm' };
const anchor = { kind: 'anchor' };
const dayAt = (off = true) => ({ kind: 'dayAt', off });
const modes = (...allowed) => ({ kind: 'mode', values: allowed.length ? allowed : MODES });

// The 54 automations of LOGIC 3.1: [key, default, allowed modes]. 'All' is every mode; Locked is Automatic only.
const ALL = MODES;
const AO = [AUTOMATIC, OFF];
const LOCKED = [AUTOMATIC];
const AUTOMATIONS = [
  ['auto.applyOpen', AUTOMATIC, ALL],
  ['auto.applyClose', AUTOMATIC, ALL],
  ['auto.reviewShare', AUTOMATIC, ALL],
  ['auto.draftReminder', AUTOMATIC, ALL],
  ['auto.lastDayReminder', AUTOMATIC, ALL],
  ['auto.decisionEmails', ASK, [ASK, OFF]],
  ['auto.welcome', AUTOMATIC, ALL],
  ['auto.confirmNudges', AUTOMATIC, ALL],
  ['auto.waitlistOffer', AUTOMATIC, ALL],
  ['auto.waitlistPassOn', AUTOMATIC, ALL],
  ['auto.waitlistClose', AUTOMATIC, ALL],
  ['auto.slack', AUTOMATIC, ALL],
  ['auto.facilitatorDetails', AUTOMATIC, ALL],
  ['auto.facilitatorTraining', OFF, ALL],
  ['auto.suggestGroups', AUTOMATIC, AO],
  ['auto.publishGroups', ASK, ALL],
  ['auto.notPlacedChoice', AUTOMATIC, ALL],
  ['auto.assignPick', AUTOMATIC, ALL],
  ['auto.calendarSync', AUTOMATIC, LOCKED],
  ['auto.skipAdd', AUTOMATIC, ALL],
  ['auto.weeklyEmail', AUTOMATIC, ALL],
  ['auto.sessionReminder', AUTOMATIC, AO],
  ['auto.liveNow', AUTOMATIC, LOCKED],
  ['auto.feedbackOpen', AUTOMATIC, LOCKED],
  ['auto.feedbackReminder', AUTOMATIC, AO],
  ['auto.checkinAsk', AUTOMATIC, AO],
  ['auto.checkinReminder', AUTOMATIC, AO],
  ['auto.noCheckinFlag', AUTOMATIC, AO],
  ['auto.newDateAfterNotHeld', AUTOMATIC, AO],
  ['auto.attendanceMark', AUTOMATIC, LOCKED],
  ['auto.push', AUTOMATIC, AO],
  ['auto.substituteRequest', AUTOMATIC, ALL],
  ['auto.substituteAdded', AUTOMATIC, ALL],
  ['auto.noSubstituteFlag', AUTOMATIC, AO],
  ['auto.missedEmail', AUTOMATIC, ALL],
  ['auto.removeOutOfReach', ASK, ALL],
  ['auto.switchOneWeek', AUTOMATIC, AO],
  ['auto.switchWithSpace', AUTOMATIC, ALL],
  ['auto.switchNeedsLook', ASK, [ASK, OFF]],
  ['auto.moveNextCohort', ASK, ALL],
  ['auto.digest', AUTOMATIC, ALL],
  ['auto.mondayTeamEmail', AUTOMATIC, AO],
  ['auto.eligibility', AUTOMATIC, LOCKED],
  ['auto.reflection', AUTOMATIC, [AUTOMATIC, ASK]],
  ['auto.reflectionReopen', AUTOMATIC, ALL],
  ['auto.certificate', AUTOMATIC, [AUTOMATIC, ASK]],
  ['auto.didNotComplete', ASK, ALL],
  ['auto.facilitatorRatings', AUTOMATIC, AO],
  ['auto.facilitatorCertificates', AUTOMATIC, ALL],
  ['auto.inviteToFacilitate', ASK, ALL],
  ['auto.publishTestimonial', ASK, ALL],
  ['auto.alumniChannel', AUTOMATIC, ALL],
  // auto.retention (records removed some years after the cohort) is gone: owner decision, 9 Nov 2026. Nothing is
  // deleted on a timer; an admin deletes by hand (web/test/no-auto-delete.test.mjs).
];

// LOGIC 5.3 and the track numbers. [key, default, allowed, scope] with scope 'org' for org level keys.
const NUMBERS = [
  // anchors (gaps from an anchor; never a date)
  ['cohort.openAt', null, anchor],
  ['cohort.closeAt', null, anchor],
  ['cohort.decisionAt', { from: 'cohort.closeAt', days: 4 }, anchor],
  ['cohort.confirmDeadlineAt', { from: 'cohort.decisionAt', days: 4, at: '23:59' }, anchor],
  ['cohort.publishAt', { from: 'cohort.confirmDeadlineAt', days: 3 }, anchor],
  ['cohort.firstWeekStart', { from: 'cohort.publishAt', days: 3, weekday: 'mon', at: '00:00' }, anchor],
  ['waitlist.firstOfferAt', { from: 'cohort.confirmDeadlineAt', days: 1, at: '09:00' }, anchor],
  ['waitlist.lastOfferAt', { from: 'cohort.firstWeekStart', days: 7 }, anchor],
  ['facilitator.confirmDeadlineAt', { from: 'cohort.confirmDeadlineAt', days: 0 }, anchor],
  // reminders before the course
  ['reminders.draftDays', 7, int(1, 14, { off: true })],
  ['reminders.lastDay', true, bool],
  ['onboard.nudgeDays', [2], { kind: 'intList', min: 0, max: 14 }],
  // waitlist
  ['waitlist.replyHours', 48, int(24, 168)],
  ['waitlist.offerReminders', 2, int(0, 3)],
  ['waitlist.sanityConfirmShare', 70, int(0, 100)],
  ['notPlaced.pickDays', 3, int(1, 7)],
  // sessions and the window
  ['session.weeklyEmail', { days: 2, at: '18:00' }, dayAt()],
  ['session.reminderMinutes', 60, int(15, 180, { off: true })],
  ['feedback.windowHours', 6, oneOf(4, 6, 12, 24)],
  ['feedback.reminderHours', 2, { kind: 'oneOf', values: [1, 2, 3], off: true }],
  ['feedback.offlineGraceHours', 24, int(0, 48)],
  ['checkin.reminderHours', 2, int(1, 6)],
  ['checkin.deadlineHours', 24, int(12, 72)],
  ['notHeld.newDateDays', 2, int(1, 7)],
  ['attendance.claimHours', 24, int(0, 72)],
  ['attendance.claimsPerCohort', 2, int(0, 6)],
  ['attendance.minFormShare', 25, int(0, 100)],
  ['nofac.linkMinutes', 5, int(1, 15)],
  ['sub.flagHours', 24, int(6, 72)],
  ['docs.participantEditDays', 7, int(1, 30)],
  ['removal.notNowDays', 7, int(1, 14)],
  ['needsYou.snoozeDays', 2, int(1, 7)],
  ['needsYou.ageDays', 2, int(1, 7)],
  ['requests.ageDays', 2, int(1, 7)],
  ['review.borderlineScore', 3, int(1, 5)],
  // digest and team emails
  ['digest.cadence', 'weekly', oneOf('weekly', 'eachSession', 'end', 'off')],
  ['digest.day', 'sun', oneOf('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')],
  ['digest.hour', '10:00', hhmm],
  ['digest.minAnswers', 4, int(1, 50)],
  ['team.mondayEmail', { day: 'mon', at: '08:00' }, dayAt()],
  ['growth.weeklyEmail', { day: 'mon', at: '09:00' }, dayAt()],
  // course reflection
  ['reflection.openDays', 14, int(7, 30)],
  ['reflection.reopenDay', 15, int(8, 31)],
  ['reflection.reopenDays', 7, int(1, 14)],
  // messages
  ['email.quietStart', '22:00', hhmm],
  ['email.quietEnd', '07:00', hhmm],
  ['email.quietSendAt', '09:00', hhmm],
  ['undo.seconds', 10, int(5, 600)],
  // moves and the schedule
  ['move.minNoticeHours', 2, int(0, 48)],
  ['schedule.slackWeeks', 2, int(0, 6)],
  // track numbers (LOGIC 1.1 objects 7 and 10, 5.4, 5.5)
  ['sessionCount', 6, int(COHORT_V2.sessionCount.min, COHORT_V2.sessionCount.max)],
  [
    'sessionLengthMin',
    120,
    { kind: 'int', min: COHORT_V2.sessionLengthMin.min, max: COHORT_V2.sessionLengthMin.max, step: COHORT_V2.sessionLengthMin.step },
  ],
  ['groupMin', 6, int(1, 30)],
  ['groupTarget', 8, int(1, 30)],
  ['groupMax', 8, int(1, 30)],
  ['visitorCap', 2, int(0, 10)],
  ['facilitatorsPerGroup', 2, int(1, 2)],
  ['maxMissed', 1, int(0, 20)],
  ['reflectionRequired', true, bool],
  ['projectRequired', false, bool],
  ['allowTrackChangeIn', [], { kind: 'list' }],
  // org level
  ['access.endDays', 30, int(7, 90), 'org'],
  ['referral.cookieDays', 30, int(1, 90), 'org'],
];

function deepFreeze(x) {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

export const SPECS = deepFreeze(
  Object.fromEntries([
    ...AUTOMATIONS.map(([key, def, allowed]) => [
      key,
      { default: def, allowed: modes(...allowed), scope: 'cohort', locked: COHORT_V2.lockedAutomations.includes(key) },
    ]),
    ...NUMBERS.map(([key, def, allowed, scope = 'cohort']) => [key, { default: def, allowed, scope }]),
  ]),
);

// the Locked list is the schema's (never stored); the table must agree: Automatic, and nothing else
for (const [key, def, allowed] of AUTOMATIONS) {
  const locked = COHORT_V2.lockedAutomations.includes(key);
  if (locked !== (allowed.length === 1 && allowed[0] === AUTOMATIC && def === AUTOMATIC)) {
    throw new Error(`shared/settings.js: ${key} and cohort-limits.js lockedAutomations disagree`);
  }
}

export const DEFAULTS = deepFreeze(Object.fromEntries(Object.entries(SPECS).map(([k, s]) => [k, s.default])));

// Governance groups (B2, 5.4): target 6, maximum 7, the 7th seat for Not placed people, late joiners and switches.
// Not part of the cascade: the setup assistant writes these as the Governance track's overrides.
export const GOVERNANCE_OVERRIDES = deepFreeze({ groupMin: 6, groupTarget: 6, groupMax: 7 });

export const isKnownKey = (key) => Object.hasOwn(SPECS, key);
export const isLocked = (key) => SPECS[key]?.locked === true;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const intIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// True when the value is allowed for the key (the settings screen and the server both ask this)
export function isAllowed(key, value) {
  const spec = SPECS[key];
  if (!spec) return false;
  const a = spec.allowed;
  switch (a.kind) {
    case 'mode':
      return a.values.includes(value);
    case 'int':
      return (a.off && value === 'off') || (intIn(value, a.min, a.max) && (!a.step || value % a.step === 0));
    case 'oneOf':
      return (a.off === true && value === 'off') || a.values.includes(value);
    case 'bool':
      return typeof value === 'boolean';
    case 'hhmm':
      return typeof value === 'string' && HHMM.test(value);
    case 'intList':
      return Array.isArray(value) && value.length > 0 && value.every((v) => intIn(v, a.min, a.max));
    case 'list':
      return Array.isArray(value) && value.every((v) => typeof v === 'string' && v !== '');
    case 'dayAt':
      if (a.off && value === 'off') return true;
      return (
        !!value &&
        typeof value === 'object' &&
        HHMM.test(value.at ?? '') &&
        (value.day === undefined || ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(value.day)) &&
        (value.days === undefined || intIn(value.days, 0, 14))
      );
    case 'anchor':
      // a fixed instant chosen by the admin (ISO with Z), or a gap from another anchor
      if (typeof value === 'string') return /Z$/.test(value) && Number.isFinite(Date.parse(value));
      return (
        !!value &&
        typeof value === 'object' &&
        isKnownKey(value.from) &&
        Number.isInteger(value.days) &&
        (value.at === undefined || HHMM.test(value.at))
      );
    default:
      return false;
  }
}

// Where a key is stored on the cohort record: the map under cohort.settings, or a field on the record itself, and
// whether a track may override it. The settings screen writes through this; getSetting reads through it.
const RECORD_FIELDS = Object.freeze({ sessionCount: 'sessionCount', sessionLengthMin: 'sessionLengthMin' });
export const TOP_LEVEL_DATES = Object.freeze({ 'cohort.openAt': 'openAt', 'cohort.closeAt': 'closeAt', 'cohort.firstWeekStart': 'firstWeekStart' });
const SETTING_KEY = new RegExp(V2_PATTERNS.SETTING_KEY);

export function storageOf(key) {
  if (!isKnownKey(key)) throw new RangeError(`unknown setting: ${String(key)}`);
  const spec = SPECS[key];
  if (spec.scope === 'org') return Object.freeze({ scope: 'org', cohort: null, track: false });
  if (spec.allowed.kind === 'mode') {
    return Object.freeze({ scope: 'cohort', cohort: spec.locked ? null : 'settings.automations', track: !spec.locked });
  }
  if (Object.hasOwn(RECORD_FIELDS, key)) return Object.freeze({ scope: 'cohort', cohort: RECORD_FIELDS[key], track: true });
  if (Object.hasOwn(TOP_LEVEL_DATES, key)) return Object.freeze({ scope: 'cohort', cohort: 'settings.windows', track: true, top: TOP_LEVEL_DATES[key] });
  return Object.freeze({ scope: 'cohort', cohort: SETTING_KEY.test(key) ? 'settings.windows' : null, track: true });
}

const own = (obj, key) => !!obj && typeof obj === 'object' && !Array.isArray(obj) && Object.hasOwn(obj, key);

function trackOverrides(cohort, trackId) {
  if (trackId == null || !cohort || !Array.isArray(cohort.tracks)) return undefined;
  return cohort.tracks.find((t) => t && t.id === trackId)?.overrides;
}

// a stored instant (Firestore Timestamp, Date, milliseconds or ISO text) as ISO text with Z, or null
function isoOf(v) {
  let ms = null;
  if (typeof v === 'number') ms = v;
  else if (v instanceof Date) ms = v.getTime();
  else if (typeof v === 'string') ms = Date.parse(v);
  else if (v && typeof v === 'object' && typeof v.toMillis === 'function') ms = v.toMillis();
  else if (v && typeof v === 'object' && typeof (v.seconds ?? v._seconds) === 'number') ms = (v.seconds ?? v._seconds) * 1000;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// the value stored at the cohort level for a key, as a one-key map (so 'absent' and 'null' differ)
function cohortLevel(cohort, key) {
  const { cohort: where, top } = storageOf(key);
  if (!where || !cohort || typeof cohort !== 'object') return undefined;
  if (top && cohort[top] != null) {
    const iso = isoOf(cohort[top]);
    if (iso) return { [key]: iso };
  }
  if (where === 'settings.automations') return cohort.settings?.automations;
  if (where === 'settings.windows') return cohort.settings?.windows;
  return own(cohort, where) ? { [key]: cohort[where] } : undefined;
}

// The value that applies, and where it came from: 'track', 'cohort', 'org' or 'default'
export function resolveSetting(cohort, trackId, key, org) {
  if (!isKnownKey(key)) throw new RangeError(`unknown setting: ${String(key)}`);
  const spec = SPECS[key];
  const levels =
    spec.scope === 'org'
      ? [['org', org?.settings]]
      : [
          ['track', trackOverrides(cohort, trackId)],
          ['cohort', cohortLevel(cohort, key)],
        ];
  for (const [source, settings] of levels) {
    if (own(settings, key) && isAllowed(key, settings[key])) return { value: settings[key], source };
  }
  return { value: spec.default, source: 'default' };
}

export const getSetting = (cohort, trackId, key, org) => resolveSetting(cohort, trackId, key, org).value;
