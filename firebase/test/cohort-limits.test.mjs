// No emulator: the cohort system v2 limits in firebase/firestore.rules against shared/schemas/cohort-limits.js, both ways
// (as test/rules-limits.test.mjs does for limits.js), plus the Zod schemas of shared/schemas/cohort.js on their own.
//   rules -> cohort-limits.js   every list and number of the COHORT SYSTEM v2 block equals the file
//   cohort-limits.js -> rules   every entry is checked here or listed in SERVER_ONLY (Zod and the server check it)
// Part of firebase/test npm test (npm run test:rules); also runs alone: node --test firebase/test/cohort-limits.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as L from '../../shared/schemas/cohort-limits.js';
import * as S from '../../shared/schemas/cohort.js';

const here = dirname(fileURLToPath(import.meta.url));
const RAW = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');
const RULES = RAW.split(/\r?\n/).map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n');
const NEXT = readFileSync(join(here, '..', 'next-owner-rules', 'firestore.rules'), 'utf8');

function fn(name) {
  const at = RULES.search(new RegExp(`function ${name}\\(`));
  assert.ok(at >= 0, `rules: function ${name}() not found`);
  const open = RULES.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < RULES.length; i++) {
    if (RULES[i] === '{') depth++;
    else if (RULES[i] === '}' && --depth === 0) return RULES.slice(open + 1, i);
  }
  throw new Error(`rules: function ${name}() has no end`);
}
const unquote = (s) => s.replace(/\\\\/g, '\\');
const list = (s) => [...s.matchAll(/'([^']*)'/g)].map((m) => unquote(m[1]));
const one = (s, re, what) => {
  const m = s.match(re);
  assert.ok(m, `rules: ${what} not found`);
  return m;
};
const num = (s, re, what) => Number(one(s, re, what)[1]);
const matchBody = (m) => {
  const at = RULES.indexOf(`match /${m}/`);
  assert.ok(at >= 0, `rules: match /${m}/ not found`);
  const open = RULES.indexOf(' {', at) + 1; // the block's brace, not the {id} of the path
  let depth = 0;
  for (let i = open; i < RULES.length; i++) {
    if (RULES[i] === '{') depth++;
    else if (RULES[i] === '}' && --depth === 0) return RULES.slice(open + 1, i);
  }
  throw new Error(`rules: match /${m}/ has no end`);
};

const seen = new Set();
const at = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), L);
const check = (path, v) => {
  const want = at(path);
  assert.notEqual(want, undefined, `cohort-limits.js has no ${path} (the rules say ${JSON.stringify(v)})`);
  if (Array.isArray(want) && Array.isArray(v)) assert.deepEqual([...v].sort(), [...want].sort(), path);
  else assert.deepEqual(v, want, path);
  seen.add(path);
};
const leaves = (o, p = '') =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, `${p}${k}.`) : [`${p}${k}`]));

// entries only the server and Zod check (the rules cannot afford per-item checks, or the server writes the collection)
const SERVER_ONLY = [
  /^V2_PATTERNS\.(ID|UID|SLOT|SETTING_KEY|STEP_KEY|LOCAL_TIME|OBJECT_REF|EVENT_TYPE)$/,
  /^COHORT_V2\.(keys|defaultSystem|maxSettingList|maxTestRecipients|email\.max|maxDryRun|formats|number\.\w+|trackDefaultKeys)$/,
  /^MEMBER\.(keys|required|roles|participantStatuses|facilitatorStatuses|maxOnboardingSteps|maxNotHeldForThem|maxGroups\.\w+|maxUnavailableDates)$/,
  /^OPERATOR.offByDefault$/, // which powers start off for a new operator: Team screen and team.js only (2.11)
  /^GROUP\./,
  /^SESSION\.(keys|required|number\.\w+|statuses|maxSubstitutes|maxVisitors)$/,
  /^REQUEST\.(keys|required|kinds|statuses\.\w+|maxPayloadKeys|reason\.max)$/,
  /^EVENT\./,
  /^OPERATOR\.(maxScopes|powers)$/,
  // G10: server only collections (the final deny-all rule covers them; read rules proposed in INTEGRATION-G10.md)
  /^(WAITLIST|WINDOW|MARK|CORRECTION|CHECKIN|DIGEST|APPROVAL|PUSH_DEVICE|G10_PATTERNS)\./,
];
// request kinds added by G10 whose requestPower() entry waits for the coordinator (INTEGRATION-G10.md); once the
// rules name one, it is checked like the others
const RULES_PENDING_KINDS = ['move', 'attendanceClaim'];

test('cohort config: cohortConfigOk and its helpers equal cohort-limits.js', () => {
  check('COHORT_V2.systems', list(fn('v2Systems')));
  check('COHORT_V2.modes', list(fn('v2Modes')));
  check('COHORT_V2.lockedAutomations', list(fn('v2Locked')));
  const t = fn('v2TrackOk');
  check('COHORT_V2.track.keys', list(one(t, /hasOnly\(\[([^\]]*)\]\)/, 'track keys')[1]));
  check('COHORT_V2.track.required', [...t.matchAll(/x\.get\('(\w+)', null\) is string/g)].map((m) => m[1]));
  check('V2_PATTERNS.TRACK_ID', unquote(one(t, /x\.id\.matches\('([^']*)'\)/, 'track id')[1]));
  check('COHORT_V2.track.name.min', num(t, /x\.name\.size\(\) >= (\d+)/, 'name min'));
  check('COHORT_V2.track.name.max', num(t, /x\.name\.size\(\) <= (\d+)/, 'name max'));
  check('COHORT_V2.track.description.max', num(t, /optStr\(x, 'description', (\d+)\)/, 'description'));
  check('COHORT_V2.track.maxOverrides', num(t, /overrides\.size\(\) <= (\d+)/, 'overrides'));
  check('COHORT_V2.track.seats.min', num(t, /x\.seats >= (\d+)/, 'seats min'));
  check('COHORT_V2.track.seats.max', num(t, /x\.seats <= (\d+)/, 'seats max'));
  const ts = fn('v2TracksOk');
  check('COHORT_V2.maxTracks', num(ts, /t\.size\(\) <= (\d+)/, 'tracks'));
  assert.equal((ts.match(/v2TrackAt\(t, \d+\)/g) || []).length, L.COHORT_V2.maxTracks, 'every track slot is checked');
  const st = fn('v2SettingsOk');
  check('COHORT_V2.settingsKeys', list(one(st, /s\.keys\(\)\.hasOnly\(\[([^\]]*)\]\)/, 'settings keys')[1]));
  const maxes = [...st.matchAll(/size\(\) <= (\d+)/g)].map((m) => Number(m[1]));
  assert.ok(maxes.length === 2 && maxes.every((n) => n === L.COHORT_V2.maxSettings), 'both settings maps cap at maxSettings');
  seen.add('COHORT_V2.maxSettings');
  const c = fn('cohortConfigOk');
  check('COHORT_V2.sessionLengthMin.min', num(c, /sessionLengthMin >= (\d+)/, 'length min'));
  check('COHORT_V2.sessionLengthMin.max', num(c, /sessionLengthMin <= (\d+)/, 'length max'));
  check('COHORT_V2.sessionLengthMin.step', num(c, /sessionLengthMin % (\d+) == 0/, 'length step'));
  check('COHORT_V2.sessionCount.min', num(c, /sessionCount >= (\d+)/, 'count min'));
  check('COHORT_V2.sessionCount.max', num(c, /sessionCount <= (\d+)/, 'count max'));
  const cohorts = matchBody('cohorts');
  assert.equal((cohorts.match(/cohortConfigOk\(request\.resource\.data\)/g) || []).length, 2, 'create and update both check the config');
});

test('members: memberSelfOk equals cohort-limits.js', () => {
  check('MEMBER.selfWritable', list(fn('memberSelfKeys')));
  check('MEMBER.closedStatuses', list(fn('memberClosed')));
  check('V2_PATTERNS.TZ', unquote(one(fn('v2TzRe'), /return '([^']*)'/, 'tz')[1]));
  const m = fn('memberSelfOk');
  check('MEMBER.maxSlots', num(m, /availability\.size\(\) <= (\d+)/, 'slots'));
  check('MEMBER.tz.max', num(m, /tz\.size\(\) <= (\d+)/, 'tz max'));
  assert.match(m, /readingsDoneOk\(d\.readingsDone\)/, 'the member write checks the Today ticks');
  const rd = fn('readingsDoneOk');
  check('MEMBER.readingsDone.max', num(rd, /m\.size\(\) <= (\d+)/, 'ticks max'));
  assert.match(rd, /m\.values\(\)\.hasOnly\(\[true\]\)/, 'a tick is only true');
  check('V2_PATTERNS.READING_TICK', `^${unquote(one(fn('readingTickRe'), /return '([^']*)'/, 'tick id')[1])}$`);
  assert.match(matchBody('members'), /allow create, delete: if false;/);
});

test('sessions: the check-in rule equals cohort-limits.js', () => {
  check('SESSION.checkInStatuses', list(fn('checkInStatuses')));
  check('SESSION.checkInResults', list(fn('checkInResults')));
  const c = fn('checkInShapeOk');
  check('SESSION.checkIn.keys', list(one(c, /hasOnly\(\[([^\]]*)\]\)/, 'checkIn keys')[1]));
  check('SESSION.checkIn.required', list(one(c, /hasAll\(\[([^\]]*)\]\)/, 'checkIn required')[1]));
  check('SESSION.checkIn.note.max', num(c, /optStr\(c, 'note', (\d+)\)/, 'note'));
  const s = fn('sessionCheckInOk');
  check('SESSION.checkInWritable', list(one(s, /changed\(\)\.hasOnly\(\[([^\]]*)\]\)/, 'writable')[1]));
  check('SESSION.checkInEarlyMin', num(s, /durationMin - (\d+), 'm'/, 'early minutes'));
  check('OPERATOR.writeCheckIn', one(s, /hasPower\(s\.cohortId, '(\w+)'\)/, 'check-in power')[1]);
  assert.match(matchBody('sessions'), /allow create, delete: if false;/);
});

test('requests, events and operators: powers and scope equal cohort-limits.js', () => {
  const p = Object.fromEntries([...fn('requestPower').matchAll(/'(\w+)': '(\w+)'/g)].map((m) => [m[1], m[2]]));
  for (const k of Object.keys(L.REQUEST.power)) {
    if (p[k] === undefined && RULES_PENDING_KINDS.includes(k)) seen.add(`REQUEST.power.${k}`);
    else check(`REQUEST.power.${k}`, p[k]);
  }
  const want = L.REQUEST.kinds.filter((k) => k in p || !RULES_PENDING_KINDS.includes(k));
  assert.deepEqual(Object.keys(p).sort(), [...want].sort(), 'requestPower names every kind (but the pending ones)');
  assert.deepEqual(Object.keys(L.REQUEST.power).sort(), [...L.REQUEST.kinds].sort(), 'every kind has a power');
  assert.deepEqual(Object.keys(L.REQUEST.statuses).sort(), [...L.REQUEST.kinds].sort(), 'every kind has its statuses');
  for (const c of ['members', 'groups', 'sessions']) {
    check(`OPERATOR.read.${c}`, list(one(matchBody(c), /hasAnyPower\(resource\.data\.cohortId, \[([^\]]*)\]\)/, `${c} powers`)[1]));
  }
  check('OPERATOR.read.events', [one(matchBody('events'), /hasPower\(resource\.data\.cohortId, '(\w+)'\)/, 'events power')[1]]);
  check('OPERATOR.role', one(fn('isOperator'), /staffHas\('role', '(\w+)'\)/, 'operator role')[1]);
  check('OPERATOR.allCohorts', one(fn('opPowers'), /p\.get\('([^']+)', \[\]\)\)/, 'all cohorts key')[1]);
  for (const c of ['groups', 'requests', 'events']) assert.match(matchBody(c), /allow write: if false;/, `${c}: no client write`);
  // a browser can never write the operator role or its powers
  assert.doesNotMatch(fn('staffShapeOk'), /operator|powers/);
  assert.doesNotMatch(fn('inviteShapeOk'), /operator|powers/);
  // every power the rules name is a real one
  const named = [...RULES.matchAll(/hasA?n?y?Power\([^,]+, \[?([^\])]*)\]?\)/g)].flatMap((m) => list(m[1]));
  for (const k of named) assert.ok(L.OPERATOR.powers.includes(k), `rules name an unknown power ${k}`);
});

test('the next-owner rules carry the same v2 block', () => {
  const blockOf = (s) => s.slice(s.indexOf('// ==================== COHORT SYSTEM v2'), s.indexOf('// ================================== end COHORT SYSTEM v2'));
  assert.ok(blockOf(RAW).length > 1000);
  assert.equal(blockOf(NEXT.replace(/\r\n/g, '\n')), blockOf(RAW.replace(/\r\n/g, '\n')));
});

test('cohort-limits.js -> rules: every entry is checked against the rules or listed as server-only', () => {
  const all = leaves(L);
  const unchecked = all.filter((p) => !seen.has(p) && !SERVER_ONLY.some((r) => r.test(p)));
  assert.deepEqual(unchecked, [], `cohort-limits.js entries with no rules counterpart: ${unchecked.join(', ')}`);
  const stale = SERVER_ONLY.filter((r) => !all.some((p) => r.test(p)));
  assert.deepEqual(stale, [], 'every SERVER_ONLY pattern still names an entry');
});

test('no em or en dash in the v2 files', () => {
  const dash = new RegExp('[\\u2013\\u2014]');
  for (const f of ['../../shared/schemas/cohort-limits.js', '../../shared/schemas/cohort.js', './cohort-v2.rules.test.mjs', './cohort-limits.test.mjs']) {
    assert.doesNotMatch(readFileSync(join(here, f), 'utf8'), dash, f);
  }
  assert.doesNotMatch(RAW, dash, 'firestore.rules');
});

// ---------- the Zod schemas on their own ----------
const now = new Date();
const good = {
  member: { cohortId: 'cohort-2', uid: 'pat', role: 'participant', trackId: 'technical', status: 'OnTrack', groupId: 'grp-a', onboarding: { freeHours: now, slack: null }, tz: 'Asia/Kolkata', availability: ['mon-00:00', 'mon-23:30', 'sun-23:30'], createdAt: now, updatedAt: now },
  group: { cohortId: 'cohort-2', trackId: 'governance', name: 'Group A', status: 'Published', facilitatorUids: ['fac'], memberUids: ['a', 'b'], capacity: 6, visitorCap: 2, schedule: { weekday: 1, startLocal: '18:30', tz: 'Asia/Kolkata', durationMin: 120 }, calendar: { eventId: 'e1', meetLink: 'https://meet.google.com/x', cohost: 'fallback' }, createdAt: now, updatedAt: now },
  session: { cohortId: 'cohort-2', groupId: 'grp-a', number: 1, startsAt: now, durationMin: 120, status: 'Scheduled', version: 1, checkInDeadlineAt: now, createdAt: now, updatedAt: now },
  request: { cohortId: 'cohort-2', kind: 'switchWeek', status: 'Booked', requesterUid: 'pat', payload: { hostSessionId: 's1' }, version: 1, createdAt: now, updatedAt: now },
  event: { cohortId: 'cohort-2', type: 'session.checkIn', actorUid: 'system', objectRef: 'sessions/s-a1', before: null, after: { status: 'Held' }, at: now },
};
const schemas = { member: S.memberDoc, group: S.groupDoc, session: S.sessionDoc, request: S.requestDoc, event: S.eventDoc };

test('Zod: the good documents pass', () => {
  for (const [k, v] of Object.entries(good)) assert.ok(schemas[k].safeParse(v).success, `${k}: ${JSON.stringify(schemas[k].safeParse(v).error?.issues)}`);
  assert.equal(S.memberId('cohort-2', 'pat'), 'cohort-2_pat');
  assert.equal(S.cohortSystem({ name: 'Cohort 2' }), 'v1');
  assert.equal(S.cohortSystem({ system: 'v2' }), 'v2');
  assert.equal(S.cohortSystem({ system: 'v9' }), 'v1');
});

const BAD = [
  ['member', { status: 'Assigned' }, 'a facilitator status on a participant'],
  ['member', { role: 'facilitator', status: 'OnTrack' }, 'a participant status on a facilitator'],
  ['member', { availability: ['mon-24:00'] }, 'hour 24'],
  ['member', { availability: ['mon-19:00', 'mon-19:00'] }, 'a slot twice'],
  ['member', { availability: ['mon-19:15'] }, 'off the half hour'],
  ['member', { availability: [3] }, 'a number'],
  ['member', { tz: 'Mars/Olympus' }, 'a zone Intl does not know'],
  ['member', { email: 'pat@example.com' }, 'an email on the member record'],
  ['member', { onboarding: { 'Bad Key': now } }, 'an onboarding key'],
  ['group', { facilitatorUids: ['a', 'b', 'c'] }, 'three facilitators'],
  ['group', { memberUids: Array.from({ length: 8 }, (_, i) => `m${i}`) }, 'more than capacity + 1'],
  ['group', { schedule: { weekday: 7, startLocal: '18:30', tz: 'Asia/Kolkata', durationMin: 120 } }, 'weekday 7'],
  ['group', { schedule: { weekday: 1, startLocal: '18:15', tz: 'Asia/Kolkata', durationMin: 120 } }, 'a start off the half hour'],
  ['group', { visitorCap: 3 }, 'three visitors'],
  ['session', { status: 'Done' }, 'an unknown status'],
  ['session', { number: 0 }, 'session 0'],
  ['session', { checkIn: { result: 'Held', by: 'fac', at: now, happenedAt: now } }, 'happenedAt with Held'],
  ['session', { checkInDeadlineAt: undefined }, 'no check-in deadline'],
  ['request', { status: 'Approved' }, 'a status of another kind'],
  ['request', { kind: 'refund' }, 'an unknown kind'],
  ['event', { actorUid: 'bad uid!' }, 'an actor that is not a uid'],
  ['event', { objectRef: '../x' }, 'an object ref that is not collection/id'],
];
test('Zod: each broken document fails', () => {
  for (const [k, o, label] of BAD) {
    const d = { ...good[k], ...o };
    for (const [kk, vv] of Object.entries(o)) if (vv === undefined) delete d[kk];
    assert.equal(schemas[k].safeParse(d).success, false, `${k}: ${label}`);
  }
  assert.equal(S.settingsDoc.safeParse({ automations: { 'auto.liveNow': 'Automatic' } }).success, false, 'a Locked automation stored');
  assert.equal(S.settingsDoc.safeParse({ windows: { 'Bad key': 1 } }).success, false, 'a setting key');
  assert.equal(S.cohortConfig.safeParse({ tracks: [{ id: 'technical', name: 'T' }, { id: 'technical', name: 'U' }] }).success, false, 'two tracks with one id');
  assert.equal(S.memberSelfUpdate.safeParse({ status: 'Certified', updatedAt: now }).success, false, 'self update of status');
  assert.ok(S.memberSelfUpdate.safeParse({ availability: ['tue-18:30'], tz: 'Europe/London', updatedAt: now }).success, 'self update');
});
