// G10: the record fields and kinds the stage 2 build agents asked for (shared/schemas/cohort.js and cohort-limits.js).
// Each good document is the shape its writer makes today (T04 jobs.js, T11 import, T15 waitlist.js, T24 attendance.js,
// T25 checkin.js, T26 requests.js, T28 digest, T29 push, G7 groups.js); each broken one must fail.
// Runs alone: node --test test/cohort-schema-extra.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../../shared/schemas/cohort-limits.js';
import * as S from '../../shared/schemas/cohort.js';
import { requestTables, waitlist, feedbackWindow } from '../../shared/logic/index.js';

const now = new Date();
const ok = (schema, doc, label) => {
  const r = schema.safeParse(doc);
  assert.ok(r.success, `${label}: ${JSON.stringify(r.error?.issues)}`);
};
const bad = (schema, doc, label) => assert.equal(schema.safeParse(doc).success, false, label);
const drop = (o, k) => {
  const c = { ...o };
  delete c[k];
  return c;
};

test('cohort: T04 test mode, recipients and dry run; T09 and T08 record fields; old cohorts still pass', () => {
  ok(S.cohortConfig, { name: 'Cohort 2', status: 'open', opensAt: now, form: {} }, 'a v1 cohort');
  const c = {
    system: 'v2',
    testMode: { all: true, 'auto.missedEmail': false },
    testRecipients: ['team@example.org', 'ops@example.org'],
    dryRun: { 'auto.waitlistOffer': true },
    format: 'weekly',
    number: 3,
    duplicatedFrom: 'cohort-2',
    createdBy: 'adminUid',
    homeZone: 'Asia/Kolkata',
    firstWeekStart: '2027-01-04T03:30:00.000Z',
    trackDefaults: { groupMax: 8, maxMissed: 1, reflectionRequired: true },
    settings: {
      windows: {
        'feedback.windowHours': 6,
        'session.weeklyEmail': { days: 2, at: '18:00' },
        'growth.weeklyEmail': { day: 'mon', at: '09:00' },
        'onboard.nudgeDays': [2, 5],
        'cohort.openAt': '2027-01-01T03:30:00.000Z',
      },
    },
  };
  ok(S.cohortConfig, c, 'a v2 cohort with every G10 field');
  ok(S.cohortConfig, { testMode: false }, 'test mode off');
  ok(S.cohortConfig, { firstWeekStart: now }, 'a stamp first week');
  ok(S.cohortConfig, { firstWeekStart: now.getTime() }, 'epoch ms first week (shared/time.js, the T05 sample)');
  bad(S.cohortConfig, { firstWeekStart: -1 }, 'a negative first week');
  bad(S.cohortConfig, { testMode: 'yes' }, 'test mode as a string');
  bad(S.cohortConfig, { testMode: { 'missedEmail': true } }, 'test mode key without auto.');
  bad(S.cohortConfig, { testRecipients: ['not an email'] }, 'a bad recipient');
  bad(S.cohortConfig, { testRecipients: ['a@b.co', 'a@b.co'] }, 'a recipient twice');
  bad(S.cohortConfig, { testRecipients: Array.from({ length: 21 }, (_, i) => `t${i}@b.co`) }, '21 recipients');
  bad(S.cohortConfig, { dryRun: { 'auto.x': 'yes' } }, 'dry run not a boolean');
  bad(S.cohortConfig, { format: 'daily' }, 'an unknown format');
  bad(S.cohortConfig, { homeZone: 'Mars/Olympus' }, 'a zone Intl does not know');
  bad(S.cohortConfig, { firstWeekStart: '2027-01-04 09:00' }, 'a local time with no Z');
  bad(S.cohortConfig, { trackDefaults: { sessionColour: 3 } }, 'an unknown track default');
  bad(S.cohortConfig, { trackDefaults: { groupMax: 99 } }, 'a group of 99');
  bad(S.settingsDoc, { windows: { 'onboard.nudgeDays': Array.from({ length: 11 }, () => 1) } }, 'a list of 11');
  bad(S.settingsDoc, { windows: { 'session.weeklyEmail': { at: '18:00', colour: 'red' } } }, 'an unknown day-time field');
});

const member = { cohortId: 'cohort-2', uid: 'pat', role: 'participant', trackId: 'technical', status: 'Placed', groupId: 'grp-a', createdAt: now, updatedAt: now };
test('members: T26 groupJoinedAt and notHeldForThem, G7 maxGroups and unavailableDates', () => {
  ok(S.memberDoc, { ...member, groupJoinedAt: now, notHeldForThem: [1, 3] }, 'a switched member');
  ok(S.memberDoc, { ...member, groupJoinedAt: null }, 'groupJoinedAt null');
  ok(S.memberDoc, { ...member, role: 'facilitator', status: 'Assigned', maxGroups: 2, unavailableDates: ['2027-02-14'] }, 'a facilitator');
  bad(S.memberDoc, { ...member, notHeldForThem: [1, 1] }, 'a session twice');
  bad(S.memberDoc, { ...member, notHeldForThem: [0] }, 'session 0');
  bad(S.memberDoc, { ...member, unavailableDates: ['14/02/2027'] }, 'a date not YYYY-MM-DD');
  bad(S.memberDoc, { ...member, maxGroups: 0 }, 'zero groups');
  // the member still writes only their free hours and zone
  bad(S.memberSelfUpdate, { notHeldForThem: [1], updatedAt: now }, 'self update of notHeldForThem');
});

test('groups: G7 version; sessions: T25 newDateDueAt', () => {
  const g = { cohortId: 'cohort-2', trackId: 'technical', name: 'Group A', status: 'Suggested', facilitatorUids: ['fac'], memberUids: ['a'], capacity: 8, schedule: { weekday: 2, startLocal: '19:00', tz: 'Asia/Kolkata', durationMin: 120 }, version: 1, createdAt: now, updatedAt: now };
  ok(S.groupDoc, g, 'groups.js suggested group');
  ok(S.groupDoc, drop(g, 'version'), 'an older group with no version');
  bad(S.groupDoc, { ...g, version: -1 }, 'a negative version');
  const s = { cohortId: 'cohort-2', groupId: 'grp-a', number: 2, startsAt: now, durationMin: 120, status: 'NotHeld', version: 1, checkInDeadlineAt: now, createdAt: now, updatedAt: now };
  ok(S.sessionDoc, { ...s, newDateDueAt: now }, 'a Not held session with a due date');
  ok(S.sessionDoc, { ...s, newDateDueAt: null }, 'due date cleared');
  bad(S.sessionDoc, { ...s, newDateDueAt: 'tomorrow' }, 'a due date that is not a time');
});

test('requests: move (T26) and attendanceClaim (T24), statuses equal the shared/logic tables', () => {
  assert.deepEqual(L.REQUEST.statuses.move, requestTables.move.states);
  assert.deepEqual(L.REQUEST.statuses.attendanceClaim, requestTables.attendanceClaim.states);
  const claim = { cohortId: 'cohort-2', kind: 'attendanceClaim', status: 'Submitted', requesterUid: 'pat', memberId: 'cohort-2_pat', payload: { sessionId: 's1', groupId: 'grp-a', number: 2, submittedAt: now }, version: 1, createdAt: now, updatedAt: now };
  ok(S.requestDoc, claim, 'attendance.js claim');
  ok(S.requestDoc, { ...claim, status: 'Escalated', decidedBy: 'adm', decidedAt: now }, 'an escalated claim');
  bad(S.requestDoc, { ...claim, status: 'Booked' }, 'a claim with a switch status');
  const move = { ...claim, kind: 'move', status: 'WaitingForTeam', requesterUid: 'fac', payload: { sessionId: 's1', toStartsAt: now } };
  ok(S.requestDoc, move, 'a facilitator move');
  bad(S.requestDoc, { ...move, status: 'Effective' }, 'a move cannot be Effective');
  assert.equal(L.REQUEST.power.move, 'sessions');
  assert.equal(L.REQUEST.power.attendanceClaim, 'attendance');
  for (const k of L.REQUEST.kinds) assert.ok(L.OPERATOR.powers.includes(L.REQUEST.power[k]), `${k}: a real power`);
});

const entry = { applicationId: 'app123', personId: 'pat', cohortId: 'cohort-2', trackId: 'technical', rank: 1, state: 'Waiting', offeredCount: 0, lastOfferId: null, createdAt: now, updatedAt: now };
test('waitlist: one entry shape for T15 and T11, states equal shared/logic', () => {
  assert.deepEqual(L.WAITLIST.states, waitlist.states);
  ok(S.waitlistEntryDoc, entry, 'waitlist.js addEntriesTx entry');
  ok(S.waitlistEntryDoc, { ...entry, state: 'Offered', lastOfferId: 'cohort-2__app123__waitlist1', offeredCount: 1 }, 'an offered entry');
  assert.equal(S.waitlistEntryPath('cohort-2', 'technical', 'app123'), 'waitlists/cohort-2_technical/entries/app123');
  // T11's flat record today (waitlist/{c}_{uid} with uid) is refused: it must write personId and offeredCount
  bad(S.waitlistEntryDoc, { ...drop(drop(entry, 'personId'), 'offeredCount'), uid: 'pat' }, 'the old T11 shape');
  bad(S.waitlistEntryDoc, { ...entry, rank: 0 }, 'rank 0');
  bad(S.waitlistEntryDoc, { ...entry, state: 'Accepted' }, 'an unknown state');
  ok(S.waitlistListDoc, { cohortId: 'cohort-2', trackId: 'technical', releasedAt: now, pausedAt: null, closedAt: null }, 'the list');
});

test('windows: T24 shapes, states equal shared/logic', () => {
  assert.deepEqual(L.WINDOW.states, feedbackWindow.states);
  const w = { cohortId: 'cohort-2', sessionId: 's1', groupId: 'grp-a', trackId: 'technical', number: 2, state: 'Pending', opensAt: now, closesAt: now, originalClosesAt: now, extendedUntil: null, reopened: false, teamConfirmed: false, closeSeq: 0, version: 1, createdAt: now, updatedAt: now };
  ok(S.windowDoc, w, 'a new window');
  ok(S.windowDoc, { ...w, state: 'Final', openedAt: now, closedAt: now, finalAt: now, voidedAfterFinal: false }, 'a final window');
  ok(S.windowDoc, { state: 'Cancelled', version: 2, updatedAt: now }, 'cancelled before it was made');
  bad(S.windowDoc, { state: 'Open', version: 1, updatedAt: now }, 'an open window with no times');
  bad(S.windowDoc, { ...w, state: 'Done' }, 'an unknown state');
  bad(S.windowDoc, { ...w, version: 0 }, 'version 0');
});

const mark = { cohortId: 'cohort-2', uid: 'pat', memberId: 'cohort-2_pat', number: 2, value: 'Missed', final: false, sessionId: 's1', creditedSessionId: null, source: 'rule', missJudgedAt: now, markFinalAt: now, missedEmailAt: null, version: 1, createdAt: now, updatedAt: now };
test('marks and corrections: T24 shapes', () => {
  assert.equal(S.markIdOf('cohort-2', 'pat', 2), 'cohort-2_pat_2');
  ok(S.markDoc, mark, 'a judged miss');
  ok(S.markDoc, { ...mark, value: 'Attended', final: true, source: 'answer:s1_pat', creditedSessionId: 's1' }, 'credited from an answer');
  ok(S.markDoc, { ...mark, source: 'rule:beforeJoin', value: 'NotHeldForThem' }, 'a rule with a reason');
  bad(S.markDoc, { ...mark, value: 'Present' }, 'an unknown value');
  bad(S.markDoc, { ...mark, source: 'guess' }, 'an unknown source');
  bad(S.markDoc, { ...mark, name: 'Pat' }, 'a name on a mark');
  const c = { cohortId: 'cohort-2', markId: 'cohort-2_pat_2', memberId: 'cohort-2_pat', number: 2, from: 'Missed', to: 'Attended', reason: 'Was on the call, Meet log shows it', by: 'adm', byRole: 'admin', claimId: null, at: now, notified: true };
  ok(S.correctionDoc, c, 'a correction');
  bad(S.correctionDoc, { ...c, reason: 'short' }, 'a reason under 10 characters');
  bad(S.correctionDoc, { ...c, to: 'OpenNow' }, 'a value the team cannot set');
  bad(S.correctionDoc, { ...c, from: 'Attended' }, 'from equals to');
});

test('checkins: T25 history record', () => {
  const entryIn = { result: 'NotHeld', by: 'fac', at: now, role: 'facilitator', fromStatus: 'Ended', toStatus: 'NotHeld', prevCurrent: null, prevConflict: false, added: ['notHeldNoDate'] };
  const d = { cohortId: 'cohort-2', groupId: 'grp-a', history: [entryIn], current: { result: 'NotHeld', by: 'fac', at: now }, conflict: false, decidedByTeam: false, notHeldSince: now, newDateDueAt: now, movedTo: null, sent: { 'checkin.ask:s1:1': now }, updatedAt: now };
  ok(S.checkinLogDoc, d, 'a Not held log');
  bad(S.checkinLogDoc, { ...d, history: [{ ...entryIn, result: 'Maybe' }] }, 'an unknown result');
  bad(S.checkinLogDoc, { ...d, history: [{ ...entryIn, role: 'participant' }] }, 'a participant check-in');
  bad(S.checkinLogDoc, { ...d, history: Array.from({ length: 51 }, () => entryIn) }, '51 entries');
});

test('digests: T28 nameless digest', () => {
  const d = { cohortId: 'cohort-2', groupId: 'grp-a', weekKey: '2027-W05', sessionIds: ['s1'], sessionNumbers: [2], state: 'Sent', answerCount: 6, scores: { value: 8.5, facilitation: null }, quotes: ['Loved the debate'], sentAt: now, updatedAt: now };
  ok(S.digestDoc, d, 'a sent digest');
  ok(S.digestDoc, { cohortId: 'cohort-2', groupId: 'grp-a', sessionIds: ['s1'], state: 'RolledOver', answerCount: 2, updatedAt: now }, 'rolled over');
  bad(S.digestDoc, { ...d, uids: ['pat'] }, 'uids on a digest');
  bad(S.digestDoc, { ...d, weekKey: '2027-W60' }, 'week 60');
  bad(S.digestDoc, { ...d, state: 'Draft' }, 'an unknown state');
});

test('approvals: T04 job item, T24 item, T08 preview', () => {
  const t04 = { kind: 'waitlist.expire', cohortId: 'cohort-2', trackId: null, subject: 'offers/o1', job: 'waitlist.expire', key: 'k1', version: 1, data: null, prepared: { count: 3 }, powerNeeded: 'people', state: 'Waiting', askAgainAt: null, createdAt: now, updatedAt: now };
  ok(S.approvalDoc, t04, 'jobs.js askFirst');
  const t24 = { cohortId: 'cohort-2', kind: 'missedEmail', subject: { markId: 'cohort-2_pat_2', uid: 'pat' }, payload: { to: 'pat' }, state: 'Waiting', powerNeeded: 'attendance', version: 1, askAgainAt: null, lockedBy: null, lockedAt: null, createdAt: now, updatedAt: now };
  ok(S.approvalDoc, t24, 'attendance.js item');
  ok(S.approvalDoc, { ...t24, state: 'NotNow', askAgainAt: now, preview: { title: 'Send the missed email?', text: 'Pat missed session 2' }, href: '/admin-v2/people?id=pat' }, 'snoozed with a preview');
  ok(S.approvalDoc, { state: 'Done', cohortId: 'cohort-2', kind: 'removal', decidedBy: 'adm', decidedAt: now, updatedAt: now }, 'a merge-written Done');
  bad(S.approvalDoc, { ...t24, state: 'NotNow' }, 'Not now with no ask again time');
  bad(S.approvalDoc, { ...t24, state: 'Open' }, 'an unknown state');
  bad(S.approvalDoc, { ...t24, powerNeeded: 'everything' }, 'an unknown power');
  bad(S.approvalDoc, { ...t24, href: 'https://evil.example/x' }, 'an outside link');
  bad(S.approvalDoc, { ...t24, href: '//evil.example/x' }, 'a protocol-relative link');
  bad(S.approvalDoc, { ...t24, kind: 'Bad Kind' }, 'a kind with a space');
});

test('push devices: T29 registerPushDevice', () => {
  const d = { uid: 'pat', token: 'fGx1:APA91b-abc_DEF.123', platform: 'android', standalone: true, appVersion: '2.11.0', failures: 0, lastSeenAt: now, createdAt: now, updatedAt: now };
  ok(S.pushDeviceDoc, d, 'a phone');
  ok(S.pushDeviceDoc, { ...d, appVersion: null, platform: 'desktop' }, 'a desktop with no version');
  bad(S.pushDeviceDoc, { ...d, platform: 'windows' }, 'an unknown platform');
  bad(S.pushDeviceDoc, { ...d, token: '' }, 'an empty token');
  bad(S.pushDeviceDoc, { ...d, token: 'a b' }, 'a token with a space');
  bad(S.pushDeviceDoc, { ...d, failures: 11 }, 'over the failure limit');
  assert.ok(S.isDeviceId('a'.repeat(64)));
  assert.equal(S.isDeviceId('../x'), false);
});

test('limits stay sane', () => {
  assert.ok(L.MARK.correctTo.every((v) => L.MARK.values.includes(v)));
  assert.ok(L.CORRECTION.reason.min < L.CORRECTION.reason.max);
  assert.ok(L.COHORT_V2.maxSettingList >= 1 && L.COHORT_V2.maxTestRecipients <= 50);
  for (const k of L.COHORT_V2.trackDefaultKeys) assert.equal(L.COHORT_V2.keys.includes(k), false, `${k} is a track number, not a record field`);
  for (const [name, o] of Object.entries({ WAITLIST: L.WAITLIST, WINDOW: L.WINDOW, MARK: L.MARK, CORRECTION: L.CORRECTION, CHECKIN: L.CHECKIN, DIGEST: L.DIGEST, APPROVAL: L.APPROVAL, PUSH_DEVICE: L.PUSH_DEVICE })) {
    assert.ok(o.required.every((k) => o.keys.includes(k)), `${name}: required is a part of keys`);
    assert.equal(new Set(o.keys).size, o.keys.length, `${name}: no key twice`);
  }
  for (const o of [L.MEMBER, L.SESSION, L.GROUP, L.REQUEST]) assert.ok(o.required.every((k) => o.keys.includes(k)));
  // every schema field is in its keys list and back
  const pairs = [
    [S.waitlistEntryDoc, L.WAITLIST.keys],
    [S.waitlistListDoc, L.WAITLIST.listKeys],
    [S.markDoc, L.MARK.keys],
    [S.correctionDoc, L.CORRECTION.keys],
    [S.checkinLogDoc, L.CHECKIN.keys],
    [S.digestDoc, L.DIGEST.keys],
    [S.pushDeviceDoc, L.PUSH_DEVICE.keys],
    [S.memberDoc, L.MEMBER.keys],
    [S.sessionDoc, L.SESSION.keys],
    [S.groupDoc, L.GROUP.keys],
  ];
  const shapeOf = (s) => s.shape ?? s._def?.schema?.shape ?? s.def?.in?.shape ?? s.in?.shape;
  for (const [schema, keys] of pairs) {
    const shape = shapeOf(schema);
    assert.ok(shape, 'a schema with a shape');
    assert.deepEqual(Object.keys(shape).sort(), [...keys].sort());
  }
});

test('no em or en dash in the G10 files', () => {
  const dash = new RegExp('[\\u2013\\u2014]');
  for (const f of ['../../shared/schemas/cohort.js', '../../shared/schemas/cohort-limits.js', './cohort-schema-extra.test.mjs', '../../shared/schemas/INTEGRATION-G10.md']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), dash, f);
  }
});
