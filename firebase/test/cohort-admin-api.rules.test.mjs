// Cohort system v2 rules for G1's admin server pieces (INTEGRATION-G1.md section 5): approvals (Needs you),
// cohortStats and settings/org, as G1 wrote them, against the merged COHORT SYSTEM v2 EXTRA block in firestore.rules.
// Emulator only (demo- project). From the repo root: npm run test:rules
// Merge notes (W3): an approval with no powerNeeded is for admins only (G9), so a3 (goLive) is refused to operators for
// two reasons; operators never list (RULES-ATTACK R2), as G1 wrote. Operators read settings/org through orgSettings (R5).

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const DAY = 24 * 60 * 60 * 1000;

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

const staff = (role, extra = {}) => ({ role, canShortlist: false, email: 'x@example.org', addedBy: 'admin1', at: Timestamp.now(), ...extra });
const approval = (kind, powerNeeded) => ({ cohortId: 'cohort-2', kind, powerNeeded, state: 'Waiting', subject: {}, payload: {}, version: 1 });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const put = (p, d) => setDoc(doc(db, ...p.split('/')), d);
    await put('cohorts/cohort-2', { name: 'Cohort 2', status: 'open', system: 'v2', accessEndsAt: Timestamp.fromMillis(Date.now() + 90 * DAY) });
    await put('cohorts/cohort-1', { name: 'Cohort 1', status: 'archived', system: 'v2', accessEndsAt: Timestamp.fromMillis(Date.now() - DAY) });
    await put('staff/admin1', staff('admin'));
    await put('staff/opA', staff('operator', { powers: { 'cohort-2': ['approve', 'sessions'] } }));
    await put('staff/opB', staff('operator', { powers: { 'cohort-2': ['sessions'] } }));
    await put('staff/opC', staff('operator', { powers: { 'cohort-1': ['approve', 'sessions'] } }));
    await put('approvals/a1', approval('noCheckin', 'sessions'));
    await put('approvals/a2', approval('removal', 'people'));
    await put('approvals/a3', approval('goLive', null));
    await put('approvals/a4', approval('goLive', 'sessions'));     // an admin only kind even with a power named
    await put('cohortStats/cohort-2', { tracks: {} });
    await put('settings/org', { homeZone: 'Asia/Kolkata' });
    await put('settings/reminders', { mode: 'off' });
    await put('members/cohort-2_p1', { cohortId: 'cohort-2', uid: 'p1', role: 'participant', status: 'OnTrack' });
  });
});

const as = (uid) => env.authenticatedContext(uid, { email_verified: true, email: `${uid}@example.org` }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

describe('G1 approvals', () => {
  test('admin gets and lists', async () => {
    await ok(getDoc(doc(as('admin1'), 'approvals/a1')));
    await ok(getDocs(query(collection(as('admin1'), 'approvals'), where('cohortId', '==', 'cohort-2'))));
  });
  test('operator with approve and the item power gets it', () => ok(getDoc(doc(as('opA'), 'approvals/a1'))));
  test('operator without the item power is refused', () => no(getDoc(doc(as('opA'), 'approvals/a2'))));
  test('operator without approve is refused', () => no(getDoc(doc(as('opB'), 'approvals/a1'))));
  test('admin only kinds are refused to operators, with or without a power named', async () => {
    await no(getDoc(doc(as('opA'), 'approvals/a3')));
    await no(getDoc(doc(as('opA'), 'approvals/a4')));
    await ok(getDoc(doc(as('admin1'), 'approvals/a4')));
  });
  test('access ended: operator of an old cohort is refused', () => no(getDoc(doc(as('opC'), 'approvals/a1'))));
  test('operators can not list by cohort alone', () => no(getDocs(query(collection(as('opA'), 'approvals'), where('cohortId', '==', 'cohort-2')))));
  test('a participant is refused', () => no(getDoc(doc(as('p1'), 'approvals/a1'))));
  test('nobody writes, admins included', async () => {
    await no(setDoc(doc(as('admin1'), 'approvals/x'), { cohortId: 'cohort-2', kind: 'bounce', state: 'Waiting' }));
    await no(updateDoc(doc(as('admin1'), 'approvals/a1'), { state: 'Done' }));
    await no(deleteDoc(doc(as('admin1'), 'approvals/a1')));
  });
});

describe('G1 cohortStats', () => {
  test('admin gets', () => ok(getDoc(doc(as('admin1'), 'cohortStats/cohort-2'))));
  test('operator with no matching power is refused', () => no(getDoc(doc(as('opA'), 'cohortStats/cohort-2'))));
  test('participant is refused, list refused, writes refused', async () => {
    await no(getDoc(doc(as('p1'), 'cohortStats/cohort-2')));
    await no(getDocs(collection(as('admin1'), 'cohortStats')));
    await no(setDoc(doc(as('admin1'), 'cohortStats/cohort-2'), { tracks: {} }));
  });
});

describe('G1 settings/org', () => {
  test('admin reads; operators read it through orgSettings, not the rules (RULES-ATTACK R5)', async () => {
    await ok(getDoc(doc(as('admin1'), 'settings/org')));
    await no(getDoc(doc(as('opB'), 'settings/org')));
  });
  test('participant and anonymous are refused', async () => {
    await no(getDoc(doc(as('p1'), 'settings/org')));
    await no(getDoc(doc(anon(), 'settings/org')));
  });
  test('operators can not read other settings docs', () => no(getDoc(doc(as('opB'), 'settings/reminders'))));
  test('nobody writes org from a browser, admins included; other settings docs still writable by admins', async () => {
    await no(setDoc(doc(as('admin1'), 'settings/org'), { homeZone: 'UTC' }));
    await no(setDoc(doc(as('opB'), 'settings/org'), { homeZone: 'UTC' }));
    await ok(setDoc(doc(as('admin1'), 'settings/reminders'), { mode: 'off' }));
  });
});
