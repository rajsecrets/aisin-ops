// Verdict reads on applications (Admin v3 Decisions, 24 Nov 2026): a review may carry verdict strong_no | no | yes |
// strong_yes, and a reviewer reads the other reads of an application only after giving their own. Emulator only
// (demo- project). From the repo root: npm run test:rules
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, where, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

const staff = (role) => ({ role, canShortlist: false, email: `${role}@example.com`, addedBy: 'boss', at: Timestamp.now() });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'staff', 'boss'), staff('admin'));
    await setDoc(doc(db, 'staff', 'revA'), staff('reviewer'));
    await setDoc(doc(db, 'staff', 'revB'), staff('reviewer'));
    await setDoc(doc(db, 'applications', 'app1'), { name: 'Meera Shah', email: 'meera@example.com', status: 'review' });
    await setDoc(doc(db, 'applications', 'app1', 'reviews', 'revA'), { reviewerUid: 'revA', verdict: 'yes', notes: 'Clear motivation', createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
  });
});

const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const review = (uid, extra = {}) => ({ reviewerUid: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });

describe('verdict reads', () => {
  for (const v of ['strong_no', 'no', 'yes', 'strong_yes']) {
    test(`a reviewer gives the verdict ${v}`, async () => { await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { verdict: v }))); });
  }
  for (const [why, v] of [['maybe', 'maybe'], ['a number', 3], ['empty', '']]) {
    test(`the verdict ${why} is refused`, async () => { await no(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { verdict: v }))); });
  }
  test('a reviewer cannot write another reviewer\'s read', async () => { await no(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revA'), review('revA', { verdict: 'no' }))); });
  test('before giving their own, a reviewer cannot read the other read', async () => { await no(getDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revA'))); });
  test('after giving their own, a reviewer reads the other read', async () => {
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { verdict: 'strong_no' })));
    await ok(getDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revA')));
  });
  test('an admin reads every read', async () => { await ok(getDoc(doc(as('boss'), 'applications', 'app1', 'reviews', 'revA'))); });
  test('a member who is not staff reads nothing', async () => { await no(getDoc(doc(as('member'), 'applications', 'app1', 'reviews', 'revA'))); });

  test('a blank draft does not open the other reads', async () => {
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { notes: '' })));
    await no(getDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revA')));
  });
  test('marks without a verdict do not open the other reads', async () => {
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { scores: { motivation: 4 } })));
    await no(getDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revA')));
  });
  test('a declared conflict gives no verdict and opens nothing', async () => {
    await no(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { verdict: 'yes', conflict: true })));
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { conflict: true })));
    await no(getDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revA')));
    await no(updateDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), { conflict: false, verdict: 'yes', updatedAt: serverTimestamp() }));
  });
  test('a given verdict cannot be changed or removed', async () => {
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { verdict: 'no' })));
    await no(updateDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), { verdict: 'strong_yes', updatedAt: serverTimestamp() }));
    await no(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', {})));
    await ok(updateDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), { notes: 'One line more', updatedAt: serverTimestamp() }));
  });
  test('a review with a verdict cannot be deleted by its reviewer; a draft can', async () => {
    await no(deleteDoc(doc(as('revA'), 'applications', 'app1', 'reviews', 'revA')));
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { notes: 'draft' })));
    await ok(deleteDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB')));
    await ok(deleteDoc(doc(as('boss'), 'applications', 'app1', 'reviews', 'revA')));
  });
  test('listing the reads before giving a verdict is refused, after it is allowed', async () => {
    await no(getDocs(collection(as('revB'), 'applications', 'app1', 'reviews')));
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { verdict: 'yes' })));
    await ok(getDocs(collection(as('revB'), 'applications', 'app1', 'reviews')));
  });
  test('a collection-group query for another reviewer is refused, even after a verdict', async () => {
    await ok(setDoc(doc(as('revB'), 'applications', 'app1', 'reviews', 'revB'), review('revB', { verdict: 'yes' })));
    await no(getDocs(query(collectionGroup(as('revB'), 'reviews'), where('reviewerUid', '==', 'revA'))));
    await ok(getDocs(query(collectionGroup(as('revB'), 'reviews'), where('reviewerUid', '==', 'revB'))));
  });
});
