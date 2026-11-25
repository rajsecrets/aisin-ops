// v2.1 F2: presence/{uid}, "who is reviewing" in admin.html (firestore.rules PRESENCE block).
// What must work, and the attacks that must fail. Emulator only (demo- project). Run from the repo root: npm run test:rules
//   - staff write their own entry (name, appId, at = server time, expiresAt within 2 minutes) and read everyone's
//   - a non-staff user, an unverified staff member and nobody signed in can neither read nor write
//   - staff can never write or delete someone else's entry
//   - no extra fields, no expiry past 2 minutes or in the past, no backdated at, no unsafe appId

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, deleteDoc, collection, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const as = (uid, email, extra = {}) => env.authenticatedContext(uid, { email, email_verified: true, ...extra }).firestore();
const admin = () => as('boss', 'boss@example.com');
const reviewer = () => as('rev', 'rev@example.com');
const claimRev = () => as('crev', 'crev@example.com', { reviewer: true });
const applicant = () => as('alice', 'alice@example.com');
const unverified = () => env.authenticatedContext('rev', { email: 'rev@example.com', email_verified: false }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const staff = (role, email) => ({ role, canShortlist: role === 'admin', email, addedBy: 'boss', at: Timestamp.now() });
const inMs = ms => Timestamp.fromMillis(Date.now() + ms);
// what the page writes (firebase-admin-db.js presenceDoc): expiresAt 90 seconds ahead of the browser clock
const entry = (o = {}) => ({ name: 'Rev Iewer', appId: 'cohort-2_u1_participant', at: serverTimestamp(), expiresAt: inMs(90e3), ...o });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff', 'boss'), staff('admin', 'boss@example.com'));
    await setDoc(doc(db, 'staff', 'rev'), staff('reviewer', 'rev@example.com'));
    await setDoc(doc(db, 'presence', 'boss'), { name: 'Boss', appId: null, at: Timestamp.now(), expiresAt: inMs(60e3) });
  });
});

describe('presence: what staff may do', () => {
  test('a reviewer writes, refreshes and clears their own entry', async () => {
    await assertSucceeds(setDoc(doc(reviewer(), 'presence', 'rev'), entry()));
    await assertSucceeds(setDoc(doc(reviewer(), 'presence', 'rev'), entry({ appId: null })));
    await assertSucceeds(setDoc(doc(reviewer(), 'presence', 'rev'), { name: 'Rev', at: serverTimestamp(), expiresAt: inMs(90e3) }));
    await assertSucceeds(deleteDoc(doc(reviewer(), 'presence', 'rev')));
  });
  test('an admin and a claim-only reviewer write their own entry', async () => {
    await assertSucceeds(setDoc(doc(admin(), 'presence', 'boss'), entry({ name: 'Boss' })));
    await assertSucceeds(setDoc(doc(claimRev(), 'presence', 'crev'), entry()));
  });
  test('staff read every entry, one or the whole list', async () => {
    await assertSucceeds(getDoc(doc(reviewer(), 'presence', 'boss')));
    await assertSucceeds(getDocs(collection(reviewer(), 'presence')));
    await assertSucceeds(getDocs(collection(admin(), 'presence')));
  });
});

describe('presence: attacks that must fail', () => {
  test('P1. a non-staff user (an applicant) writes a presence entry', async () => {
    await assertFails(setDoc(doc(applicant(), 'presence', 'alice'), entry({ name: 'Alice' })));
  });
  test('P2. a non-staff user reads who is reviewing', async () => {
    await assertFails(getDoc(doc(applicant(), 'presence', 'boss')));
    await assertFails(getDocs(collection(applicant(), 'presence')));
  });
  test('P3. nobody signed in reads or writes', async () => {
    await assertFails(getDocs(collection(anon(), 'presence')));
    await assertFails(setDoc(doc(anon(), 'presence', 'x'), entry()));
  });
  test('P4. staff with an unverified email write or read', async () => {
    await assertFails(setDoc(doc(unverified(), 'presence', 'rev'), entry()));
    await assertFails(getDocs(collection(unverified(), 'presence')));
  });
  test('P5. staff write someone else\'s presence (create and overwrite)', async () => {
    await assertFails(setDoc(doc(reviewer(), 'presence', 'boss'), entry({ name: 'Boss' })));
    await assertFails(setDoc(doc(reviewer(), 'presence', 'someone-new'), entry()));
    await assertFails(setDoc(doc(admin(), 'presence', 'rev'), entry()));
  });
  test('P6. staff delete someone else\'s presence', async () => {
    await assertFails(deleteDoc(doc(reviewer(), 'presence', 'boss')));
  });
  test('P7. an entry that lives longer than 2 minutes, never expires, or has already expired', async () => {
    await assertFails(setDoc(doc(reviewer(), 'presence', 'rev'), entry({ expiresAt: inMs(10 * 60e3) })));
    await assertFails(setDoc(doc(reviewer(), 'presence', 'rev'), entry({ expiresAt: inMs(-5e3) })));
    await assertFails(setDoc(doc(reviewer(), 'presence', 'rev'), entry({ expiresAt: 'never' })));
    const { expiresAt, ...noExpiry } = entry();
    await assertFails(setDoc(doc(reviewer(), 'presence', 'rev'), noExpiry));
  });
  test('P8. a backdated or client-chosen at', async () => {
    await assertFails(setDoc(doc(reviewer(), 'presence', 'rev'), entry({ at: Timestamp.fromMillis(Date.now() - 60e3) })));
  });
  test('P9. extra fields (a role, a score, a status) ride along', async () => {
    for (const extra of [{ role: 'admin' }, { score: 5 }, { status: 'accepted' }, { uid: 'boss' }])
      await assertFails(setDoc(doc(reviewer(), 'presence', 'rev'), entry(extra)), JSON.stringify(extra));
  });
  test('P10. an unsafe appId or name', async () => {
    for (const bad of [{ appId: '../applications/x' }, { appId: '<img src=x>' }, { appId: 'x'.repeat(201) }, { appId: 42 }, { name: '' }, { name: 'x'.repeat(101) }, { name: 7 }])
      await assertFails(setDoc(doc(reviewer(), 'presence', 'rev'), entry(bad)), JSON.stringify(bad).slice(0, 60));
  });
});
