// Seats per track (cohorts/{id}.tracks[i].seats) and Email saved replies (savedReplies/{id}), Admin v3 backend steps 1
// and 2 (docs/build/ADMIN-V3-BACKEND-PLAN.md 1.1 and 1.4). Emulator only (demo- project). From the repo root:
//   npm run test:rules
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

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

const staff = (role, extra = {}) => ({ role, canShortlist: false, email: `${role}@example.com`, addedBy: 'boss', at: Timestamp.now(), ...extra });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'staff', 'boss'), staff('admin'));
    await setDoc(doc(db, 'staff', 'rev'), staff('reviewer'));
    await setDoc(doc(db, 'staff', 'opAll'), staff('operator', { powers: { '*': ['inbox'] } }));
    await setDoc(doc(db, 'staff', 'opCohort'), staff('operator', { powers: { 'cohort-2': ['inbox', 'settings'] } }));
    await setDoc(doc(db, 'cohorts', 'cohort-2'), { name: 'Cohort 2', system: 'v2', tracks: [{ id: 'technical', name: 'Technical' }, { id: 'governance', name: 'Governance' }] });
    await setDoc(doc(db, 'savedReplies', 'deadline'), { title: 'Deadline', body: 'It closes on {close date}.', updatedAt: Timestamp.now(), updatedBy: 'boss' });
  });
});

const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const tracks = (seatsT, seatsG) => [
  { id: 'technical', name: 'Technical', ...(seatsT === undefined ? {} : { seats: seatsT }) },
  { id: 'governance', name: 'Governance', ...(seatsG === undefined ? {} : { seats: seatsG }) },
];
const setSeats = (db, t) => setDoc(doc(db, 'cohorts', 'cohort-2'), { tracks: t }, { merge: true });

describe('seats per track', () => {
  test('an admin sets seats 20 and 15', async () => { await ok(setSeats(as('boss'), tracks(20, 15))); });
  test('an admin clears seats (field removed)', async () => { await ok(setSeats(as('boss'), tracks(undefined, 15))); });
  for (const [why, v] of [['0', 0], ['501', 501], ['a string', '20'], ['a fraction', 20.5], ['negative', -3]]) {
    test(`seats ${why} is refused`, async () => { await no(setSeats(as('boss'), tracks(v, 15))); });
  }
  test('an operator with the settings power cannot write seats from the browser', async () => { await no(setSeats(as('opCohort'), tracks(20, 15))); });
  test('a reviewer cannot write seats', async () => { await no(setSeats(as('rev'), tracks(20, 15))); });
  test('anyone signed in reads seats (not secret)', async () => { await ok(getDoc(doc(as('member'), 'cohorts', 'cohort-2'))); });
});

const reply = (uid, extra = {}) => ({ title: 'Link to apply', body: 'Hello {first name}, here is the link.', keywords: ['link', 'apply'], order: 1, updatedAt: serverTimestamp(), updatedBy: uid, ...extra });
const put = (uid, id, d) => setDoc(doc(as(uid), 'savedReplies', id), d);

describe('saved replies', () => {
  test('an admin creates, edits and deletes a reply', async () => {
    await ok(put('boss', 'link', reply('boss')));
    await ok(put('boss', 'link', reply('boss', { title: 'Apply link' })));
    await ok(deleteDoc(doc(as('boss'), 'savedReplies', 'link')));
  });
  test('an operator with inbox for every cohort writes', async () => { await ok(put('opAll', 'link', reply('opAll'))); });
  test('an operator with inbox for one cohort only cannot write', async () => { await no(put('opCohort', 'link', reply('opCohort'))); });
  test('a reviewer reads but cannot write', async () => {
    await ok(getDoc(doc(as('rev'), 'savedReplies', 'deadline')));
    await no(put('rev', 'link', reply('rev')));
  });
  test('a member and a guest cannot read', async () => {
    await no(getDoc(doc(as('member'), 'savedReplies', 'deadline')));
    await no(getDoc(doc(env.unauthenticatedContext().firestore(), 'savedReplies', 'deadline')));
  });
  const BAD = {
    'an empty title': { title: '' },
    'a title over 80': { title: 'x'.repeat(81) },
    'a body over 5000': { body: 'x'.repeat(5001) },
    'an html field': { html: '<b>x</b>' },
    '11 keywords': { keywords: Array.from({ length: 11 }, (_, i) => `k${i}`) },
    'a keyword over 40': { keywords: ['x'.repeat(41)] },
    'a keyword that is a number (10th place)': { keywords: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 5] },
    'order 1000': { order: 1000 },
    'updatedBy someone else': { updatedBy: 'other' },
    'a client time': { updatedAt: Timestamp.now() },
  };
  for (const [why, extra] of Object.entries(BAD)) {
    test(`refused: ${why}`, async () => { await no(put('boss', 'bad', reply('boss', extra))); });
  }
  test('a missing body is refused', async () => {
    const d = reply('boss'); delete d.body;
    await no(put('boss', 'bad', d));
  });
});
