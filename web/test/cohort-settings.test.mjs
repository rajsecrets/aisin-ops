// shared/settings.js: every key of LOGIC 3.1 and 5.3 has a default, the cascade is track > cohort > default (org keys
// read the org only), a value a key does not allow is skipped, and an unknown key throws. It reads the cohort record
// as shared/schemas/cohort.js stores it: settings { windows, automations } with modes Automatic, AskFirst, Off, the
// record fields sessionCount and sessionLengthMin, and tracks [{ id, overrides }].
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, GOVERNANCE_OVERRIDES, MODES, SPECS, getSetting, isAllowed, isLocked, resolveSetting, storageOf } from '../../shared/settings.js';
import { COHORT_V2, V2_PATTERNS } from '../../shared/schemas/cohort-limits.js';
import { cohortConfig } from '../../shared/schemas/cohort.js';

const autos = Object.keys(SPECS).filter((k) => k.startsWith('auto.'));

test('the 52 automations of LOGIC 3.1: 43 Automatic, 8 Ask me first, 1 Off; 5 Locked (no retention, no automatic session docs: owner, 9 Nov 2026)', () => {
  assert.equal(autos.length, 52);
  const count = (m) => autos.filter((k) => DEFAULTS[k] === m).length;
  assert.equal(count('Automatic'), 43);
  assert.equal(count('AskFirst'), 8);
  assert.equal(count('Off'), 1);
  assert.deepEqual(autos.filter(isLocked).sort(), ['auto.attendanceMark', 'auto.calendarSync', 'auto.eligibility', 'auto.feedbackOpen', 'auto.liveNow']);
  for (const k of autos) assert.ok(isAllowed(k, DEFAULTS[k]), `${k} default allowed`);
  // spot checks against the table
  assert.equal(DEFAULTS['auto.digest'], 'Automatic', 'B8');
  assert.equal(DEFAULTS['auto.publishTestimonial'], 'AskFirst', 'R17');
  assert.equal(DEFAULTS['auto.facilitatorTraining'], 'Off', 'B11');
  assert.equal(isAllowed('auto.decisionEmails', 'Automatic'), false);
  assert.equal(isAllowed('auto.reflection', 'Off'), false);
  // the schema's spelling only: the old lower case words are not modes
  assert.deepEqual(MODES, COHORT_V2.modes);
  for (const old of ['automatic', 'ask', 'off', 'Ask']) assert.equal(isAllowed('auto.digest', old), false, old);
  // the Locked list is the schema's
  assert.deepEqual(autos.filter(isLocked).sort(), [...COHORT_V2.lockedAutomations].sort());
});

test('the 5.3 numbers and the track numbers have their defaults', () => {
  const want = {
    'feedback.windowHours': 6,
    'feedback.reminderHours': 2,
    'checkin.reminderHours': 2,
    'checkin.deadlineHours': 24,
    'waitlist.replyHours': 48,
    'waitlist.offerReminders': 2,
    'reflection.openDays': 14,
    'reflection.reopenDays': 7,
    'removal.notNowDays': 7,
    'digest.minAnswers': 4,
    'digest.day': 'sun',
    'digest.hour': '10:00',
    'undo.seconds': 10,
    'sessionCount': 6,
    'sessionLengthMin': 120,
    'groupMin': 6,
    'groupTarget': 8,
    'groupMax': 8,
    'visitorCap': 2,
    'maxMissed': 1,
    'review.borderlineScore': 3,
    'access.endDays': 30,
  };
  for (const [k, v] of Object.entries(want)) assert.deepEqual(DEFAULTS[k], v, k);
  assert.deepEqual(DEFAULTS['session.weeklyEmail'], { days: 2, at: '18:00' });
  assert.equal(DEFAULTS['cohort.openAt'], null, 'no date in code (R8)');
  assert.deepEqual(DEFAULTS['cohort.confirmDeadlineAt'], { from: 'cohort.decisionAt', days: 4, at: '23:59' });
  assert.deepEqual(GOVERNANCE_OVERRIDES, { groupMin: 6, groupTarget: 6, groupMax: 7 });
  // every anchor points at a known key
  for (const [k, s] of Object.entries(SPECS)) if (s.allowed.kind === 'anchor' && s.default) assert.ok(SPECS[s.default.from], k);
  assert.ok(Object.isFrozen(DEFAULTS) && Object.isFrozen(DEFAULTS['session.weeklyEmail']));
  // no date written into a default
  assert.doesNotMatch(JSON.stringify(DEFAULTS), /\d{4}-\d\d-\d\d/);
});

// a v2 cohort record exactly as the schema stores it
const cohort = {
  system: 'v2',
  sessionCount: 6,
  sessionLengthMin: 90,
  tracks: [
    { id: 'governance', name: 'AI Governance', overrides: { groupTarget: 6, groupMax: 7, sessionLengthMin: 120, 'auto.digest': 'Off' } },
    { id: 'technical', name: 'Technical AI Safety', overrides: {} },
    { id: 'policy', name: 'Policy' },
  ],
  settings: {
    windows: { 'feedback.windowHours': 12, 'checkin.deadlineHours': 48 },
    automations: { 'auto.digest': 'AskFirst', 'auto.facilitatorTraining': 'Automatic' },
  },
};

test('the fixture is a valid cohort record (the schema is the truth)', () => {
  const r = cohortConfig.safeParse(cohort);
  assert.equal(r.success, true, JSON.stringify(r.error?.issues));
});

test('cascade: track override, then cohort setting, then default', () => {
  // track numbers: override, then the record field, then default
  assert.equal(getSetting(cohort, 'governance', 'groupMax'), 7);
  assert.equal(getSetting(cohort, 'technical', 'groupMax'), 8);
  assert.equal(getSetting(cohort, 'governance', 'sessionLengthMin'), 120);
  assert.equal(getSetting(cohort, 'technical', 'sessionLengthMin'), 90);
  assert.equal(getSetting(cohort, null, 'sessionLengthMin'), 90);
  assert.equal(getSetting({}, null, 'sessionLengthMin'), 120);
  assert.deepEqual(resolveSetting(cohort, 'policy', 'sessionCount'), { value: 6, source: 'cohort' });
  assert.equal(getSetting(undefined, undefined, 'groupMax'), 8);
  // windows
  assert.equal(getSetting(cohort, 'governance', 'feedback.windowHours'), 12);
  assert.equal(getSetting(cohort, 'technical', 'checkin.deadlineHours'), 48);
  assert.equal(getSetting(cohort, 'technical', 'checkin.reminderHours'), 2);
  // automations
  assert.equal(getSetting(cohort, 'governance', 'auto.digest'), 'Off');
  assert.equal(getSetting(cohort, 'technical', 'auto.digest'), 'AskFirst');
  assert.deepEqual(resolveSetting(cohort, 'policy', 'auto.facilitatorTraining'), { value: 'Automatic', source: 'cohort' });
  assert.deepEqual(resolveSetting(cohort, 'policy', 'auto.welcome'), { value: 'Automatic', source: 'default' });
  assert.deepEqual(resolveSetting(cohort, 'governance', 'groupTarget'), { value: 6, source: 'track' });
  assert.deepEqual(resolveSetting(cohort, 'technical', 'groupTarget'), { value: 8, source: 'default' });
  assert.equal(getSetting(cohort, 'missing-track', 'groupTarget'), 8);
  // a zero override is kept
  assert.equal(getSetting({ tracks: [{ id: 'g', name: 'G', overrides: { maxMissed: 0 } }] }, 'g', 'maxMissed'), 0);
  // a v1 cohort (no v2 fields) reads every default
  const v1 = { name: 'Cohort', status: 'open', form: {} };
  for (const k of Object.keys(SPECS)) if (SPECS[k].scope === 'cohort') assert.deepEqual(getSetting(v1, null, k), DEFAULTS[k], k);
  // an inherited property is never read as a setting
  assert.equal(getSetting({ settings: { windows: Object.create({ 'feedback.windowHours': 4 }) } }, null, 'feedback.windowHours'), 6);
  assert.equal(getSetting(Object.create({ sessionCount: 3 }), null, 'sessionCount'), 6);
});

test('each key is read only where the schema keeps it', () => {
  // a window key under automations, an automation under windows, or a flat key on settings is not read
  const misplaced = {
    settings: { windows: { 'auto.digest': 'Off' }, automations: { 'feedback.windowHours': 12 }, 'feedback.windowHours': 24 },
    groupMax: 3,
    'feedback.windowHours': 4,
  };
  assert.equal(getSetting(misplaced, null, 'auto.digest'), 'Automatic');
  assert.equal(getSetting(misplaced, null, 'feedback.windowHours'), 6);
  assert.equal(getSetting(misplaced, null, 'groupMax'), 8, 'groupMax has no cohort level');
  // the old shapes (tracks as a map, track settings) are not the schema and are not read
  assert.equal(getSetting({ tracks: { g: { overrides: { groupMax: 7 } } } }, 'g', 'groupMax'), 8);
  assert.equal(getSetting({ tracks: [{ id: 'g', settings: { groupMax: 7 } }] }, 'g', 'groupMax'), 8);
  // storageOf names the place
  assert.deepEqual(storageOf('auto.digest'), { scope: 'cohort', cohort: 'settings.automations', track: true });
  assert.deepEqual(storageOf('auto.eligibility'), { scope: 'cohort', cohort: null, track: false });
  assert.deepEqual(storageOf('feedback.windowHours'), { scope: 'cohort', cohort: 'settings.windows', track: true });
  assert.deepEqual(storageOf('sessionCount'), { scope: 'cohort', cohort: 'sessionCount', track: true });
  assert.deepEqual(storageOf('groupMax'), { scope: 'cohort', cohort: null, track: true });
  assert.deepEqual(storageOf('access.endDays'), { scope: 'org', cohort: null, track: false });
  assert.throws(() => storageOf('retention.years'), /unknown setting/, 'no retention setting');
  assert.throws(() => storageOf('auto.retention'), /unknown setting/, 'no retention automation');
  assert.throws(() => storageOf('nope'), /unknown setting/);
  // every key stored in a settings map matches the schema's key pattern, and the defaults fit a schema write
  const pat = new RegExp(V2_PATTERNS.SETTING_KEY);
  for (const k of Object.keys(SPECS)) {
    const where = storageOf(k).cohort;
    if (where === 'settings.windows' || where === 'settings.automations') assert.match(k, pat, k);
  }
  const automations = Object.fromEntries(autos.filter((k) => storageOf(k).cohort).map((k) => [k, DEFAULTS[k]]));
  assert.equal(Object.keys(automations).length, 47);
  assert.equal(cohortConfig.safeParse({ settings: { automations } }).success, true);
});

test('values a key does not allow are skipped: Locked stays Automatic, bad numbers fall through', () => {
  const bad = {
    sessionLengthMin: 100,
    settings: { windows: { 'feedback.windowHours': 5, 'digest.hour': '25:00' }, automations: { 'auto.eligibility': 'Off', 'auto.decisionEmails': 'Automatic' } },
    tracks: [{ id: 't', name: 'T', overrides: { 'auto.calendarSync': 'AskFirst', 'feedback.windowHours': 'six', 'auto.digest': 'off' } }],
  };
  assert.equal(getSetting(bad, 't', 'auto.eligibility'), 'Automatic');
  assert.equal(getSetting(bad, 't', 'auto.calendarSync'), 'Automatic');
  assert.equal(getSetting(bad, 't', 'auto.decisionEmails'), 'AskFirst', 'decision emails can never be Automatic');
  assert.equal(getSetting(bad, 't', 'auto.digest'), 'Automatic', 'lower case off is not a mode');
  assert.equal(getSetting(bad, 't', 'feedback.windowHours'), 6);
  assert.equal(getSetting(bad, 't', 'digest.hour'), '10:00');
  assert.equal(getSetting(bad, null, 'sessionLengthMin'), 120, 'a session length is on the half hour');
  const w = (windows) => ({ settings: { windows } });
  assert.equal(getSetting(w({ 'session.reminderMinutes': 'off' }), null, 'session.reminderMinutes'), 'off');
  assert.equal(getSetting(w({ 'feedback.reminderHours': 'off' }), null, 'feedback.reminderHours'), 'off');
  assert.equal(getSetting(w({ 'cohort.openAt': '2027-01-04T03:30:00Z' }), null, 'cohort.openAt'), '2027-01-04T03:30:00Z');
  assert.equal(getSetting(w({ 'cohort.openAt': '2027-01-04 09:00' }), null, 'cohort.openAt'), null, 'an instant needs Z');
  // object values (a day and time) can come from a track override
  const t = { tracks: [{ id: 't', name: 'T', overrides: { 'session.weeklyEmail': { days: 1, at: '19:00' } } }] };
  assert.equal(getSetting(t, 't', 'session.weeklyEmail').at, '19:00');
});

test('org keys read the org only, never a cohort or a track', () => {
  const c = { settings: { windows: { 'access.endDays': 10 } }, tracks: [{ id: 't', name: 'T', overrides: { 'access.endDays': 20 } }] };
  assert.equal(getSetting(c, 't', 'access.endDays'), 30);
  assert.equal(getSetting(c, 't', 'access.endDays', { settings: { 'access.endDays': 60 } }), 60);
  assert.equal(getSetting(c, 't', 'access.endDays', { settings: { 'access.endDays': 500 } }), 30);
  assert.deepEqual(resolveSetting(c, 't', 'access.endDays', { settings: { 'access.endDays': 45 } }), { value: 45, source: 'org' });
});

test('unknown keys throw, and are never allowed', () => {
  assert.throws(() => getSetting(cohort, 'governance', 'feedback.windowHour'), /unknown setting/);
  assert.throws(() => getSetting(cohort, 'governance', 'toString'), /unknown setting/);
  assert.throws(() => getSetting(cohort, 'governance', '__proto__'), /unknown setting/);
  assert.throws(() => getSetting(cohort, 'governance', undefined), /unknown setting/);
  assert.throws(() => getSetting(cohort, 'governance', 'sessionMinutes'), /unknown setting/, 'renamed to sessionLengthMin, the schema field');
  assert.equal(isAllowed('nope', 1), false);
});

test('the three application dates: the top level field first (a Timestamp), then the settings.windows copy', () => {
  assert.deepEqual(storageOf('cohort.openAt'), { scope: 'cohort', cohort: 'settings.windows', track: true, top: 'openAt' });
  assert.equal(storageOf('cohort.closeAt').top, 'closeAt');
  assert.equal(storageOf('cohort.firstWeekStart').top, 'firstWeekStart');
  assert.equal(storageOf('cohort.decisionAt').top, undefined);
  const ms = Date.UTC(2027, 0, 4, 3, 30);
  const stamp = { toMillis: () => ms };
  const both = { openAt: stamp, closeAt: new Date(ms + 864e5), settings: { windows: { 'cohort.openAt': '2026-01-01T00:00:00Z', 'cohort.closeAt': '2026-01-02T00:00:00Z' } } };
  assert.equal(getSetting(both, null, 'cohort.openAt'), '2027-01-04T03:30:00.000Z');
  assert.equal(getSetting(both, null, 'cohort.closeAt'), '2027-01-05T03:30:00.000Z');
  assert.equal(getSetting({ ...both, openAt: null }, null, 'cohort.openAt'), '2026-01-01T00:00:00Z', 'no top level date: the old copy');
  assert.equal(getSetting({ firstWeekStart: { seconds: ms / 1000, nanoseconds: 0 } }, null, 'cohort.firstWeekStart'), '2027-01-04T03:30:00.000Z');
  assert.deepEqual(getSetting({}, null, 'cohort.firstWeekStart'), DEFAULTS['cohort.firstWeekStart'], 'nothing stored: the anchor default');
});
