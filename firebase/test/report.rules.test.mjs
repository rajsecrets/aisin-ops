// Firestore rules for Report a problem (connector 4): only the reportProblem callable writes a problem report, the
// stored rate limits are closed to every browser, and staff work a report like any other submission.
// Emulator only (demo-aisin). From the repo root: npm run test:rules
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const ID = 'PrbReportAAAAAAAAAAA';

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'submissions', ID), { type: 'problem', status: 'new', name: '', email: 'v@example.com', answers: { text: 'x', page: '', device: '', browser: '', viewport: '' },
      page: '', ref: 'PRB-4K7Q', consents: { privacy: true, at: Timestamp.now() }, createdAt: Timestamp.now() });
    await setDoc(doc(db, 'rateLimits', 'report_global'), { day: '2026-11-09', count: 1 });
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const user = (uid = 'alice') => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const admin = () => env.authenticatedContext('boss', { email: 'boss@example.com', email_verified: true, admin: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
const reviewer = () => env.authenticatedContext('rev', { email: 'rev@example.com', email_verified: true, reviewer: true }).firestore();

const problem = (o = {}) => ({ type: 'problem', status: 'new', name: 'Priya', email: 'priya@example.com', answers: { text: 'It broke.' },
  consents: { privacy: true, at: serverTimestamp() }, createdAt: serverTimestamp(), ...o });

describe('report a problem', () => {
  test('nobody creates a problem report from a browser: visitor, member or admin', async () => {
    await assertFails(setDoc(doc(anon(), 'submissions', 'PrbFromBrowserAAAAAA'), problem()));
    await assertFails(setDoc(doc(user(), 'submissions', 'PrbFromBrowserBBBBBB'), problem({ uid: 'alice' })));
    await assertFails(setDoc(doc(admin(), 'submissions', 'PrbFromBrowserCCCCCC'), problem({ ref: 'PRB-4K7Q' })));
  });
  test('the stored rate limits are closed to every browser', async () => {
    for (const db of [anon(), user(), reviewer(), admin()]) {
      await assertFails(getDoc(doc(db, 'rateLimits', 'report_global')));
      await assertFails(setDoc(doc(db, 'rateLimits', 'report_global'), { day: '2026-11-09', count: 0 }));
      await assertFails(setDoc(doc(db, 'rateLimits', 'report_a_x'), { day: '2026-11-09', dayCount: 0 }));
    }
  });
  test('staff read a report; a visitor or a member cannot', async () => {
    await assertSucceeds(getDoc(doc(reviewer(), 'submissions', ID)));
    await assertSucceeds(getDoc(doc(admin(), 'submissions', ID)));
    await assertFails(getDoc(doc(anon(), 'submissions', ID)));
    await assertFails(getDoc(doc(user(), 'submissions', ID)));
  });
  test('nobody but staff changes a report, and never what the person wrote', async () => {
    await assertFails(updateDoc(doc(user(), 'submissions', ID), { status: 'done', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(admin(), 'submissions', ID), { answers: { text: 'changed' }, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(admin(), 'submissions', ID), { status: 'in_progress', updatedAt: serverTimestamp() }));
  });
});
