// Cohort system v2 (2.11, stage 1): the rules for cohorts' v2 config, members, groups, sessions, requests, events and
// the operator grant (staff role 'operator' with powers). Emulator only (demo- project). From the repo root:
//   npm run test:rules
// Design: mockups/cohort-admin/LOGIC.md sections 1, 2, 4 and 7; the numbers are shared/schemas/cohort-limits.js.

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, serverTimestamp, Timestamp,
} from 'firebase/firestore';
import * as S from '../../shared/schemas/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const C2 = 'cohort-2';
const C3 = 'cohort-3';
const OLD = 'cohort-old';

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const ts = (ms) => Timestamp.fromMillis(Date.now() + ms);
// free half hours as shared/time.js slotId() writes them: 'mon-00:00' to 'sun-23:30', 336 in a week
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const pad = (n) => String(n).padStart(2, '0');
const slots = (n) => Array.from({ length: n }, (_, i) => `${DAYS[Math.floor(i / 48) % 7]}-${pad(Math.floor((i % 48) / 2))}:${pad((i % 2) * 30)}${i >= 336 ? 'x' : ''}`);
const staff = (role, email, extra = {}) => ({ role, canShortlist: false, email, addedBy: 'boss', at: Timestamp.now(), ...extra });
const op = (powers) => staff('operator', 'x@example.com', { powers });
const member = (cohortId, uid, o = {}) => ({ cohortId, uid, role: 'participant', trackId: 'technical', status: 'OnTrack', groupId: null,
  tz: 'Asia/Kolkata', availability: slots(3), createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...o });
const group = (cohortId, facs, mems, o = {}) => ({ cohortId, trackId: 'technical', name: 'Group A', status: 'Running', facilitatorUids: facs,
  memberUids: mems, capacity: 8, createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...o });
const session = (cohortId, groupId, o = {}) => ({ cohortId, groupId, number: 1, startsAt: ts(-3 * HOUR), durationMin: 120, status: 'Ended',
  version: 1, checkInDeadlineAt: ts(DAY), createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...o });
const request = (cohortId, kind, requesterUid, status) => ({ cohortId, kind, status, requesterUid, payload: {}, version: 1,
  createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
const event = (cohortId, actorUid) => ({ cohortId, type: 'session.checkIn', actorUid, objectRef: 'sessions/s-a1', before: null, after: {}, at: Timestamp.now() });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const put = (p, d) => setDoc(doc(db, ...p.split('/')), d);
    // today's cohort-2 shape (admin-settings.body.html): no v2 field, so it runs on v1
    await put(`cohorts/${C2}`, { name: 'Cohort 2', status: 'open', opensAt: ts(-DAY), closesAt: ts(30 * DAY), startDate: '2026-12-15', updatedAt: Timestamp.now() });
    await put(`cohorts/${C3}`, { name: 'Cohort 3', status: 'planning', system: 'v2' });
    await put(`cohorts/${OLD}`, { name: 'Old', status: 'archived', system: 'v2', accessEndsAt: ts(-DAY) });
    await put('staff/boss', staff('admin', 'boss@example.com'));
    await put('staff/rev', staff('reviewer', 'rev@example.com'));
    await put('staff/op2', op({ [C2]: ['sessions', 'people', 'groups'] }));          // Cohort 2 only
    await put('staff/opSes', op({ [C2]: ['sessions'] }));
    await put('staff/opAud2', op({ [C2]: ['auditRead'] }));
    await put('staff/opAll', op({ '*': ['groups', 'auditRead'] }));                    // all cohorts
    await put('staff/opOld', op({ [OLD]: ['sessions', 'people', 'groups', 'auditRead'] }));
    await put('staff/opNone', op({ [C2]: [] }));
    await put('staff/opBad', op('sessions'));                                         // a malformed powers field
    await put('groups/grp-a', group(C2, ['fac'], ['pat']));
    await put('groups/grp-b', group(C2, ['fac2'], ['pat2']));
    await put('groups/grp-c3', group(C3, ['fac3'], ['pat3']));
    await put('groups/grp-old', group(OLD, ['facO'], ['patO']));
    await put(`members/${C2}_pat`, member(C2, 'pat', { groupId: 'grp-a' }));
    await put(`members/${C2}_pat2`, member(C2, 'pat2', { groupId: 'grp-b' }));
    await put(`members/${C2}_fac`, member(C2, 'fac', { role: 'facilitator', status: 'Active', groupId: 'grp-a' }));
    await put(`members/${C2}_gone`, member(C2, 'gone', { status: 'Withdrew' }));
    await put(`members/${C3}_pat3`, member(C3, 'pat3', { groupId: 'grp-c3' }));
    await put(`members/${OLD}_patO`, member(OLD, 'patO', { groupId: 'grp-old' }));
    await put('sessions/s-a1', session(C2, 'grp-a', { substituteUids: ['sub'], visitorUids: ['vis'] }));
    await put('sessions/s-a2', session(C2, 'grp-a', { number: 2, startsAt: ts(2 * DAY), status: 'Scheduled', checkInDeadlineAt: ts(3 * DAY) }));
    await put('sessions/s-late', session(C2, 'grp-a', { number: 3, startsAt: ts(-3 * DAY), status: 'Unconfirmed', checkInDeadlineAt: ts(-HOUR) }));
    await put('sessions/s-live', session(C2, 'grp-a', { number: 4, startsAt: ts(-110 * MIN), status: 'Live' }));
    await put('sessions/s-early', session(C2, 'grp-a', { number: 5, startsAt: ts(-30 * MIN), status: 'Live' }));
    await put('sessions/s-cancel', session(C2, 'grp-a', { number: 6, status: 'Cancelled' }));
    await put('sessions/s-b1', session(C2, 'grp-b'));
    await put('sessions/s-c3', session(C3, 'grp-c3'));
    await put('sessions/s-old', session(OLD, 'grp-old'));
    await put('requests/r1', request(C2, 'switchGroup', 'pat', 'Submitted'));
    await put('requests/r2', request(C2, 'substitute', 'fac', 'Open'));
    await put('requests/r3', request(C3, 'switchGroup', 'pat3', 'Submitted'));
    await put('events/e1', event(C2, 'op2'));
    await put('events/e2', event(C2, 'system'));
    await put('events/e3', event(C3, 'system'));
  });
});

const as = (uid, verified = true, extra = {}) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: verified, ...extra }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const read = (db, p) => getDoc(doc(db, ...p.split('/')));
const checkIn = (db, id, c = {}, extra = {}) => updateDoc(doc(db, 'sessions', id), {
  checkIn: { result: 'Held', at: serverTimestamp(), ...c }, updatedAt: serverTimestamp(), ...extra });
// the writer's uid goes in checkIn.by; as() does not expose it, so pass it
const ci = (uid, id, c = {}, extra = {}) => checkIn(as(uid), id, { by: uid, ...c }, extra);

// ---------- cohorts: the v2 config ----------
const TRACK = { id: 'technical', name: 'Technical AI Safety', description: 'Six weeks', active: true, overrides: { groupMax: 8 } };
const CONFIG = {
  system: 'v2', tracks: [TRACK, { id: 'governance', name: 'AI Governance', overrides: { groupMax: 6 } }], sessionLengthMin: 120, sessionCount: 6,
  settings: { windows: { 'feedback.windowHours': 6, 'checkin.deadlineHours': 24 }, automations: { 'auto.decisionEmails': 'AskFirst', 'auto.facilitatorTraining': 'Off', 'auto.switchWithSpace': 'Automatic' } },
};
const cfg = (db, o, id = C2) => setDoc(doc(db, 'cohorts', id), o, { merge: true });

describe('cohorts: v2 config', () => {
  test("today's cohort-2 document still saves (no v2 field: v1); its window fields are server only", async () => {
    await ok(cfg(as('boss'), { name: 'Cohort 2', updatedAt: serverTimestamp() }));
    await ok(read(as('pat'), `cohorts/${C2}`));
    const d = (await read(as('boss'), `cohorts/${C2}`)).data();
    if (S.cohortSystem(d) !== 'v1') throw new Error('a cohort with no system field runs on v1');
    if (!S.cohortConfig.safeParse(d).success) throw new Error('Zod accepts the cohort-2 shape');
  });
  test('an admin saves the full v2 config; Zod agrees', async () => {
    await ok(cfg(as('boss'), CONFIG));
    if (!S.cohortConfig.safeParse(CONFIG).success) throw new Error('Zod accepts CONFIG');
  });
  test('the heaviest config (4 full tracks, 100 settings each, a 60 question form) fits the expression budget', async () => {
    const tracks = Array.from({ length: S.COHORT_V2.maxTracks }, (_, i) => ({ ...TRACK, id: `t${i}`, description: 'd'.repeat(500), overrides: Object.fromEntries(Array.from({ length: 30 }, (_, k) => [`k${k}`, k])) }));
    const windows = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`w.k${String.fromCharCode(97 + (i % 26))}${i}`, i]));
    const automations = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`auto.k${i}`, S.COHORT_V2.modes[i % 3]]));
    const form = { version: 1, sections: [{ id: 's1', title: 'All' }], questions: Array.from({ length: 60 }, (_, i) => ({ id: `q${i + 1}`, label: 'Q', type: 'long' })), publishedAt: serverTimestamp(), publishedBy: 'boss' };
    await ok(cfg(as('boss'), { ...CONFIG, tracks, settings: { windows, automations }, form }));
  });
  const BAD = {
    'system v3': { system: 'v3' },
    'system not a string': { system: 2 },
    'session length 45 (not a half hour step)': { sessionLengthMin: 45 },
    'session length 510': { sessionLengthMin: 510 },
    'session length 0': { sessionLengthMin: 0 },
    'session length 120.5': { sessionLengthMin: 120.5 },
    'session count 0': { sessionCount: 0 },
    'session count 21': { sessionCount: 21 },
    '5 tracks': { tracks: Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, name: 'T' })) },
    'tracks not a list': { tracks: { technical: TRACK } },
    'a track id in capitals': { tracks: [{ ...TRACK, id: 'Technical' }] },
    'a track with no name': { tracks: [{ id: 'technical' }] },
    'a track with no id': { tracks: [{ name: 'Technical' }] },
    'a track name of 81': { tracks: [{ ...TRACK, name: 'n'.repeat(81) }] },
    'a track description of 501': { tracks: [{ ...TRACK, description: 'd'.repeat(501) }] },
    'a track with an unknown key': { tracks: [{ ...TRACK, capacity: 9 }] },
    'a track active as a string': { tracks: [{ ...TRACK, active: 'yes' }] },
    'the fourth track broken': { tracks: [...Array.from({ length: 3 }, (_, i) => ({ id: `t${i}`, name: 'T' })), { id: 'BAD', name: 'T' }] },
    'settings with an unknown key': { settings: { emails: {} } },
    'a mode that does not exist': { settings: { automations: { 'auto.digest': 'Maybe' } } },
    'a Locked automation stored (even Automatic)': { settings: { automations: { 'auto.feedbackOpen': 'Automatic' } } },
    'a Locked automation turned Off': { settings: { automations: { 'auto.eligibility': 'Off' } } },
    '101 windows': { settings: { windows: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`w.k${i}`, 1])) } },
  };
  for (const [label, o] of Object.entries(BAD)) {
    test(`refused, rules and Zod: ${label}`, async () => {
      await no(cfg(as('boss'), o));
      if (S.cohortConfig.safeParse(o).success) throw new Error(`Zod accepts ${label}`);
    });
  }
  // the applications switch (plan sections 6 and 10): only the server opens, closes or dates applications
  test("an admin's direct write of the status or a window field is refused, in either spelling, on update and create", async () => {
    const values = { status: 'Applications open', openAt: ts(-DAY), closeAt: ts(DAY), firstWeekStart: ts(9 * DAY), opensAt: ts(-DAY), closesAt: ts(DAY), startDate: '2027-01-04', applicationsUndo: { status: 'Planning' } };
    for (const [k, v] of Object.entries(values)) {
      await no(cfg(as('boss'), { [k]: v }));
      await no(cfg(as('boss'), { [k]: v }, C3));
      await no(setDoc(doc(as('boss'), 'cohorts', 'cohort-made'), { name: 'Made', status: 'Planning', [k]: k === 'status' ? 'open' : v }));
    }
    await no(updateDoc(doc(as('boss'), 'cohorts', C2), { status: 'closed' }));
    await no(updateDoc(doc(as('boss'), 'cohorts', C2), { closesAt: ts(-1000) }));
    // a new cohort starts in Planning (as Admin, Cohorts writes it), or with no status at all
    await ok(setDoc(doc(as('boss'), 'cohorts', 'cohort-made'), { name: 'Made', status: 'Planning', system: 'v2' }));
    await ok(setDoc(doc(as('boss'), 'cohorts', 'cohort-made2'), { name: 'Made 2' }));
    // the rest of the record still saves, and the stored window stays as it is
    await ok(cfg(as('boss'), { name: 'Cohort 2 renamed', sessionCount: 6 }));
  });
  test('the applications lock (settings/applications) is server only: admins read it, nobody writes it', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'settings', 'applications'), { windows: {} }));
    await ok(read(as('boss'), 'settings/applications'));
    await no(setDoc(doc(as('boss'), 'settings', 'applications'), { windows: {} }));
    await no(updateDoc(doc(as('boss'), 'settings', 'applications'), { windows: { [C3]: { name: 'X', openAt: 1, closeAt: 2 } } }));
    await no(deleteDoc(doc(as('boss'), 'settings', 'applications')));
    for (const who of ['op2', 'pat']) await no(read(as(who), 'settings/applications'));
  });
  test('nobody but an admin writes cohort config: operators with settings or automations, reviewers, facilitators', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'staff', 'opSet'), op({ [C2]: ['settings', 'automations'] })));
    for (const who of ['opSet', 'op2', 'rev', 'fac', 'pat']) await no(cfg(as(who), { sessionCount: 6 }));
    await no(cfg(anon(), { sessionCount: 6 }));
  });
});

// ---------- members ----------
describe('members', () => {
  test('the member reads their own record, never another', async () => {
    await ok(read(as('pat'), `members/${C2}_pat`));
    await no(read(as('pat'), `members/${C2}_pat2`));
    await ok(getDocs(query(collection(as('pat'), 'members'), where('uid', '==', 'pat'))));
    await no(getDocs(query(collection(as('pat'), 'members'), where('cohortId', '==', C2))));
  });
  test("a facilitator reads the members of their own group only (no email on the record)", async () => {
    await ok(read(as('fac'), `members/${C2}_pat`));
    await no(read(as('fac'), `members/${C2}_pat2`));
    await ok(read(as('fac2'), `members/${C2}_pat2`));
    await no(read(as('fac'), `members/${C3}_pat3`));
    await ok(getDocs(query(collection(as('fac'), 'members'), where('groupId', '==', 'grp-a'))));
    await no(getDocs(query(collection(as('fac'), 'members'), where('groupId', '==', 'grp-b'))));
    await no(getDocs(query(collection(as('fac'), 'members'), where('cohortId', '==', C2))));
    if (S.MEMBER.keys.some((k) => /mail|phone/i.test(k))) throw new Error('the member record holds no contact detail');
  });
  test('operators: people or groups in that cohort; Cohort 2 only never reads Cohort 3', async () => {
    await ok(read(as('op2'), `members/${C2}_pat`));
    await ok(getDocs(query(collection(as('op2'), 'members'), where('cohortId', '==', C2))));
    await no(read(as('op2'), `members/${C3}_pat3`));
    await no(getDocs(query(collection(as('op2'), 'members'), where('cohortId', '==', C3))));
    await ok(read(as('opAll'), `members/${C3}_pat3`));             // '*' with groups
    await no(read(as('opSes'), `members/${C2}_pat`));              // sessions is not enough
    await no(read(as('opAud2'), `members/${C2}_pat`));
    await no(read(as('opNone'), `members/${C2}_pat`));
    await no(read(as('opOld'), `members/${OLD}_patO`));            // the cohort's access has ended
    await no(read(as('op2', false), `members/${C2}_pat`));         // unverified email
    await ok(read(as('boss'), `members/${C3}_pat3`));
    await no(read(as('rev'), `members/${C2}_pat`));
    await no(read(anon(), `members/${C2}_pat`));
  });
  const self = (uid, o, id = `${C2}_${uid}`) => updateDoc(doc(as(uid), 'members', id), { updatedAt: serverTimestamp(), ...o });
  test('the member saves their own free hours and zone', async () => {
    await ok(self('pat', { availability: ['mon-19:00', 'mon-19:30', 'sun-23:30'], tz: 'Europe/London' }));
    await ok(self('pat', { availability: slots(336) }));
    await ok(self('pat', { tz: 'America/Argentina/Buenos_Aires' }));
  });
  const SELF_BAD = {
    'status': { status: 'Certified' },
    'groupId': { groupId: 'grp-b' },
    'trackId': { trackId: 'governance' },
    'role': { role: 'facilitator' },
    'onboarding': { onboarding: { slack: serverTimestamp() } },
    '337 slots': { availability: slots(337) },
    'a slot twice': { availability: ['mon-19:00', 'mon-19:00'] },
    'availability as a map': { availability: { mon: ['19:00'] } },
    'a zone with spaces': { tz: 'Asia/ Kolkata' },
    'a zone of 65': { tz: 'A'.repeat(65) },
  };
  for (const [label, o] of Object.entries(SELF_BAD)) {
    test(`the member may not write: ${label}`, async () => { await no(self('pat', o)); });
  }
  test('the member write needs the server time, a verified email, their own open record', async () => {
    await no(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { availability: ['mon-19:00'], updatedAt: Timestamp.fromMillis(0) }));
    await no(updateDoc(doc(as('pat', false), 'members', `${C2}_pat`), { availability: ['mon-19:00'], updatedAt: serverTimestamp() }));
    await no(updateDoc(doc(as('pat'), 'members', `${C2}_pat2`), { availability: ['mon-19:00'], updatedAt: serverTimestamp() }));
    await no(self('gone', { availability: ['mon-19:00'] }));                 // Withdrew: closed
    await no(updateDoc(doc(as('fac'), 'members', `${C2}_pat`), { availability: ['mon-19:00'], updatedAt: serverTimestamp() }));
  });
  test('nobody creates or deletes a member from a browser, admins included', async () => {
    await no(setDoc(doc(as('pat'), 'members', `${C2}_new`), member(C2, 'pat')));
    await no(setDoc(doc(as('boss'), 'members', `${C2}_new`), member(C2, 'new')));
    await no(setDoc(doc(as('op2'), 'members', `${C2}_new`), member(C2, 'new')));
    await no(deleteDoc(doc(as('pat'), 'members', `${C2}_pat`)));
    await no(deleteDoc(doc(as('boss'), 'members', `${C2}_pat`)));
    await no(updateDoc(doc(as('boss'), 'members', `${C2}_pat`), { status: 'Removed' }));
  });
});

// ---------- groups ----------
describe('groups', () => {
  test('members and facilitators read their own group only', async () => {
    await ok(read(as('pat'), 'groups/grp-a'));
    await no(read(as('pat'), 'groups/grp-b'));
    await ok(read(as('fac'), 'groups/grp-a'));
    await no(read(as('fac'), 'groups/grp-b'));
    await ok(getDocs(query(collection(as('pat'), 'groups'), where('memberUids', 'array-contains', 'pat'))));
    await ok(getDocs(query(collection(as('fac'), 'groups'), where('facilitatorUids', 'array-contains', 'fac'))));
    await no(getDocs(query(collection(as('pat'), 'groups'), where('cohortId', '==', C2))));
  });
  test('operators by power and cohort', async () => {
    await ok(read(as('op2'), 'groups/grp-b'));
    await ok(read(as('opSes'), 'groups/grp-a'));
    await no(read(as('op2'), 'groups/grp-c3'));
    await ok(read(as('opAll'), 'groups/grp-c3'));
    await no(read(as('opAud2'), 'groups/grp-a'));
    await no(read(as('opOld'), 'groups/grp-old'));
    await no(read(as('opBad'), 'groups/grp-a'));
    await ok(read(as('boss'), 'groups/grp-c3'));
    await no(read(as('rev'), 'groups/grp-a'));
  });
  test('no browser writes a group', async () => {
    for (const who of ['boss', 'op2', 'fac', 'pat']) {
      await no(updateDoc(doc(as(who), 'groups', 'grp-a'), { memberUids: ['pat', 'pat2'] }));
      await no(setDoc(doc(as(who), 'groups', 'grp-new'), group(C2, [who], [])));
      await no(deleteDoc(doc(as(who), 'groups', 'grp-a')));
    }
  });
});

// ---------- sessions ----------
describe('sessions: reads', () => {
  test('members, facilitators, substitutes and booked visitors of the group', async () => {
    for (const who of ['pat', 'fac', 'sub', 'vis']) await ok(read(as(who), 'sessions/s-a1'));
    await no(read(as('pat'), 'sessions/s-b1'));
    await no(read(as('fac'), 'sessions/s-b1'));
    await no(read(as('sub'), 'sessions/s-a2'));
    await no(read(as('pat2'), 'sessions/s-a1'));
    await ok(getDocs(query(collection(as('pat'), 'sessions'), where('groupId', '==', 'grp-a'))));
    await ok(getDocs(query(collection(as('fac'), 'sessions'), where('groupId', '==', 'grp-a'))));
    await no(getDocs(query(collection(as('pat'), 'sessions'), where('groupId', '==', 'grp-b'))));
    await no(getDocs(query(collection(as('pat'), 'sessions'), where('cohortId', '==', C2))));
  });
  test('operators by power and cohort', async () => {
    await ok(read(as('opSes'), 'sessions/s-b1'));
    await ok(getDocs(query(collection(as('op2'), 'sessions'), where('cohortId', '==', C2))));
    await no(read(as('op2'), 'sessions/s-c3'));
    await no(getDocs(query(collection(as('op2'), 'sessions'), where('cohortId', '==', C3))));
    await ok(read(as('opAll'), 'sessions/s-c3'));
    await no(read(as('opAud2'), 'sessions/s-a1'));
    await no(read(as('opOld'), 'sessions/s-old'));
    await ok(read(as('boss'), 'sessions/s-c3'));
    await no(read(anon(), 'sessions/s-a1'));
  });
});

describe('sessions: check-in', () => {
  test('a facilitator of the group checks in: Held, NotHeld, Moved with the real time, and changes it before the deadline', async () => {
    await ok(ci('fac', 's-a1'));
    await ok(ci('fac', 's-a1', { result: 'NotHeld' }));
    await no(ci('fac', 's-a1', { result: 'NotHeld', note: 'Nobody came' }));   // RULES-ATTACK R4: no note on a session
    await ok(ci('fac', 's-a1', { result: 'Moved', happenedAt: ts(-2 * HOUR) }));
    if (!S.checkInDoc.safeParse({ result: 'Moved', by: 'fac', at: new Date(), happenedAt: new Date() }).success) throw new Error('Zod: Moved check-in');
  });
  test('a substitute of that session checks in; from 15 minutes before the end of a Live session', async () => {
    await ok(ci('sub', 's-a1'));
    await ok(ci('fac', 's-live'));
    await no(ci('fac', 's-early'));                                // 30 minutes into 2 hours
  });
  test('refused: future, Cancelled, past the deadline (for a facilitator), other groups, participants, visitors', async () => {
    await no(ci('fac', 's-a2'));
    await no(ci('fac', 's-cancel'));
    await no(ci('fac', 's-late'));
    await no(ci('fac', 's-late', { note: 'late but true' }));
    await no(ci('fac2', 's-a1'));
    await no(ci('fac', 's-b1'));
    await no(ci('pat', 's-a1'));
    await no(ci('vis', 's-a1'));
    await no(ci('sub', 's-a2'));
    await no(checkIn(as('fac', false), 's-a1', { by: 'fac' }));
  });
  const SHAPE_BAD = {
    'someone else as the writer': [{ by: 'fac2' }],
    'a typed time': [{ at: Timestamp.fromMillis(Date.now()) }],
    'a result that does not exist': [{ result: 'Done' }],
    'happenedAt with Held': [{ happenedAt: ts(-HOUR) }],
    'happenedAt not a time': [{ result: 'Moved', happenedAt: 'yesterday' }],
    'a note of 501': [{ note: 'n'.repeat(501) }],
    'an unknown key': [{ ledBy: 'fac' }],
    'with the status too': [{}, { status: 'Held' }],
    'with the substitutes too': [{}, { substituteUids: ['fac', 'friend'] }],
    'with the deadline moved': [{}, { checkInDeadlineAt: ts(30 * DAY) }],
    'with a typed updatedAt': [{}, { updatedAt: Timestamp.fromMillis(0) }],
  };
  for (const [label, [c, extra]] of Object.entries(SHAPE_BAD)) {
    test(`check-in refused: ${label}`, async () => { await no(ci('fac', 's-a1', c, extra)); });
  }
  test('check-in with no result is refused', async () => {
    await no(updateDoc(doc(as('fac'), 'sessions', 's-a1'), { checkIn: { by: 'fac', at: serverTimestamp() }, updatedAt: serverTimestamp() }));
  });
  test('the team (sessions power, that cohort) checks in any time, never with a note on the session (RULES-ATTACK R4)', async () => {
    await ok(ci('op2', 's-late'));
    await ok(ci('opSes', 's-a1'));
    await ok(ci('boss', 's-late'));
    await no(ci('op2', 's-late', { note: 'Facilitator told us by phone' }));   // a note goes through the checkin callable
    await no(ci('opSes', 's-a1', { note: 'On behalf' }));
    await no(ci('boss', 's-late', { note: 'Admin fix' }));
  });
  test('operator scope: Cohort 2 only never writes Cohort 3; no sessions power, no access left, malformed powers', async () => {
    await no(ci('op2', 's-c3'));
    await no(ci('opAll', 's-c3'));
    await no(ci('opAud2', 's-a1'));
    await no(ci('opOld', 's-old'));
    await no(ci('opBad', 's-a1'));
    await no(ci('opNone', 's-a1'));
    await no(ci('rev', 's-a1'));
  });
  test('nobody creates or deletes a session from a browser', async () => {
    for (const who of ['boss', 'op2', 'fac']) {
      await no(setDoc(doc(as(who), 'sessions', 's-new'), session(C2, 'grp-a')));
      await no(deleteDoc(doc(as(who), 'sessions', 's-a1')));
      await no(updateDoc(doc(as(who), 'sessions', 's-a1'), { startsAt: ts(DAY), updatedAt: serverTimestamp() }));
    }
  });
});

// ---------- requests ----------
describe('requests', () => {
  test('the requester reads their own; others do not', async () => {
    await ok(read(as('pat'), 'requests/r1'));
    await ok(read(as('fac'), 'requests/r2'));
    await no(read(as('pat2'), 'requests/r1'));
    await no(read(as('fac'), 'requests/r1'));
    await ok(getDocs(query(collection(as('pat'), 'requests'), where('requesterUid', '==', 'pat'))));
    await no(getDocs(query(collection(as('pat'), 'requests'), where('cohortId', '==', C2))));
  });
  test('operators read the kinds their power decides, in their cohort only', async () => {
    await ok(read(as('op2'), 'requests/r1'));                      // switchGroup: groups
    await ok(read(as('op2'), 'requests/r2'));                      // substitute: sessions
    await no(read(as('opSes'), 'requests/r1'));
    await ok(read(as('opSes'), 'requests/r2'));
    await no(read(as('op2'), 'requests/r3'));
    await ok(read(as('opAll'), 'requests/r3'));
    await no(read(as('opAud2'), 'requests/r1'));
    await ok(read(as('boss'), 'requests/r3'));
  });
  test('every request is made and decided by the server: no browser writes one', async () => {
    await no(setDoc(doc(as('pat'), 'requests', 'r-new'), request(C2, 'switchWeek', 'pat', 'Booked')));
    await no(addDoc(collection(as('pat'), 'requests'), request(C2, 'switchWeek', 'pat', 'Booked')));
    await no(updateDoc(doc(as('pat'), 'requests', 'r1'), { status: 'Withdrawn' }));
    await no(updateDoc(doc(as('op2'), 'requests', 'r1'), { status: 'Approved' }));
    await no(updateDoc(doc(as('boss'), 'requests', 'r1'), { status: 'Approved' }));
    await no(deleteDoc(doc(as('boss'), 'requests', 'r1')));
  });
});

// ---------- events ----------
describe('events: the audit log', () => {
  test('admins read all; operators with auditRead their cohort; any operator their own actions', async () => {
    await ok(read(as('boss'), 'events/e3'));
    await ok(read(as('op2'), 'events/e1'));                        // own action
    await no(read(as('op2'), 'events/e2'));
    await ok(read(as('opAud2'), 'events/e2'));
    await no(read(as('opAud2'), 'events/e3'));
    await ok(read(as('opAll'), 'events/e3'));
    await no(read(as('opOld'), 'events/e2'));
    await ok(getDocs(query(collection(as('opAud2'), 'events'), where('cohortId', '==', C2))));
    // own actions: the list names the cohort too, so the rules can check its access has not ended (RULES-ATTACK R5)
    await ok(getDocs(query(collection(as('op2'), 'events'), where('actorUid', '==', 'op2'), where('cohortId', '==', C2))));
    await no(getDocs(query(collection(as('op2'), 'events'), where('actorUid', '==', 'op2'))));
    await no(getDocs(query(collection(as('op2'), 'events'), where('cohortId', '==', C2))));
    await no(getDocs(query(collection(as('opAud2'), 'events'), where('cohortId', '==', C3))));
  });
  test('facilitators, participants, reviewers and strangers read none', async () => {
    for (const who of ['fac', 'pat', 'rev']) await no(read(as(who), 'events/e1'));
    await no(read(anon(), 'events/e1'));
  });
  test('nobody but the server writes an event: admins and operators included', async () => {
    for (const who of ['boss', 'op2', 'opAud2', 'fac', 'pat']) {
      await no(setDoc(doc(as(who), 'events', 'e-new'), event(C2, who)));
      await no(addDoc(collection(as(who), 'events'), { ...event(C2, who), at: serverTimestamp() }));
      await no(updateDoc(doc(as(who), 'events', 'e1'), { reason: 'rewritten' }));
      await no(deleteDoc(doc(as(who), 'events', 'e1')));
    }
    await no(setDoc(doc(anon(), 'events', 'e-new'), event(C2, 'system')));
  });
});

// ---------- staff: the operator grant ----------
describe('staff: operators', () => {
  test('an operator reads their own grant, not another', async () => {
    await ok(read(as('op2'), 'staff/op2'));
    await no(read(as('op2'), 'staff/opAll'));
  });
  test('no browser makes or widens an operator: role operator, powers on any document, self grants', async () => {
    await no(setDoc(doc(as('boss'), 'staff', 'newop'), { ...op({ [C2]: ['sessions'] }), addedBy: 'boss', at: serverTimestamp() }));
    await no(setDoc(doc(as('boss'), 'staff', 'newrev'), { ...staff('reviewer', 'n@example.com'), addedBy: 'boss', at: serverTimestamp(), powers: { [C2]: ['sessions'] } }));
    await no(updateDoc(doc(as('boss'), 'staff', 'rev'), { role: 'operator', updatedBy: 'boss', updatedAt: serverTimestamp() }));
    await no(updateDoc(doc(as('boss'), 'staff', 'op2'), { powers: { '*': ['sessions'] }, updatedBy: 'boss', updatedAt: serverTimestamp() }));
    await no(updateDoc(doc(as('op2'), 'staff', 'op2'), { powers: { '*': ['sessions', 'auditRead'] } }));
    await no(setDoc(doc(as('op2'), 'staff', 'op2b'), op({ [C3]: ['sessions'] })));
    await no(setDoc(doc(as('boss'), 'invites', 'new@example.com'), { role: 'operator', canShortlist: false, invitedBy: 'boss', at: serverTimestamp() }));
  });
  test('an admin can still remove an operator', async () => {
    await ok(deleteDoc(doc(as('boss'), 'staff', 'op2')));
    await no(read(as('op2'), `members/${C2}_pat`));
  });
  test('an operator is not staff for the v1 pages: no applications, no reviews, no auditLog', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'applications', 'a1'), { userId: 'pat', cohortId: C2, status: 'received' }));
    await no(read(as('op2'), 'applications/a1'));
    await no(getDocs(collection(as('op2'), 'auditLog')));
  });
  test('Zod: the operator grant and powersIn agree with the rules', () => {
    const g = { role: 'operator', email: 'x@example.com', addedBy: 'boss', at: new Date(), powers: { [C2]: ['sessions'], '*': ['auditRead'] } };
    if (!S.operatorDoc.safeParse(g).success) throw new Error('operatorDoc');
    if (S.operatorDoc.safeParse({ ...g, powers: { [C2]: ['root'] } }).success) throw new Error('unknown power');
    const p = S.powersIn(g, C2).sort().join();
    if (p !== 'auditRead,sessions') throw new Error(`powersIn ${p}`);
    if (S.powersIn(g, C3).join() !== 'auditRead') throw new Error('powersIn C3');
  });
});

// ---------- attacks ----------
describe('attacks', () => {
  test('a forged operator or admin claim on the token gives nothing in v2', async () => {
    const forged = env.authenticatedContext('mallory', { email: 'm@example.com', email_verified: true, operator: true, powers: { '*': ['sessions'] } }).firestore();
    await no(read(forged, `members/${C2}_pat`));
    await no(read(forged, 'events/e2'));
    await no(checkIn(forged, 's-a1', { by: 'mallory', note: 'x' }));
  });
  test('a facilitator cannot reach another group by naming it: the group comes from the stored session', async () => {
    await no(ci('fac', 's-b1', {}, {}));
    await no(updateDoc(doc(as('fac'), 'sessions', 's-b1'), { groupId: 'grp-a', checkIn: { result: 'Held', by: 'fac', at: serverTimestamp() }, updatedAt: serverTimestamp() }));
  });
  test('a member cannot move themselves into a group, or a facilitator add a member, through the member record', async () => {
    await no(updateDoc(doc(as('pat2'), 'members', `${C2}_pat2`), { groupId: 'grp-a', updatedAt: serverTimestamp() }));
    await no(updateDoc(doc(as('fac'), 'members', `${C2}_pat2`), { groupId: 'grp-a' }));
  });
  test('an operator for cohort-2 cannot read cohort-3 by query or by id, whatever the filter', async () => {
    await no(getDocs(collection(as('op2'), 'members')));
    await no(getDocs(collection(as('op2'), 'sessions')));
    await no(getDocs(collection(as('op2'), 'requests')));
    await no(getDocs(query(collection(as('op2'), 'groups'), where('cohortId', 'in', [C2, C3]))));
  });
  test('an operator whose staff email is not verified, or who is signed out, gets nothing', async () => {
    await no(read(as('op2', false), 'sessions/s-a1'));
    await no(read(as('opAud2', false), 'events/e2'));
  });
  test('unknown v2 collections stay closed (no wildcard)', async () => {
    for (const c of ['groupsPublic', 'approvals', 'memberships', 'answers']) await no(read(as('boss'), `${c}/x`));
  });
});

// ---------- RULES-ATTACK.md (2026-11-03): R1, R3, R4, R5 ----------
describe('rules attack 2026-11-03', () => {
  test('R1 no contact detail on a cohort document: strangers read cohorts', async () => {
    // the team addresses live in cohortPrivate (server only); a cohort document never carries them
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'cohortPrivate', C3), { testRecipients: ['boss@example.com'], testRecipientUids: ['boss'] }));
    const snap = await getDocs(collection(as('stranger'), 'cohorts'));
    for (const d of snap.docs) if ('testRecipients' in d.data() || 'testRecipientUids' in d.data()) throw new Error(`team contacts readable on ${d.id}`);
    for (const who of ['stranger', 'boss', 'op2', 'pat']) {
      await no(read(as(who), `cohortPrivate/${C3}`));
      await no(setDoc(doc(as(who), 'cohortPrivate', C3), { testRecipients: ['x@example.com'] }));
    }
  });
  test('R1 no browser puts a team contact on a cohort, admins included', async () => {
    for (const k of ['testRecipients', 'testRecipientUids', 'email', 'phone']) {
      await no(setDoc(doc(as('boss'), 'cohorts', C3), { [k]: ['boss@example.com'] }, { merge: true }));
      await no(setDoc(doc(as('boss'), 'cohorts', 'cohort-new'), { name: 'New', status: 'planning', [k]: ['boss@example.com'] }));
    }
    await ok(setDoc(doc(as('boss'), 'cohorts', 'cohort-new'), { name: 'New', status: 'Planning' }));
  });
  test('R3 the member cannot save a zone or slot the server would refuse', async () => {
    await no(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { tz: 'Mars/Base', updatedAt: serverTimestamp() }));
    await no(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { availability: [{}, 1, 'x'], updatedAt: serverTimestamp() }));
    await no(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { availability: ['mon-24:00'], updatedAt: serverTimestamp() }));
    await no(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { availability: ['mon-19:00', 7], updatedAt: serverTimestamp() }));
    await ok(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { tz: 'Asia/Kolkata', availability: ['sun-23:30', 'mon-00:00'], updatedAt: serverTimestamp() }));
    await ok(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { tz: 'America/Argentina/Buenos_Aires', updatedAt: serverTimestamp() }));
    await ok(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { tz: 'UTC', updatedAt: serverTimestamp() }));
    await ok(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { tz: 'Etc/GMT+5', updatedAt: serverTimestamp() }));
    for (const tz of ['Asia/Fake', 'Asia/Kolkatax', 'Asia', 'Etc/GMT+99', 'UTC/Asia']) {
      await no(updateDoc(doc(as('pat'), 'members', `${C2}_pat`), { tz, updatedAt: serverTimestamp() }));
    }
  });
  test('R3 the rules zone and slot lists are exactly what the server can use', () => {
    const rules = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');
    const body = (name) => {
      const at = rules.indexOf(`function ${name}() {`);
      if (at < 0) throw new Error(name);
      const text = rules.slice(rules.indexOf('[', at) + 1, rules.indexOf(']', at));
      return [...text.matchAll(/'([^']+)'/g)].map((y) => y[1]);
    };
    // v2ZoneAreas() is a map area -> '^Area/(a|b|...)$' (a list of 583 would pass the 1,000 expression budget, one
    // regex of them all the 4,096 character limit)
    const zat = rules.indexOf('function v2ZoneAreas() {');
    const ztext = rules.slice(zat, rules.indexOf('};', zat));
    const zones = [];
    for (const [, area, raw] of ztext.matchAll(/'([^']+)': '([^']+)'/g)) {
      const p = raw.split('\\\\').join('\\');
      const re = new RegExp(p);
      if (!p.startsWith(`^${area}`)) throw new Error(`area ${area} pattern ${p}`);
      const m = p.match(/^\^([^/]+)\/\((.*)\)\$$/);
      const names = m ? m[2].split('|').map((n) => `${area}/${n.split('\\+').join('+')}`) : [area];
      for (const n of names) if (!re.test(n)) throw new Error(`pattern misses ${n}`);
      zones.push(...names);
    }
    if (zones.length !== 583) throw new Error(`zones: ${zones.length}`);
    const tz = new RegExp(S.V2_PATTERNS?.TZ || '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$');
    const bad = zones.filter((z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return !tz.test(z); } catch { return true; } });
    if (bad.length) throw new Error(`zones the server cannot use: ${bad.join(', ')}`);
    for (const z of ['Asia/Kolkata', 'UTC', 'Europe/London', 'America/New_York']) if (!zones.includes(z)) throw new Error(`missing ${z}`);
    const slots = body('v2Slots');
    const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const want = days.flatMap((d) => Array.from({ length: 48 }, (_, i) => `${d}-${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`));
    if (JSON.stringify(slots) !== JSON.stringify(want)) throw new Error('v2Slots is not the 336 slot ids');
  });
  test('R4 a participant never sees a check-in note written from a browser', async () => {
    await no(ci('opSes', 's-late', { note: 'team only' }));
    await no(ci('fac', 's-a1', { note: 'private' }));
    await ok(ci('fac', 's-a1'));
    const d = (await read(as('pat'), 'sessions/s-a1')).data();
    if (d.checkIn?.note) throw new Error('note readable by a participant');
  });
  test('R5 access ended: no own events', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'events', 'e9'), event(OLD, 'opOld')));
    await no(read(as('opOld'), 'events/e9'));
    await no(read(as('opNone'), 'settings/org'));
    await ok(read(as('op2'), 'events/e1'));
  });
});
