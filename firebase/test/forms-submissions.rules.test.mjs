// The website's public forms with no sign in (website branch ui/v2.14): an anonymous create in submissions/{id} with
// exactly type, status, name, email, answers, consents, createdAt and optionally ref and page. No uid, no public read,
// update or delete. The rule is SUBMISSIONS in firestore.rules; this file holds the no-account shape.
// Emulator only (demo-aisin). From firebase/test: node --import ./sign-in-default.mjs --test forms-submissions.rules.test.mjs
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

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
beforeEach(async () => { await env.clearFirestore(); });

const anon = () => env.unauthenticatedContext().firestore();
let n = 0;
const sid = () => `Sub${String(n++).padStart(17, '0')}`;   // a 20 character auto id
const good = (o = {}) => ({
  type: 'contact', status: 'new', name: 'Priya Raghavan', email: 'priya@example.com',
  answers: { role: 'Student', topic: 'Courses', message: 'Hello' },
  consents: { privacy: true, updates: false, at: serverTimestamp() }, createdAt: serverTimestamp(), ...o,
});
const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };
const put = (d, id = sid()) => setDoc(doc(anon(), 'submissions', id), d);

describe('submissions: anonymous create, allowed shapes', () => {
  test('the seven fields', () => assertSucceeds(put(good())));
  test('with ref and page', () => assertSucceeds(put(good({ ref: 'CON-4K7Q', page: '/contact' }))));
  test('a name of 100 and an email of 254 characters', () => assertSucceeds(put(good({ name: 'x'.repeat(100), email: `${'a'.repeat(242)}@example.com` }))));
});

describe('submissions: anonymous create, refused shapes', () => {
  for (const k of ['type', 'status', 'name', 'email', 'answers', 'consents', 'createdAt']) test(`without ${k}`, () => assertFails(put(without(good(), k))));
  test('a uid with no account', () => assertFails(put(good({ uid: 'someone' }))));
  test('an extra field', () => assertFails(put(good({ assignee: 'me' }))));
  test('status other than new', () => assertFails(put(good({ status: 'done' }))));
  test('createdAt not the request time', () => assertFails(put(good({ createdAt: Timestamp.fromMillis(Date.now() - 60000) }))));
  test('consents.at not the request time', () => assertFails(put(good({ consents: { privacy: true, at: Timestamp.fromMillis(0) } }))));
  test('no privacy consent', () => assertFails(put(good({ consents: { privacy: false, at: serverTimestamp() } }))));
  test('a name over 100', () => assertFails(put(good({ name: 'x'.repeat(101) }))));
  test('an empty name', () => assertFails(put(good({ name: '' }))));
  test('an email over 254', () => assertFails(put(good({ email: `${'a'.repeat(243)}@example.com` }))));
  test('a page over 200', () => assertFails(put(good({ page: `/${'p'.repeat(200)}` }))));
  test('a ref of another type', () => assertFails(put(good({ ref: 'ADV-4K7Q' }))));
  test('an answer over its limit', () => assertFails(put(good({ answers: { role: 'Student', topic: 'Courses', message: 'x'.repeat(4001) } }))));
  test('an answer key the form does not have', () => assertFails(put(good({ answers: { role: 'Student', topic: 'Courses', message: 'Hi', extra: 'x' } }))));
  test('answers not a map', () => assertFails(put(good({ answers: 'x' }))));
  test('an unknown type', () => assertFails(put(good({ type: 'spam' }))));
  test('an id the writer picks', () => assertFails(put(good(), 'aaaa')));
});

describe('submissions: nothing else for the public', () => {
  test('no read, list, update or delete', async () => {
    const id = sid();
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'submissions', id), { ...good(), createdAt: new Date(), consents: { privacy: true, at: new Date() } }));
    await assertFails(getDoc(doc(anon(), 'submissions', id)));
    await assertFails(getDocs(collection(anon(), 'submissions')));
    await assertFails(updateDoc(doc(anon(), 'submissions', id), { status: 'done' }));
    await assertFails(deleteDoc(doc(anon(), 'submissions', id)));
  });
});
