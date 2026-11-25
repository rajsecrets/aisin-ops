// AISIN Forms rules (firestore.rules, the AISIN FORMS block; ENGINEERING-DOCS-FORMS.md 3.2 cases 27 to 29).
// Emulator only (demo-aisin). From firebase/test: node --import ./sign-in-default.mjs --test forms.rules.test.mjs
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: RULES } });
});
after(async () => { await env?.cleanup(); });

const V = { email_verified: true };
const as = (uid, token = V) => env.authenticatedContext(uid, token).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const FORM = { title: 'Week 3 feedback', cohortId: 'c1', who: 'cohort', access: { ed1: 'edit', res1: 'results', grp1: 'resultsGroup', view1: 'view' }, shareUids: ['ed1', 'res1', 'grp1', 'view1'], liveVersion: 1, state: 'Live', answerCount: 0 };

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'forms/f1'), FORM);
    await setDoc(doc(db, 'forms/f1/versions/1'), { version: 1, sections: [], questions: [] });
    await setDoc(doc(db, 'forms/f2'), { title: 'Other', access: {}, shareUids: [], liveVersion: null });
    await setDoc(doc(db, 'staff/op1'), { role: 'operator', powers: { c1: ['forms'] } });
    await setDoc(doc(db, 'staff/op2'), { role: 'operator', powers: { c9: ['forms'] } });
    await setDoc(doc(db, 'cohorts/c1'), { name: 'Cohort 2' });
    await setDoc(doc(db, 'formAnswers/f1_x'), { formId: 'f1', answers: {} });
    await setDoc(doc(db, 'formRate/addrMinute_x_1'), { count: 1 });
  });
});

describe('forms/{formId} (27)', () => {
  for (const uid of ['ed1', 'res1', 'grp1', 'view1']) test(`get by the ${uid.replace(/1$/, '')} role`, () => assertSucceeds(getDoc(doc(as(uid), 'forms/f1'))));
  test('get by an operator with forms in the cohort', () => assertSucceeds(getDoc(doc(as('op1'), 'forms/f1'))));
  test('get by an admin', () => assertSucceeds(getDoc(doc(as('ad1', { ...V, admin: true }), 'forms/f1'))));
  test('get with no role: denied', () => assertFails(getDoc(doc(as('nobody'), 'forms/f1'))));
  test('get by an operator of another cohort: denied', () => assertFails(getDoc(doc(as('op2'), 'forms/f1'))));
  test('get with an unverified email: denied', () => assertFails(getDoc(doc(as('ed1', { email_verified: false }), 'forms/f1'))));
  test('get with no account: denied (open forms load through formLoad)', () => assertFails(getDoc(doc(anon(), 'forms/f1'))));
  test('list through shareUids: allowed', () => assertSucceeds(getDocs(query(collection(as('res1'), 'forms'), where('shareUids', 'array-contains', 'res1')))));
  test('list with no filter by a non-admin: denied', () => assertFails(getDocs(collection(as('res1'), 'forms'))));
  test('list with no filter by an admin: allowed', () => assertSucceeds(getDocs(collection(as('ad1', { ...V, admin: true }), 'forms'))));
  test('no browser writes a form, editor or admin', async () => {
    await assertFails(updateDoc(doc(as('ed1'), 'forms/f1'), { title: 'x' }));
    await assertFails(setDoc(doc(as('ad1', { ...V, admin: true }), 'forms/f3'), { title: 'x' }));
    await assertFails(deleteDoc(doc(as('ad1', { ...V, admin: true }), 'forms/f1')));
  });
});

describe('forms/{formId}/versions (28)', () => {
  test('read by a viewer: allowed', () => assertSucceeds(getDoc(doc(as('view1'), 'forms/f1/versions/1'))));
  test('read by a respondent with no role: denied', () => assertFails(getDoc(doc(as('m1'), 'forms/f1/versions/1'))));
  test('written by anyone: denied', async () => {
    await assertFails(setDoc(doc(as('ed1'), 'forms/f1/versions/2'), { version: 2 }));
    await assertFails(updateDoc(doc(as('ad1', { ...V, admin: true }), 'forms/f1/versions/1'), { version: 9 }));
  });
});

describe('server only (29)', () => {
  for (const p of ['formAnswers/f1_x', 'formAnswersPrivate/f1_x', 'formRate/addrMinute_x_1']) {
    test(`${p.split('/')[0]}: no read or write, admin included`, async () => {
      const admin = as('ad1', { ...V, admin: true });
      await assertFails(getDoc(doc(admin, p)));
      await assertFails(getDoc(doc(as('ed1'), p)));
      await assertFails(setDoc(doc(admin, p), { a: 1 }));
      await assertFails(setDoc(doc(anon(), p), { a: 1 }));
    });
  }
});
