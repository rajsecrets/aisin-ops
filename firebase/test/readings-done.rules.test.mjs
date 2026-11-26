// Member Today A (25 Nov 2026, docs/build/ADMIN-V3-DESIGN-FIX-PLAN.md): the ticks a participant makes on Today live on
// her own member record as readingsDone, a small map of tick id -> true. The narrowest write: only her own open record,
// only that map (and the server time), only known tick ids (c{class}r{reading} or c{class}row, class and reading 1 to
// 20), only the value true, at most 100. An untick deletes the id. Nobody else writes it, admins included.
// Emulator only (demo- project). From the repo root: npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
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

const C = 'cohort-2';
const as = (uid, verified = true) => env.authenticatedContext(uid, { email: `${uid}@example.org`, email_verified: verified }).firestore();
const member = (uid, o = {}) => ({ cohortId: C, uid, role: 'participant', trackId: 'technical', status: 'OnTrack', groupId: 'grp-a',
  availability: ['wed-20:00'], tz: 'Asia/Kolkata', createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...o });
const tick = (who, id, fields) => updateDoc(doc(as(who), 'members', id), { ...fields, updatedAt: serverTimestamp() });
const mine = (fields, who = 'pat') => tick(who, `${C}_pat`, fields);

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'staff', 'boss'), { role: 'admin', canShortlist: true, email: 'boss@example.org', addedBy: 'root', at: Timestamp.now() });
    await setDoc(doc(db, 'members', `${C}_pat`), member('pat'));
    await setDoc(doc(db, 'members', `${C}_dev`), member('dev'));
    await setDoc(doc(db, 'members', `${C}_gone`), member('gone', { status: 'Withdrew' }));
    await setDoc(doc(db, 'members', `${C}_fac`), member('fac', { role: 'facilitator', status: 'Active' }));
  });
});

test('she ticks and unticks a reading and her row, one field at a time, and reads them back', async () => {
  await ok(mine({ 'readingsDone.c3r1': true }));
  await ok(mine({ 'readingsDone.c3row': true }));
  await ok(mine({ 'readingsDone.c3r1': deleteField() }));
  const snap = await getDoc(doc(as('pat'), 'members', `${C}_pat`));
  if (JSON.stringify(snap.data().readingsDone) !== '{"c3row":true}') throw new Error(`readingsDone is ${JSON.stringify(snap.data().readingsDone)}`);
  await ok(mine({ readingsDone: {} }));
});

test('the edges of a tick id: class and reading 1 to 20, or row', async () => {
  for (const id of ['c1r1', 'c20r20', 'c9r10', 'c6row', 'c12r19']) await ok(mine({ [`readingsDone.${id}`]: true }));
  for (const id of ['c0r1', 'c21r1', 'c1r0', 'c1r21', 'c3', 'r1', 'c3rowx', 'c03r1', 'C3r1', 'c3r1 ', 'c3-row', 'admin', 'c3r1,c3r2']) {
    await no(mine({ [`readingsDone.${id}`]: true }));
  }
});

test('a tick is only true: no false, number, text, time or map', async () => {
  for (const v of [false, 1, 'yes', null, serverTimestamp(), { at: 1 }, [true]]) await no(mine({ 'readingsDone.c3r1': v }));
  await no(mine({ readingsDone: ['c3r1'] }));
  await no(mine({ readingsDone: 'c3r1' }));
});

test('at most 100 ticks', async () => {
  const ids = [];
  for (let c = 1; c <= 20 && ids.length < 101; c++) for (let r = 1; r <= 20 && ids.length < 101; r++) ids.push(`c${c}r${r}`);
  const map = (n) => Object.fromEntries(ids.slice(0, n).map((k) => [k, true]));
  await ok(mine({ readingsDone: map(100) }));
  await no(mine({ readingsDone: map(101) }));
});

test('only her own open record: never another member, a closed record, unverified, a facilitator or an admin', async () => {
  await no(tick('pat', `${C}_dev`, { 'readingsDone.c3r1': true }));
  await no(tick('dev', `${C}_pat`, { 'readingsDone.c3r1': true }));
  await no(tick('gone', `${C}_gone`, { 'readingsDone.c3r1': true }));
  await no(updateDoc(doc(as('pat', false), 'members', `${C}_pat`), { 'readingsDone.c3r1': true, updatedAt: serverTimestamp() }));
  await no(tick('fac', `${C}_pat`, { 'readingsDone.c3r1': true }));
  await no(tick('boss', `${C}_pat`, { 'readingsDone.c3r1': true }));
  await no(updateDoc(doc(env.unauthenticatedContext().firestore(), 'members', `${C}_pat`), { 'readingsDone.c3r1': true, updatedAt: serverTimestamp() }));
});

test('a tick needs the server time and carries nothing else', async () => {
  await no(updateDoc(doc(as('pat'), 'members', `${C}_pat`), { 'readingsDone.c3r1': true }));
  await no(updateDoc(doc(as('pat'), 'members', `${C}_pat`), { 'readingsDone.c3r1': true, updatedAt: Timestamp.fromMillis(0) }));
  await no(mine({ 'readingsDone.c3r1': true, status: 'Certified' }));
  await no(mine({ 'readingsDone.c3r1': true, groupId: 'grp-b' }));
  await no(mine({ 'readingsDone.c3r1': true, readingsSeen: { c3r1: true } }));
  await no(setDoc(doc(as('pat'), 'members', `${C}_new`), member('pat', { readingsDone: { c3r1: true } })));
});
