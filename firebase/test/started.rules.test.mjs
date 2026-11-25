// v2.9: users/{uid}.applyStarted, the apply page's "started" marker for the reminder emails (firestore.rules
// applyStartedShapeOk and applyStartedWriteOk; firebase/firebase-apply.js markStarted). Emulator only (demo- project).
// Run from the repo root: npm run test:rules
//   - the person sets { cohort, at, step, updatedAt } on their own profile: at and updatedAt the server time the first
//     time, then at kept as it was; step an int 2 to 7; the cohort open now
//   - nothing else may change in the same write, and nothing else may ride along inside the marker (never answers)
//   - another user, staff (an admin staff document or the admin claim), an unverified email and nobody signed in: refused
//   - bad types, a backdated or moved start, a closed, future or missing cohort, a new profile with the marker: refused
//   - an unrelated profile update still passes with a marker already stored

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteField, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const DAY = 864e5;
const as = (uid, email, extra = {}) => env.authenticatedContext(uid, { email, email_verified: true, ...extra }).firestore();
const alice = () => as('alice', 'alice@example.com');
const bob = () => as('bob', 'bob@example.com');
const admin = () => as('boss', 'boss@example.com');
const claimAdmin = () => as('cadm', 'cadm@example.com', { admin: true });
const unverified = () => env.authenticatedContext('alice', { email: 'alice@example.com', email_verified: false }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const mark = (o = {}) => ({ applyStarted: { cohort: 'cohort-2', at: serverTimestamp(), step: 2, updatedAt: serverTimestamp(), ...o } });
const ref = (db, uid = 'alice') => doc(db, 'users', uid);
const OLD_AT = Timestamp.fromMillis(Date.now() - 3 * DAY);

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Date.now();
    await setDoc(doc(db, 'cohorts', 'cohort-2'), { status: 'open', name: 'Cohort 2', opensAt: Timestamp.fromMillis(now - 10 * DAY), closesAt: Timestamp.fromMillis(now + 10 * DAY) });
    await setDoc(doc(db, 'cohorts', 'cohort-1'), { status: 'closed', name: 'Cohort 1', opensAt: Timestamp.fromMillis(now - 300 * DAY), closesAt: Timestamp.fromMillis(now - 200 * DAY) });
    await setDoc(doc(db, 'cohorts', 'cohort-9'), { status: 'open', name: 'Cohort 9', opensAt: Timestamp.fromMillis(now + 10 * DAY), closesAt: Timestamp.fromMillis(now + 40 * DAY) });
    await setDoc(doc(db, 'staff', 'boss'), { role: 'admin', canShortlist: true, email: 'boss@example.com', addedBy: 'boss', at: Timestamp.now() });
    for (const u of ['alice', 'bob']) await setDoc(doc(db, 'users', u), { name: u, email: `${u}@example.com`, journeyStep: 1, createdAt: Timestamp.now() });
  });
});
const seedMarker = (m) => env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users', 'alice'), { applyStarted: m }));

describe('applyStarted: what the person may do', () => {
  test('the first start: cohort, at and updatedAt the server time, step 2', async () => {
    await assertSucceeds(updateDoc(ref(alice()), mark()));
    const s = (await getDoc(ref(alice()))).data().applyStarted;
    if (Object.keys(s).sort().join() !== 'at,cohort,step,updatedAt') throw new Error('stored shape');
  });
  test('later steps keep the first start time; every step 2 to 7 is allowed', async () => {
    await seedMarker({ cohort: 'cohort-2', at: OLD_AT, step: 2, updatedAt: OLD_AT });
    for (const step of [3, 4, 5, 6, 7, 2]) await assertSucceeds(updateDoc(ref(alice()), mark({ at: OLD_AT, step })));
  });
  test('a marker for another cohort is replaced, with a fresh start time', async () => {
    await seedMarker({ cohort: 'cohort-1', at: OLD_AT, step: 5, updatedAt: OLD_AT });
    await assertFails(updateDoc(ref(alice()), mark({ at: OLD_AT })));
    await assertSucceeds(updateDoc(ref(alice()), mark()));
  });
  test('the person may remove it, on its own', async () => {
    await seedMarker({ cohort: 'cohort-2', at: OLD_AT, step: 3, updatedAt: OLD_AT });
    await assertFails(updateDoc(ref(alice()), { applyStarted: deleteField(), city: 'Delhi' }));
    await assertSucceeds(updateDoc(ref(alice()), { applyStarted: deleteField() }));
  });
  test('an unrelated profile update passes with a marker stored', async () => {
    await seedMarker({ cohort: 'cohort-2', at: OLD_AT, step: 3, updatedAt: OLD_AT });
    await assertSucceeds(updateDoc(ref(alice()), { city: 'Delhi', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(alice()), { emailOptOut: true, emailOptOutAt: serverTimestamp() }));
  });
});

describe('applyStarted: refused', () => {
  test('on another person’s profile, by staff or the admin claim, unverified or signed out', async () => {
    await assertFails(updateDoc(ref(bob(), 'alice'), mark()));
    await assertFails(updateDoc(ref(admin(), 'alice'), mark()));
    await assertFails(updateDoc(ref(claimAdmin(), 'alice'), mark()));
    await assertFails(updateDoc(ref(unverified()), mark()));
    await assertFails(updateDoc(ref(anon(), 'alice'), mark()));
  });
  test('with anything else changed in the same write', async () => {
    await assertFails(updateDoc(ref(alice()), { ...mark(), city: 'Delhi' }));
    await assertFails(updateDoc(ref(alice()), { ...mark(), updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(alice()), { ...mark(), remindersSent: {} }));
  });
  test('extra or missing fields inside the marker (never answers)', async () => {
    await assertFails(updateDoc(ref(alice()), mark({ whyNow: 'my answer' })));
    await assertFails(updateDoc(ref(alice()), mark({ answers: { q1: 'x' } })));
    const m = mark().applyStarted; delete m.step;
    await assertFails(updateDoc(ref(alice()), { applyStarted: m }));
    await assertFails(updateDoc(ref(alice()), { applyStarted: 'cohort-2' }));
  });
  test('bad types and values', async () => {
    for (const step of [1, 8, 0, 2.5, '3', null]) await assertFails(updateDoc(ref(alice()), mark({ step })));
    await assertFails(updateDoc(ref(alice()), mark({ cohort: 2 })));
    await assertFails(updateDoc(ref(alice()), mark({ cohort: '../x' })));
    await assertFails(updateDoc(ref(alice()), mark({ at: 'today' })));
    await assertFails(updateDoc(ref(alice()), mark({ updatedAt: Timestamp.fromMillis(Date.now() - DAY) })));
  });
  test('a backdated first start, or a moved start later on', async () => {
    await assertFails(updateDoc(ref(alice()), mark({ at: OLD_AT })));
    await seedMarker({ cohort: 'cohort-2', at: OLD_AT, step: 2, updatedAt: OLD_AT });
    await assertFails(updateDoc(ref(alice()), mark({ step: 3 })));
    await assertFails(updateDoc(ref(alice()), mark({ at: Timestamp.fromMillis(Date.now() - 30 * DAY), step: 3 })));
  });
  test('a cohort that is closed, not open yet, or missing', async () => {
    await assertFails(updateDoc(ref(alice()), mark({ cohort: 'cohort-1' })));
    await assertFails(updateDoc(ref(alice()), mark({ cohort: 'cohort-9' })));
    await assertFails(updateDoc(ref(alice()), mark({ cohort: 'cohort-7' })));
  });
  test('on a new profile (the marker is only ever an update)', async () => {
    const db = as('carl', 'carl@example.com');
    await assertFails(setDoc(ref(db, 'carl'), { name: 'Carl', journeyStep: 1, createdAt: serverTimestamp(), ...mark() }));
    await assertSucceeds(setDoc(ref(db, 'carl'), { name: 'Carl', journeyStep: 1, createdAt: serverTimestamp() }));
  });
});
