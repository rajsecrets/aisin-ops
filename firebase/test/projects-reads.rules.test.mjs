// Project reads (Admin v3 Projects, night security S8, 25 Nov 2026): each read is projects/{id}/reads/{uid}, never a map
// on the project, with the same rules as the verdict reads on applications (verdict.rules.test.mjs). LOCAL rules only.
// Emulator only (demo- project). From the repo root: npm run test:rules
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
    await setDoc(doc(db, 'staff', 'opA'), staff('operator'));
    await setDoc(doc(db, 'staff', 'opB'), staff('operator'));
    await setDoc(doc(db, 'staff', 'rev'), staff('reviewer'));
    await setDoc(doc(db, 'projects', 'p1'), { title: 'Eval harness for Hindi', space: 'cohort', stage: 'submitted' });
    await setDoc(doc(db, 'projects', 'p1', 'reads', 'opA'), { readerUid: 'opA', verdict: 'yes', note: 'Clear scope', createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
  });
});

const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const R = (db, uid, p = 'p1') => doc(db, 'projects', p, 'reads', uid);
const read = (uid, extra = {}) => ({ readerUid: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });

describe('project reads', () => {
  for (const v of ['strong_no', 'no', 'yes', 'strong_yes']) {
    test(`an operator gives the read ${v}`, async () => { await ok(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: v }))); });
  }
  for (const [why, v] of [['maybe', 'maybe'], ['a number', 3], ['empty', '']]) {
    test(`the read ${why} is refused`, async () => { await no(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: v }))); });
  }
  test('a note over 200 characters, an extra field, a back-dated time, or a project that does not exist is refused', async () => {
    await no(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'yes', note: 'x'.repeat(201) })));
    await no(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'yes', score: 9 })));
    await no(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'yes', createdAt: Timestamp.fromMillis(1) })));
    await no(setDoc(R(as('opB'), 'opB', 'nope'), read('opB', { verdict: 'yes' })));
  });
  test('nobody writes another person\'s read', async () => { await no(setDoc(R(as('opB'), 'opA'), read('opA', { verdict: 'no' }))); });
  test('a reviewer or a member who is not on the team writes and reads nothing', async () => {
    await no(setDoc(R(as('rev'), 'rev'), read('rev', { verdict: 'yes' })));
    await no(getDoc(R(as('rev'), 'opA')));
    await no(getDoc(R(as('member'), 'opA')));
  });
  test('before giving their own, an operator cannot read the other read', async () => { await no(getDoc(R(as('opB'), 'opA'))); });
  test('after giving their own, an operator reads the other read', async () => {
    await ok(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'strong_no' })));
    await ok(getDoc(R(as('opB'), 'opA')));
  });
  test('an admin reads every read, and gives their own', async () => {
    await ok(getDoc(R(as('boss'), 'opA')));
    await ok(setDoc(R(as('boss'), 'boss'), read('boss', { verdict: 'yes' })));
  });
  test('a blank draft does not open the other reads', async () => {
    await ok(setDoc(R(as('opB'), 'opB'), read('opB', { note: '' })));
    await no(getDoc(R(as('opB'), 'opA')));
  });
  test('a declared conflict gives no verdict and opens nothing', async () => {
    await no(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'yes', conflict: true })));
    await ok(setDoc(R(as('opB'), 'opB'), read('opB', { conflict: true })));
    await no(getDoc(R(as('opB'), 'opA')));
    await no(updateDoc(R(as('opB'), 'opB'), { conflict: false, verdict: 'yes', updatedAt: serverTimestamp() }));
  });
  test('a given read cannot be changed or removed; the note can', async () => {
    await ok(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'no' })));
    await no(updateDoc(R(as('opB'), 'opB'), { verdict: 'strong_yes', updatedAt: serverTimestamp() }));
    await no(setDoc(R(as('opB'), 'opB'), read('opB', {})));
    await ok(updateDoc(R(as('opB'), 'opB'), { note: 'One line more', updatedAt: serverTimestamp() }));
  });
  test('a read with a verdict cannot be deleted by its reader; a draft can; an admin can', async () => {
    await no(deleteDoc(R(as('opA'), 'opA')));
    await ok(setDoc(R(as('opB'), 'opB'), read('opB', { note: 'draft' })));
    await ok(deleteDoc(R(as('opB'), 'opB')));
    await ok(deleteDoc(R(as('boss'), 'opA')));
  });
  test('listing the reads before giving a verdict is refused, after it is allowed', async () => {
    await no(getDocs(collection(as('opB'), 'projects', 'p1', 'reads')));
    await ok(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'yes' })));
    await ok(getDocs(collection(as('opB'), 'projects', 'p1', 'reads')));
  });
  test('a collection-group query for another person\'s reads is refused; your own is allowed; admins read all', async () => {
    await ok(setDoc(R(as('opB'), 'opB'), read('opB', { verdict: 'yes' })));
    await no(getDocs(query(collectionGroup(as('opB'), 'reads'), where('readerUid', '==', 'opA'))));
    await no(getDocs(collectionGroup(as('opB'), 'reads')));
    await ok(getDocs(query(collectionGroup(as('opB'), 'reads'), where('readerUid', '==', 'opB'))));
    await ok(getDocs(collectionGroup(as('boss'), 'reads')));
  });
  test('the project document itself carries no reads a reader could see', async () => {
    await no(setDoc(doc(as('opB'), 'projects', 'p1'), { title: 'x', reads: { opB: { verdict: 'yes' } } }));
  });
});
