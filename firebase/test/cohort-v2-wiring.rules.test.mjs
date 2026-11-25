// Cohort system v2 rules tests written as text in the INTEGRATION files, made real by W3 (2.11 wiring):
// G8 push records, T07 cohortsPublic, T20 cohortCalendar, T06 trackId on applications, T27 participant reads,
// G10 and T26 request kinds move and attendanceClaim. Emulator only (demo- project). From the repo root:
//   npm run test:rules

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, deleteDoc, collection, query, where, Timestamp, serverTimestamp,
} from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const DAY = 24 * 60 * 60 * 1000;
const C2 = 'cohort-2';

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

const staff = (role, extra = {}) => ({ role, canShortlist: false, email: 'x@example.org', addedBy: 'boss', at: Timestamp.now(), ...extra });
const request = (kind, requesterUid, status) => ({ cohortId: C2, kind, status, requesterUid, payload: {}, version: 1,
  createdAt: Timestamp.now(), updatedAt: Timestamp.now() });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const put = (p, d) => setDoc(doc(db, ...p.split('/')), d);
    await put(`cohorts/${C2}`, { name: 'Cohort 2', status: 'open', system: 'v2',
      opensAt: Timestamp.fromMillis(Date.now() - DAY), closesAt: Timestamp.fromMillis(Date.now() + 30 * DAY),
      tracks: [{ id: 'technical', name: 'Technical' }, { id: 'policy', name: 'Policy' }, { id: 'field', name: 'Field' },
        { id: 'governance', name: 'Governance' }] });
    await put('cohorts/cohort-v1', { name: 'Old style', status: 'open',
      opensAt: Timestamp.fromMillis(Date.now() - DAY), closesAt: Timestamp.fromMillis(Date.now() + 30 * DAY) });
    await put('staff/boss', staff('admin'));
    await put('staff/opSes', staff('operator', { powers: { [C2]: ['sessions'] } }));
    await put('staff/opAtt', staff('operator', { powers: { [C2]: ['attendance'] } }));
    await put('staff/opGrp', staff('operator', { powers: { [C2]: ['groups'] } }));
    await put('cohortsPublic/cohort-3', { name: 'Cohort 3', status: 'open' });
    await put('groups/grp-a', { cohortId: C2, trackId: 'technical', facilitatorUids: ['fac'], memberUids: ['pat'] });
    await put('groups/grp-b', { cohortId: C2, trackId: 'technical', facilitatorUids: ['fac2'], memberUids: ['pat2'] });
    await put(`members/${C2}_pat`, { cohortId: C2, uid: 'pat', role: 'participant', status: 'OnTrack', groupId: 'grp-a' });
    await put(`members/${C2}_pat2`, { cohortId: C2, uid: 'pat2', role: 'participant', status: 'OnTrack', groupId: 'grp-b' });
    await put('sessions/s-a1', { cohortId: C2, groupId: 'grp-a', number: 1, status: 'Scheduled' });
    await put('sessions/s-b1', { cohortId: C2, groupId: 'grp-b', number: 1, status: 'Scheduled' });
    await put('requests/mv1', request('move', 'fac', 'WaitingForTeam'));
    await put('requests/cl1', request('attendanceClaim', 'pat', 'Submitted'));
    await put('requests/sw1', request('switchWeek', 'pat', 'Submitted'));
    await put('pushDevices/abc', { uid: 'u1', token: 'x' });
    await put('pushPrefs/u1', { enabled: true });
    await put('cohortCalendar/grp-a', { groupId: 'grp-a', eventId: 'e1' });
  });
});

const as = (uid, extra = {}) => env.authenticatedContext(uid, { email: `${uid}@example.org`, email_verified: true, ...extra }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

// ---------- G8 ----------
test('G8: no browser reads or writes push devices, choices or sends', async () => {
  const me = env.authenticatedContext('u1').firestore();
  const admin = env.authenticatedContext('a1', { admin: true, email: 'a1@example.org', email_verified: true }).firestore();
  for (const db of [me, admin, as('boss')]) {
    await assertFails(getDoc(doc(db, 'pushDevices/abc')));
    await assertFails(setDoc(doc(db, 'pushDevices/abc'), { uid: 'u1', token: 'x' }));
    await assertFails(getDoc(doc(db, 'pushPrefs/u1')));
    await assertFails(setDoc(doc(db, 'pushPrefs/u1'), { enabled: true }));
    await assertFails(getDocs(query(collection(db, 'pushDevices'), where('uid', '==', 'u1'))));
    await assertFails(setDoc(doc(db, 'pushSends/x'), { uid: 'u1' }));
  }
  await assertFails(getDoc(doc(anon(), 'pushPrefs/u1')));
});

// ---------- T07 ----------
test('T07 cohortsPublic: anyone reads and lists, nobody writes', async () => {
  await assertSucceeds(getDoc(doc(anon(), 'cohortsPublic/cohort-3')));
  await assertSucceeds(getDocs(collection(anon(), 'cohortsPublic')));
  await assertFails(setDoc(doc(anon(), 'cohortsPublic/x'), { name: 'x' }));
  for (const who of [as('pat'), as('boss'), as('opSes')]) {
    await assertFails(setDoc(doc(who, 'cohortsPublic/cohort-3'), { name: 'Hacked' }));
    await assertFails(deleteDoc(doc(who, 'cohortsPublic/cohort-3')));
  }
});

// ---------- T20 ----------
test('T20 cohortCalendar: a signed-in admin and a member both fail to read and write', async () => {
  for (const db of [as('boss'), as('pat'), as('fac')]) {
    await assertFails(getDoc(doc(db, 'cohortCalendar/grp-a')));
    await assertFails(setDoc(doc(db, 'cohortCalendar/grp-a'), { groupId: 'grp-a', eventId: 'hacked' }));
    await assertFails(deleteDoc(doc(db, 'cohortCalendar/grp-a')));
  }
});

// ---------- T06 ----------
describe('T06 applications: trackId', () => {
  const app = (uid, extra = {}) => ({
    name: 'Alice', email: `${uid}@example.org`, role_affiliation: 'Student', careerStage: 'Student',
    linkedinUrl: 'https://linkedin.com/in/alice', location: 'Delhi', applyingAs: 'Participant',
    trackInterest: 'Technical AI Safety', backgroundMatch: 'Some background', whyNow: 'Because',
    priorWork: 'Things', proudOf: 'Stuff', referralSource: 'Friend', partnerShareConsent: false, updatesConsent: true,
    ageConfirmed: true, userId: uid, cohortId: C2, status: 'received',
    submittedAt: serverTimestamp(), consentGiven: true, consentTimestamp: serverTimestamp(), ...extra,
  });
  const create = (uid, d) => setDoc(doc(as(uid), 'applications', `${d.cohortId}_${uid}_participant`), d);
  test('trackId must be one of the cohort tracks, in any of the four places', async () => {
    await assertSucceeds(create('t1', app('t1', { trackId: 'technical' })));
    await assertSucceeds(create('t3', app('t3', { trackId: 'field' })));
    await assertFails(create('t5', app('t5', { trackId: 'other' })));
    await assertFails(create('t6', app('t6', { cohortId: 'cohort-v1', trackId: 'technical' })));
    await assertSucceeds(create('t7', app('t7', { cohortId: 'cohort-v1' })));   // no track: today's cohort as before
  });
  test('trackId is optional and must look like a track id', async () => {
    await assertSucceeds(create('alice', app('alice', { trackId: 'governance' })));
    await assertSucceeds(create('carol', app('carol')));
    let n = 0;
    for (const bad of ['Governance', 'a b', 'x'.repeat(41), 7, '', '-x']) {
      const uid = `bob${n++}`;
      await assertFails(create(uid, app(uid, { trackId: bad })));
    }
  });
});

// ---------- T27 ----------
describe('T27 participant page reads', () => {
  test('members where uid == me passes; another uid is refused', async () => {
    await assertSucceeds(getDocs(query(collection(as('pat'), 'members'), where('uid', '==', 'pat'))));
    await assertFails(getDocs(query(collection(as('pat'), 'members'), where('uid', '==', 'pat2'))));
  });
  test('the cohort and their own group', async () => {
    await assertSucceeds(getDoc(doc(as('pat'), `cohorts/${C2}`)));
    await assertSucceeds(getDoc(doc(as('pat'), 'groups/grp-a')));
    await assertFails(getDoc(doc(as('pat'), 'groups/grp-b')));
  });
  test('sessions where groupId == theirs passes for a member and fails for another user', async () => {
    await assertSucceeds(getDocs(query(collection(as('pat'), 'sessions'), where('groupId', '==', 'grp-a'))));
    await assertFails(getDocs(query(collection(as('pat2'), 'sessions'), where('groupId', '==', 'grp-a'))));
    await assertFails(getDocs(query(collection(as('stranger'), 'sessions'), where('groupId', '==', 'grp-a'))));
  });
  test('requests where requesterUid == me and cohortId == id; never another person', async () => {
    await assertSucceeds(getDocs(query(collection(as('pat'), 'requests'), where('requesterUid', '==', 'pat'), where('cohortId', '==', C2))));
    await assertFails(getDocs(query(collection(as('pat2'), 'requests'), where('requesterUid', '==', 'pat'), where('cohortId', '==', C2))));
  });
  test('the page writes nothing: no member writes a request or a session', async () => {
    await assertFails(setDoc(doc(as('pat'), 'requests/new1'), request('attendanceClaim', 'pat', 'Submitted')));
    await assertFails(deleteDoc(doc(as('pat'), 'sessions/s-a1')));
  });
});

// ---------- G10, T26, T24: request kinds move and attendanceClaim ----------
describe('requests: move and attendanceClaim', () => {
  test('move is read by its requester and by operators with sessions', async () => {
    await assertSucceeds(getDoc(doc(as('fac'), 'requests/mv1')));
    await assertSucceeds(getDoc(doc(as('opSes'), 'requests/mv1')));
    await assertSucceeds(getDoc(doc(as('boss'), 'requests/mv1')));
    for (const who of ['opAtt', 'opGrp', 'pat']) await assertFails(getDoc(doc(as(who), 'requests/mv1')));
  });
  test('attendanceClaim is read by its requester and by operators with attendance', async () => {
    await assertSucceeds(getDoc(doc(as('pat'), 'requests/cl1')));
    await assertSucceeds(getDoc(doc(as('opAtt'), 'requests/cl1')));
    for (const who of ['opSes', 'opGrp', 'pat2', 'fac']) await assertFails(getDoc(doc(as(who), 'requests/cl1')));
  });
  test('the stage 1 kinds are unchanged', async () => {
    await assertSucceeds(getDoc(doc(as('opGrp'), 'requests/sw1')));
    await assertFails(getDoc(doc(as('opAtt'), 'requests/sw1')));
  });
  test('nobody writes either kind from a browser', async () => {
    for (const who of ['boss', 'opSes', 'opAtt', 'fac', 'pat']) {
      await assertFails(setDoc(doc(as(who), 'requests/mv1'), { status: 'Approved' }, { merge: true }));
      await assertFails(setDoc(doc(as(who), 'requests/cl1'), { status: 'Confirmed' }, { merge: true }));
    }
  });
});
