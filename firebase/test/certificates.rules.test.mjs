// Firestore rules tests for certificates (#6): certificates/{id} (public get, admin list, create and delete) and the
// two application additions (completed, certificateId). Emulator only (demo-aisin). From the repo root: npm run test:rules

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, writeBatch, serverTimestamp, deleteField, Timestamp } from 'firebase/firestore';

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

const ISSUED = 'TAS-2026-4F7K9Q', NEW = 'TAS-2026-7HC2XW';
const APP = 'cohort-2_alice_participant', DONE = 'cohort-2_meera_participant', OPEN = 'cohort-2_ravi_participant';
const app = (o = {}) => ({ userId: 'alice', cohortId: 'cohort-2', name: 'Ananya Rao', email: 'ananya@example.com', status: 'accepted',
  submittedAt: Timestamp.now(), ageConfirmed: true, consentGiven: true, ...o });
const cert = (o = {}) => ({ holderName: 'Meera Pillai', programme: 'Technical AI Safety', cohort: 'Cohort 2', completedOn: '2026-10-12', issuedAt: serverTimestamp(), ...o });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'certificates', ISSUED), { holderName: 'Ananya Rao', programme: 'Technical AI Safety', cohort: 'Cohort 2', completedOn: '2026-10-12', issuedAt: Timestamp.now() });
    await setDoc(doc(db, 'applications', APP), app({ completed: true, completedAt: Timestamp.now(), completedBy: 'boss', certificateId: ISSUED }));
    await setDoc(doc(db, 'applications', DONE), app({ userId: 'meera', name: 'Meera Pillai', email: 'meera@example.com', completed: true, completedAt: Timestamp.now(), completedBy: 'boss' }));
    await setDoc(doc(db, 'applications', OPEN), app({ userId: 'ravi', name: 'Ravi Kumar', email: 'ravi@example.com' }));
    await setDoc(doc(db, 'applications', 'cohort-2_wait_participant'), app({ userId: 'wait', name: 'Wait Listed', status: 'waitlist' }));
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const user = (uid = 'alice') => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const admin = () => env.authenticatedContext('boss', { email: 'boss@example.com', email_verified: true, admin: true }).firestore();
const reviewer = () => env.authenticatedContext('rev', { email: 'rev@example.com', email_verified: true, reviewer: true }).firestore();
const unverifiedAdmin = () => env.authenticatedContext('boss2', { email: 'boss2@example.com', email_verified: false, admin: true }).firestore();

// the batch admin-certificates.html writes to issue one certificate
function issue(db, id = NEW, appId = DONE, c = cert(), { link = true, audit = true } = {}) {
  const b = writeBatch(db);
  b.set(doc(db, 'certificates', id), c);
  if (link) b.update(doc(db, 'applications', appId), { certificateId: id });
  if (audit) b.set(doc(collection(db, 'auditLog')), { actor: 'boss', action: 'certificate', appId, note: 'issued ' + id, at: serverTimestamp() });
  return b.commit();
}

describe('certificates: reading', () => {
  test('anyone, signed in or not, can get a certificate by its id', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'certificates', ISSUED)));
    await assertSucceeds(getDoc(doc(user('mallory'), 'certificates', ISSUED)));
  });
  test('a get for an id that does not exist is allowed (the page then shows 404)', async () => {
    const s = await assertSucceeds(getDoc(doc(anon(), 'certificates', 'TAS-2026-ZZZZZZ')));
    if (s.exists()) throw new Error('should not exist');
  });
  test('nobody but an admin can list certificates', async () => {
    await assertFails(getDocs(collection(anon(), 'certificates')));
    await assertFails(getDocs(collection(user(), 'certificates')));
    await assertFails(getDocs(collection(reviewer(), 'certificates')));
    await assertFails(getDocs(collection(unverifiedAdmin(), 'certificates')));
    await assertSucceeds(getDocs(collection(admin(), 'certificates')));
  });
});

describe('certificates: issuing', () => {
  test('an admin issues: certificate, application link and audit entry in one batch', async () => {
    await assertSucceeds(issue(admin()));
  });
  test('a certificate on its own (no application link) is allowed for an admin, with the right shape', async () => {
    await assertSucceeds(setDoc(doc(admin(), 'certificates', NEW), cert()));
  });
  test('nobody else can create one', async () => {
    await assertFails(setDoc(doc(anon(), 'certificates', NEW), cert()));
    await assertFails(setDoc(doc(user('meera'), 'certificates', NEW), cert()));
    await assertFails(setDoc(doc(reviewer(), 'certificates', NEW), cert()));
    await assertFails(setDoc(doc(unverifiedAdmin(), 'certificates', NEW), cert()));
  });
  test('the id must be PREFIX-YEAR-6 Crockford characters', async () => {
    for (const id of ['tas-2026-7hc2xw', 'TAS-2026-7HC2XI', 'TAS-2026-7HC2X', 'TAS-26-7HC2XW', 'TASK-2026-7HC2XW', 'anything']) {
      await assertFails(setDoc(doc(admin(), 'certificates', id), cert()));
    }
  });
  test('the shape: no extra fields (no email), every field there, server time, a real date', async () => {
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), cert({ email: 'meera@example.com' })));
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), cert({ uid: 'meera' })));
    const { cohort, ...noCohort } = cert(); void cohort;
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), noCohort));
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), cert({ holderName: '' })));
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), cert({ holderName: 'x'.repeat(101) })));
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), cert({ issuedAt: Timestamp.fromDate(new Date('2020-01-01')) })));
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), cert({ completedOn: '12 October 2026' })));
    await assertFails(setDoc(doc(admin(), 'certificates', NEW), cert({ completedOn: '2026-13-01' })));
  });
  test('a certificate is never edited, even by an admin', async () => {
    await assertFails(updateDoc(doc(admin(), 'certificates', ISSUED), { holderName: 'Someone Else' }));
    await assertFails(setDoc(doc(admin(), 'certificates', ISSUED), cert({ holderName: 'Ananya Rao' })));
  });
});

describe('certificates: the application link', () => {
  test('the name on the certificate must be the name on the application', async () => {
    await assertFails(issue(admin(), NEW, DONE, cert({ holderName: 'Meera P.' })));
  });
  test('only for an application marked completed', async () => {
    await assertFails(issue(admin(), NEW, OPEN, cert({ holderName: 'Ravi Kumar' })));
  });
  test('never a second certificate on the same application', async () => {
    await assertFails(issue(admin(), NEW, APP, cert({ holderName: 'Ananya Rao' })));
  });
  test('the link must point at a certificate written in the same batch', async () => {
    await assertFails(updateDoc(doc(admin(), 'applications', DONE), { certificateId: 'TAS-2026-NNNNNN' }));
  });
  test('reviewers and applicants cannot set it', async () => {
    await assertFails(updateDoc(doc(reviewer(), 'applications', DONE), { certificateId: ISSUED }));
    await assertFails(updateDoc(doc(user('meera'), 'applications', DONE), { certificateId: ISSUED }));
  });
});

describe('certificates: deleting', () => {
  test('an admin deletes the certificate and the link together', async () => {
    const db = admin(), b = writeBatch(db);
    b.delete(doc(db, 'certificates', ISSUED));
    b.update(doc(db, 'applications', APP), { certificateId: deleteField() });
    b.set(doc(collection(db, 'auditLog')), { actor: 'boss', action: 'certificate', appId: APP, note: 'deleted ' + ISSUED, at: serverTimestamp() });
    await assertSucceeds(b.commit());
  });
  test('the link cannot be removed while the certificate still exists', async () => {
    await assertFails(updateDoc(doc(admin(), 'applications', APP), { certificateId: deleteField() }));
  });
  test('nobody else can delete one', async () => {
    await assertFails(deleteDoc(doc(anon(), 'certificates', ISSUED)));
    await assertFails(deleteDoc(doc(user(), 'certificates', ISSUED)));
    await assertFails(deleteDoc(doc(reviewer(), 'certificates', ISSUED)));
  });
});

describe('applications: completed', () => {
  const mark = (db, id, v = true, o = {}) => updateDoc(doc(db, 'applications', id), { completed: v, completedAt: serverTimestamp(), completedBy: 'boss', ...o });
  test('an admin marks an accepted applicant completed, and can undo it', async () => {
    await assertSucceeds(mark(admin(), OPEN));
    await assertSucceeds(mark(admin(), OPEN, false));
  });
  test('the same admin can mark again (completedBy unchanged)', async () => {
    await assertSucceeds(mark(admin(), DONE));
  });
  test('only accepted applications', async () => {
    await assertFails(mark(admin(), 'cohort-2_wait_participant'));
  });
  test('the stamp must be now and the admin themselves, and all three fields go together', async () => {
    await assertFails(mark(admin(), OPEN, true, { completedAt: Timestamp.fromDate(new Date('2026-01-01')) }));
    await assertFails(mark(admin(), OPEN, true, { completedBy: 'someone-else' }));
    await assertFails(mark(admin(), OPEN, 'yes'));
    await assertFails(updateDoc(doc(admin(), 'applications', OPEN), { completed: true }));
  });
  test('someone with a certificate stays completed', async () => {
    await assertFails(mark(admin(), APP, false));
  });
  test('reviewers and applicants cannot mark it', async () => {
    await assertFails(mark(reviewer(), OPEN, true, { completedBy: 'rev' }));
    await assertFails(mark(user('ravi'), OPEN, true, { completedBy: 'ravi' }));
  });
  test('never together with a status change', async () => {
    await assertFails(updateDoc(doc(admin(), 'applications', OPEN), { completed: true, completedAt: serverTimestamp(), completedBy: 'boss', status: 'withdrawn' }));
  });
});

describe('auditLog: certificate entries', () => {
  test('admins only', async () => {
    await assertSucceeds(setDoc(doc(collection(admin(), 'auditLog')), { actor: 'boss', action: 'certificate', appId: DONE, note: 'issued ' + NEW, at: serverTimestamp() }));
    await assertFails(setDoc(doc(collection(reviewer(), 'auditLog')), { actor: 'rev', action: 'certificate', appId: DONE, note: 'issued ' + NEW, at: serverTimestamp() }));
  });
});
