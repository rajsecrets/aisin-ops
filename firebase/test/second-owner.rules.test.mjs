// The second owner (v2.1.1): mail@aisafetyindia.org is in owners() next to adityaraj.ceo@gmail.com.
// Verified, it is admin with no claim or staff document, and passes the owner-only check (ownerSafe: only an owner may
// change or remove an owner's staff document). Unverified, look-alikes and a non-owner are refused.
// Emulator only (demo- project). Run from the repo root: npm run test:rules
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');

const FIRST = 'adityaraj.ceo@gmail.com';
const SECOND = 'mail@aisafetyindia.org';
const COHORT = 'cohort-2';

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: RULES } });
});
after(async () => { await env?.cleanup(); });

const as = (uid, email, verified) => env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
const staffDoc = (role, email) => ({ role, canShortlist: role === 'admin', email, addedBy: 'boss', at: Timestamp.now() });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'staff', 'own1'), staffDoc('admin', FIRST));
    await setDoc(doc(db, 'staff', 'boss'), staffDoc('admin', 'boss@example.com'));
    await setDoc(doc(db, 'staff', 'rev'), staffDoc('reviewer', 'rev@example.com'));
    await setDoc(doc(db, 'cohorts', COHORT), { status: 'closed', name: 'Cohort 2' });
    await setDoc(doc(db, 'settings', 'reminders'), { testMode: true });
  });
});

// Admin things, and the owner-only thing: demote and remove the first owner's staff document.
const adminThings = (db, uid) => [
  ['lists staff', () => getDocs(collection(db, 'staff'))],
  ['reads settings/reminders', () => getDoc(doc(db, 'settings', 'reminders'))],
  ['renames a cohort (opening is the server action now)', () => updateDoc(doc(db, 'cohorts', COHORT), { name: 'Cohort 2' })],
  ['adds a staff member', () => setDoc(doc(db, 'staff', 'newbie'), { ...staffDoc('reviewer', 'n@example.com'), addedBy: uid, at: serverTimestamp() })],
];
const ownerOnly = (db, uid) => [
  ['demotes the first owner\'s staff document (owner only)', () =>
    updateDoc(doc(db, 'staff', 'own1'), { role: 'reviewer', canShortlist: false, updatedBy: uid, updatedAt: serverTimestamp() })],
  ['removes the first owner\'s staff document (owner only)', () => deleteDoc(doc(db, 'staff', 'own1'))],
];

describe('second owner: allowed', () => {
  test('mail@aisafetyindia.org, verified, is admin with no claim or staff document', async () => {
    for (const [what, f] of adminThings(as('own2', SECOND, true), 'own2')) await assertSucceeds(f(), what);
  });
  test('it passes the owner-only check that a plain admin fails', async () => {
    await assertFails(ownerOnly(as('boss', 'boss@example.com', true), 'boss')[0][1](), 'a plain admin is refused');
    const [[w1, demote], [w2, remove]] = ownerOnly(as('own2', SECOND, true), 'own2');
    await assertSucceeds(demote(), w1);
    await assertSucceeds(remove(), w2);
  });
  test('the first owner still works', async () => {
    for (const [what, f] of adminThings(as('own1x', FIRST, true), 'own1x')) await assertSucceeds(f(), what);
  });
  test('MAIL@AISAFETYINDIA.ORG in capitals, verified: accepted, because myEmail() lowers the token email on purpose', async () => {
    for (const [what, f] of adminThings(as('cap', 'MAIL@AISAFETYINDIA.ORG', true), 'cap')) await assertSucceeds(f(), what);
  });
});

describe('second owner: attacks, all refused', () => {
  const attackers = {
    'the second owner email unverified': ['unv2', SECOND, false],
    'the second owner email in capitals unverified': ['unv3', 'MAIL@AISAFETYINDIA.ORG', false],
    'look-alike mail@aisafetyindia.org.evil.com': ['l1', 'mail@aisafetyindia.org.evil.com', true],
    'look-alike mail+x@aisafetyindia.org': ['l2', 'mail+x@aisafetyindia.org', true],
    'look-alike mail@aisafetyindia.co': ['l3', 'mail@aisafetyindia.co', true],
    'look-alike with a leading space': ['l4', ' mail@aisafetyindia.org', true],
    'look-alike xmail@aisafetyindia.org': ['l5', 'xmail@aisafetyindia.org', true],
    'a non-owner, verified': ['victor', 'victor@example.com', true],
  };
  for (const [who, [uid, email, verified]] of Object.entries(attackers)) {
    test(`${who}: no admin power and no owner-only power`, async () => {
      const db = as(uid, email, verified);
      for (const [what, f] of [...adminThings(db, uid), ...ownerOnly(db, uid)]) await assertFails(f(), `${who}: ${what}`);
    });
  }
  test('a plain admin cannot demote or remove a staff document carrying the second owner email', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'staff', 'own2'), staffDoc('admin', SECOND)));
    const db = as('boss', 'boss@example.com', true);
    await assertFails(updateDoc(doc(db, 'staff', 'own2'), { role: 'reviewer', canShortlist: false, updatedBy: 'boss', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db, 'staff', 'own2')));
    await assertFails(setDoc(doc(db, 'staff', 'imposter'), { ...staffDoc('admin', SECOND), at: serverTimestamp() }));
  });
});
