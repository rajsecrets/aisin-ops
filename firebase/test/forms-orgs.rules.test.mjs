// Firestore rules tests for the forms that replaced Airtable (contact, hub-join, group-docs, uni-group) and the
// organisations directory, orgs/{slug}. Emulator only (demo-aisin). From the repo root: npm run test:rules

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
// v2.10 (red team B3): submissions take only Firestore auto ids (20 letters and digits); sid('s1') is a fixed one
const sid = (s) => (String(s).replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(20)).slice(0, 20);

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const org = (o = {}) => ({ name: 'Aapti Institute', slug: 'aapti-institute', type: 'think-tank', city: 'Bengaluru', website: 'https://aapti.in',
  description: '', focus: ['AI governance'], status: 'published', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...o });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'orgs', 'aapti-institute'), org({ createdAt: Timestamp.now(), updatedAt: Timestamp.now() }));
    await setDoc(doc(db, 'orgs', 'apart-research'), org({ name: 'Apart Research', slug: 'apart-research', type: 'international', status: 'hidden', createdAt: Timestamp.now(), updatedAt: Timestamp.now() }));
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const user = (uid = 'alice') => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const admin = () => env.authenticatedContext('boss', { email: 'boss@example.com', email_verified: true, admin: true }).firestore();
const reviewer = () => env.authenticatedContext('rev', { email: 'rev@example.com', email_verified: true, reviewer: true }).firestore();

const sub = (type, answers, o = {}) => ({ type, status: 'new', name: 'Priya Raghavan', email: 'priya@example.com', answers,
  consents: { privacy: true, updates: false, at: serverTimestamp() }, createdAt: serverTimestamp(), ...o });
const GOOD = {
  contact: [{ role: 'PhD student at IIT Delhi', link: 'https://example.com', topic: 'Just stay in touch', message: 'Hello.' }, 'CON-4K7Q'],
  'hub-join': [{ hub: 'nita', affiliation: 'NIT Agartala', stage: 'Undergraduate', looking: 'Just exploring', why: 'Curious.' }, 'HUB-4K7Q'],
  'group-docs': [{ group: 'AI Safety DU', city: 'Delhi', docs: 'AI Safety Atlas' }, 'DOC-4K7Q'],
  'uni-group': [{ whatsapp: '+91 98765 43210', university: 'IIT Madras', city: 'Chennai, Tamil Nadu', plan: 'A reading group.', whyYou: 'I run the AI club.' }, 'UNI-4K7Q'],
};

describe('the forms that replaced Airtable', () => {
  test('each type: anyone may send a well-formed one, with its own reference prefix', async () => {
    let i = 0;
    for (const [type, [a, ref]] of Object.entries(GOOD)) {
      await assertSucceeds(setDoc(doc(anon(), 'submissions', sid('ok' + i++)), sub(type, a, { ref, page: '/x' })));
      await assertFails(setDoc(doc(anon(), 'submissions', sid('bad' + i++)), sub(type, a, { ref: 'ADV-4K7Q' })));
    }
  });
  test('required answers, unknown keys and limits are refused', async () => {
    const db = anon();
    await assertFails(setDoc(doc(db, 'submissions', sid('c1')), sub('contact', { role: 'x', topic: 'y' })));                       // no message
    await assertFails(setDoc(doc(db, 'submissions', sid('c2')), sub('contact', { ...GOOD.contact[0], stuck: 'x' })));               // a key of another type
    await assertFails(setDoc(doc(db, 'submissions', sid('c3')), sub('contact', { ...GOOD.contact[0], message: 'x'.repeat(4001) })));
    await assertFails(setDoc(doc(db, 'submissions', sid('h1')), sub('hub-join', { ...GOOD['hub-join'][0], hub: 'mumbai' })));        // not a hub
    await assertFails(setDoc(doc(db, 'submissions', sid('h2')), sub('hub-join', (({ hub, ...r }) => r)(GOOD['hub-join'][0]))));      // no hub
    await assertFails(setDoc(doc(db, 'submissions', sid('d1')), sub('group-docs', { group: 'G', city: 'C' })));                     // no docs
    await assertFails(setDoc(doc(db, 'submissions', sid('u1')), sub('uni-group', { ...GOOD['uni-group'][0], whatsapp: 'call me' })));
    await assertFails(setDoc(doc(db, 'submissions', sid('u2')), sub('uni-group', { ...GOOD['uni-group'][0], whatsapp: 12345678 })));
    await assertFails(setDoc(doc(db, 'submissions', sid('x1')), sub('newsletter', {})));                                           // not a type
  });
  test('staff read them; visitors do not', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'submissions', sid('s1')), sub('contact', GOOD.contact[0], { consents: { privacy: true, at: Timestamp.now() }, createdAt: Timestamp.now() })); });
    await assertSucceeds(getDoc(doc(reviewer(), 'submissions', sid('s1'))));
    await assertFails(getDoc(doc(anon(), 'submissions', sid('s1'))));
    await assertFails(getDoc(doc(user(), 'submissions', sid('s1'))));
  });
});

describe('orgs/{slug}', () => {
  test('anyone may get and list published orgs, and only with a published query', async () => {
    for (const db of [anon(), user()]) {
      await assertSucceeds(getDoc(doc(db, 'orgs', 'aapti-institute')));
      await assertSucceeds(getDocs(query(collection(db, 'orgs'), where('status', '==', 'published'))));
      await assertFails(getDoc(doc(db, 'orgs', 'apart-research')));
      await assertFails(getDocs(collection(db, 'orgs')));
    }
    await assertSucceeds(getDocs(collection(admin(), 'orgs')));
    await assertSucceeds(getDoc(doc(admin(), 'orgs', 'apart-research')));
  });
  test('admins create, update and delete; nobody else writes', async () => {
    const n = org({ name: 'Esya Centre', slug: 'esya-centre' });
    for (const db of [anon(), user(), reviewer()]) {
      await assertFails(setDoc(doc(db, 'orgs', 'esya-centre'), n));
      await assertFails(updateDoc(doc(db, 'orgs', 'aapti-institute'), { status: 'hidden', updatedAt: serverTimestamp() }));
      await assertFails(deleteDoc(doc(db, 'orgs', 'aapti-institute')));
    }
    await assertSucceeds(setDoc(doc(admin(), 'orgs', 'esya-centre'), n));
    await assertSucceeds(updateDoc(doc(admin(), 'orgs', 'aapti-institute'), { status: 'hidden', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(admin(), 'orgs', 'apart-research')));
  });
  test('strict shape', async () => {
    const db = admin();
    const bad = [
      ['x-1', org({ slug: 'x-2' }), 'slug is the id'],
      ['Bad Slug', org({ slug: 'Bad Slug' }), 'slug format'],
      ['x', org({ slug: 'x', type: 'company' }), 'type'],
      ['x', org({ slug: 'x', website: 'http://aapti.in' }), 'https only'],
      ['x', org({ slug: 'x', status: 'draft' }), 'status'],
      ['x', org({ slug: 'x', focus: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }), 'at most 6 focus areas'],
      ['x', org({ slug: 'x', focus: [''] }), 'empty focus'],
      ['x', org({ slug: 'x', logoUrl: 'javascript:alert(1)' }), 'logo url'],
      // F13: protocol-relative and backslash forms load from another host
      ['x', org({ slug: 'x', logoUrl: '//evil.example/x.png' }), 'logo url: protocol-relative'],
      ['x', org({ slug: 'x', logoUrl: '/\\evil.example/x.png' }), 'logo url: slash backslash'],
      ['x', org({ slug: 'x', logoUrl: '/\t/evil.example/x.png' }), 'logo url: a tab the browser strips'],
      ['x', org({ slug: 'x', logoUrl: '///evil.example/x.png' }), 'logo url: three slashes'],
      ['x', org({ slug: 'x', logoUrl: 'http://evil.example/x.png' }), 'logo url: http'],
      ['x', org({ slug: 'x', logoUrl: '/' }), 'logo url: a bare slash'],
      ['x', org({ slug: 'x', email: 'a@b.c' }), 'unknown key'],
      ['x', org({ slug: 'x', name: '' }), 'name'],
      ['x', org({ slug: 'x', createdAt: Timestamp.now() }), 'createdAt is server time'],
    ];
    for (const [id, d, why] of bad) await assertFails(setDoc(doc(db, 'orgs', id), d), why);
    await assertSucceeds(setDoc(doc(db, 'orgs', 'x'), org({ slug: 'x', logoUrl: '/assets/partners/a.png', website: '', submissionId: 'abc' })));
    await assertSucceeds(setDoc(doc(db, 'orgs', 'y'), org({ slug: 'y', logoUrl: 'https://cdn.example.org/logo.png' })), 'an https logo');
    await assertSucceeds(setDoc(doc(db, 'orgs', 'z'), org({ slug: 'z', logoUrl: '/assets/_r/logo-1a2b.png?v=2' })), 'a site path with a query');
    await assertFails(updateDoc(doc(db, 'orgs', 'aapti-institute'), { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }), 'createdAt is kept');
    await assertFails(updateDoc(doc(db, 'orgs', 'aapti-institute'), { name: 'New' }), 'updatedAt on every write');
  });
});

// admin-orgs.html (firebase/firebase-orgs-admin.js): the list, the starter import, publish and hide, and Approve into
// directory, written exactly as the page writes them. No rule change was needed for any of these.
describe('the directory admin page', () => {
  const ORG_SUB = { orgName: 'Kerala Responsible AI Lab', kind: 'Responsible AI initiative', city: 'Kochi', website: 'https://example.com/krail',
    oneLine: 'Workshops on safe and fair AI.', role: 'Founder', listOk: true };
  const addSub = async (id, o = {}) => env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'submissions', sid(id)), { ...sub('org', ORG_SUB, { ref: 'ORG-7K2Q', page: '/add-organisation' }), consents: { privacy: true, at: Timestamp.now() }, createdAt: Timestamp.now(), ...o });
  });
  const entry = (slug, o = {}) => org({ name: slug, slug, type: 'community', city: 'Kochi', website: '', focus: [], ...o });

  test('admins list every org and the org requests; reviewers see the requests only', async () => {
    await addSub('s1');
    const all = await assertSucceeds(getDocs(collection(admin(), 'orgs')));
    if (all.size !== 2) throw new Error(`expected 2 orgs, got ${all.size}`);
    await assertSucceeds(getDocs(query(collection(admin(), 'submissions'), where('type', '==', 'org'))));
    await assertFails(getDocs(collection(reviewer(), 'orgs')));
    await assertSucceeds(getDocs(query(collection(reviewer(), 'submissions'), where('type', '==', 'org'))));
  });
  test('import: a batch of ten creates, as the signed-in admin; a reviewer cannot', async () => {
    const write = async (db, prefix) => { const b = writeBatch(db); for (let i = 0; i < 10; i++) b.set(doc(db, 'orgs', `${prefix}-${i}`), entry(`${prefix}-${i}`)); return b.commit(); };
    await assertFails(write(reviewer(), 'r'));
    await assertSucceeds(write(admin(), 'starter'));
    // a slug that exists is never overwritten by a create (createdAt is kept by the rules, so a fresh one fails)
    await assertFails(setDoc(doc(admin(), 'orgs', 'aapti-institute'), org()));
  });
  test('publish and hide: the whole document again with the createdAt it had', async () => {
    const db = admin(), before = (await getDoc(doc(db, 'orgs', 'apart-research'))).data();
    await assertSucceeds(setDoc(doc(db, 'orgs', 'apart-research'), { ...before, status: 'published', updatedAt: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(db, 'orgs', 'apart-research'), { ...before, status: 'hidden', description: 'Edited.', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(reviewer(), 'orgs', 'apart-research'), { ...before, status: 'published', updatedAt: serverTimestamp() }));
  });
  test('Approve into directory: the org, the request marked done and a note, in one batch', async () => {
    await addSub('s2');
    const approve = (db, uid, slug) => {
      const b = writeBatch(db);
      b.set(doc(db, 'orgs', slug), entry(slug, { name: 'Kerala Responsible AI Lab', website: 'https://example.com/krail', description: 'Workshops on safe and fair AI.', submissionId: 's2' }));
      b.update(doc(db, 'submissions', sid('s2')), { status: 'done', updatedAt: serverTimestamp() });
      b.set(doc(collection(db, 'submissions', sid('s2'), 'notes')), { text: `Approved into the directory as /orgs (${slug}).`, by: uid, byName: 'Kavya Rao', at: serverTimestamp() });
      return b.commit();
    };
    await assertFails(approve(reviewer(), 'rev', 'kerala-responsible-ai-lab'), 'reviewers cannot add to the directory');
    await assertSucceeds(approve(admin(), 'boss', 'kerala-responsible-ai-lab'));
    const s = (await getDoc(doc(admin(), 'submissions', sid('s2')))).data();
    if (s.status !== 'done') throw new Error('the request is done');
    const o = (await getDoc(doc(anon(), 'orgs', 'kerala-responsible-ai-lab'))).data();
    if (o.status !== 'published' || o.submissionId !== 's2') throw new Error('the org is published and points at its request');
  });
});
