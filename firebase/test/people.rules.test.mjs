// People gallery (Community, Admin v3 night task 3, 24 Nov 2026): who reads which profile, the owner's writes, open
// views, consent, reports and appeals. LOCAL rules only, not deployed. Emulator only (demo- project).
// From the repo root: npm run test:rules
import assert from 'node:assert/strict';
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, Timestamp, updateDoc, where } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const T = () => Timestamp.now();
const NAMES = [['priya', 'Priya Sharma'], ['sneha', 'Sneha Pillai'], ['kabir', 'Kabir Shah'], ['dev', 'Dev Nair'], ['mira', 'Mira Rao']];
const prof = (name, visibility, extra = {}) => ({ name, visibility, paused: false, fields: { city: true }, city: 'Pune', exp: ['Evals'], updatedAt: T(), ...extra });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'staff', 'boss'), { role: 'admin', canShortlist: false, email: 'boss@example.com', addedBy: 'boss', at: T() });
    for (const [u, name] of NAMES) await setDoc(doc(db, 'galleryAccess', u), { member: true, paused: false, name });
    await setDoc(doc(db, 'galleryAccess', 'bot'), { member: true, paused: true, name: 'Bot' });
    await setDoc(doc(db, 'groups', 'gD'), { memberUids: ['priya', 'sneha'], facilitatorUids: [] });
    await setDoc(doc(db, 'groups', 'gB'), { memberUids: ['kabir'], facilitatorUids: [] });
    await setDoc(doc(db, 'galleryProfiles', 'dev'), prof('Dev Nair', 'everyone'));
    await setDoc(doc(db, 'galleryProfiles', 'sneha'), prof('Sneha Pillai', 'group', { groupId: 'gD' }));
    await setDoc(doc(db, 'galleryProfiles', 'kabir'), prof('Kabir Shah', 'group', { groupId: 'gB' }));
    await setDoc(doc(db, 'galleryLinks', 'dev'), { link: 'https://github.com/dev', updatedAt: T() });
  });
});

const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const P = (db, uid) => doc(db, 'galleryProfiles', uid);

describe('people gallery: reading', () => {
  test('a member reads a profile that chose everyone', async () => { await ok(getDoc(P(as('priya'), 'dev'))); });
  test('a member of the group reads a group-only profile; another group does not', async () => {
    await ok(getDoc(P(as('priya'), 'sneha')));
    await no(getDoc(P(as('priya'), 'kabir')));
  });
  test('someone signed in who is not a member reads nothing', async () => { await no(getDoc(P(as('stranger'), 'dev'))); });
  test('a paused account reads nothing', async () => { await no(getDoc(P(as('bot'), 'dev'))); });
  test('an unverified email reads nothing', async () => { await no(getDoc(P(env.authenticatedContext('priya', { email: 'p@example.com', email_verified: false }).firestore(), 'dev'))); });
  test('signed out reads nothing', async () => { await no(getDoc(P(env.unauthenticatedContext().firestore(), 'dev'))); });
  test('lists: everyone at 24 a page; more than 24, or no limit, is refused', async () => {
    const c = collection(as('priya'), 'galleryProfiles');
    await ok(getDocs(query(c, where('visibility', '==', 'everyone'), where('paused', '==', false), limit(24))));
    await no(getDocs(query(c, where('visibility', '==', 'everyone'), where('paused', '==', false), limit(25))));
    await no(getDocs(query(c, where('visibility', '==', 'everyone'), where('paused', '==', false))));
    await no(getDocs(query(c, where('visibility', '==', 'everyone'), limit(24))), 'S21: a list that does not leave out paused profiles');
    await no(getDocs(query(c, limit(24))), 'a list that could include group-only profiles of other groups');
  });
  test('lists: my group\'s group-only profiles, never another group\'s', async () => {
    const c = collection(as('priya'), 'galleryProfiles');
    await ok(getDocs(query(c, where('visibility', '==', 'group'), where('groupId', '==', 'gD'), where('paused', '==', false), limit(24))));
    await no(getDocs(query(c, where('visibility', '==', 'group'), where('groupId', '==', 'gB'), where('paused', '==', false), limit(24))));
  });
  test('links: only the owner and admins read them; members get them through the server', async () => {
    await no(getDoc(doc(as('priya'), 'galleryLinks', 'dev')));
    await ok(getDoc(doc(as('dev'), 'galleryLinks', 'dev')));
    await ok(getDoc(doc(as('boss'), 'galleryLinks', 'dev')));
  });
  test('S10: a server-paused member\'s profile is not readable by others, marked or not', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore();
      await setDoc(doc(db, 'galleryProfiles', 'sneha'), { ...prof('Sneha Pillai', 'held', { groupId: 'gD' }), heldVisibility: 'group' });
      await setDoc(doc(db, 'galleryProfiles', 'mira'), { ...prof('Mira Rao', 'held'), heldVisibility: 'everyone' });
      await setDoc(doc(db, 'galleryAccess', 'dev'), { member: true, paused: true, name: 'Dev Nair' });
    });
    await no(getDoc(P(as('priya'), 'sneha')), 'the profile the server marked');
    await no(getDoc(P(as('priya'), 'dev')), 'the access the server paused, profile not yet marked');
    await ok(getDoc(P(as('boss'), 'sneha')), 'admins still see it');
    await ok(getDoc(P(as('sneha'), 'sneha')), 'the owner still sees their own');
    const l = await getDocs(query(collection(as('priya'), 'galleryProfiles'), where('visibility', '==', 'everyone'), where('paused', '==', false), limit(24)));
    assert.equal(l.docs.some((d) => d.id === 'mira'), false, 'a held profile never comes back in a list');
  });
  test('S21: a profile its owner paused never comes back in a list, and every profile carries paused', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'galleryProfiles', 'mira'), prof('Mira Rao', 'everyone', { paused: true })); });
    const l = await getDocs(query(collection(as('priya'), 'galleryProfiles'), where('visibility', '==', 'everyone'), where('paused', '==', false), limit(24)));
    assert.equal(l.docs.some((d) => d.id === 'mira'), false);
    assert.equal(l.docs.some((d) => d.id === 'dev'), true);
    await no(getDoc(P(as('priya'), 'mira')), 'nor opened by id');
    const { paused, ...noPaused } = prof('Priya Sharma', 'everyone');
    await no(setDoc(P(as('priya'), 'priya'), { ...noPaused, updatedAt: serverTimestamp() }), 'a profile without paused is refused');
    await ok(setDoc(P(as('priya'), 'priya'), { ...prof('Priya Sharma', 'everyone', { paused: true }), updatedAt: serverTimestamp() }), 'the owner may pause');
  });
  test('nobody writes galleryAccess from a browser', async () => {
    await no(setDoc(doc(as('bot'), 'galleryAccess', 'bot'), { member: true, paused: false }));
    await no(setDoc(doc(as('stranger'), 'galleryAccess', 'stranger'), { member: true }));
  });
});

describe('people gallery: my own profile', () => {
  const mine = (v, extra = {}) => ({ name: 'Priya Sharma', visibility: v, paused: false, fields: { city: true, bio: false }, exp: ['Policy'], hasLink: true, updatedAt: serverTimestamp(), ...extra });
  test('a member writes their own profile, everyone or their own group', async () => {
    await ok(setDoc(P(as('priya'), 'priya'), mine('everyone')));
    await ok(setDoc(P(as('priya'), 'priya'), mine('group', { groupId: 'gD' })));
  });
  test('refused: a group they are not in, nobody as a stored word, extra fields, views, too many pills, a stranger', async () => {
    await no(setDoc(P(as('priya'), 'priya'), mine('group', { groupId: 'gB' })));
    await no(setDoc(P(as('priya'), 'priya'), mine('nobody')));
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { email: 'p@example.com' })));
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { views: 900 })));
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { exp: Array.from({ length: 9 }, (_, i) => `x${i}`) })));
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { photo: 'https://evil.example.com/x.png' })));
    await no(setDoc(P(as('priya'), 'dev'), mine('everyone')));
    await no(setDoc(P(as('stranger'), 'stranger'), mine('everyone')));
    await no(setDoc(P(as('bot'), 'bot'), mine('everyone')));
  });
  test('S9: the name must be the one on the member record; nobody takes another member\'s name', async () => {
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { name: 'Dev Nair' })));
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { name: 'Priya' })));
    await ok(setDoc(P(as('priya'), 'priya'), mine('everyone', { name: 'Priya Sharma' })));
  });
  test('S12: a photo address that starts with two slashes is refused; a same-site path and Luma pass', async () => {
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { photo: '//x.example/a.png' })));
    await ok(setDoc(P(as('priya'), 'priya'), mine('everyone', { photo: '/img/people/priya.webp' })));
    await ok(setDoc(P(as('priya'), 'priya'), mine('everyone', { photo: 'https://images.lumacdn.com/a.png' })));
  });
  test('S10: the owner may pause their own profile, never write or clear the server\'s pause', async () => {
    await ok(setDoc(P(as('priya'), 'priya'), mine('everyone', { paused: true })));
    await no(setDoc(P(as('priya'), 'priya'), mine('held')));
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { heldVisibility: 'everyone' })));
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'galleryProfiles', 'priya'), { ...prof('Priya Sharma', 'held'), heldVisibility: 'everyone' }); });
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone')));
    await no(updateDoc(P(as('priya'), 'priya'), { visibility: 'everyone', updatedAt: serverTimestamp() }));
  });
  test('R4-1: a field present while its switch is off is refused; switched off fields live in the owner only hidden doc', async () => {
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { fields: { role: false }, role: 'x' })));
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { bio: 'hello' })), 'bio is off in mine()');
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { fields: { cohort: false }, groupName: 'Group D' })), 'cohort off also drops the group name');
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { fields: { cohort: false }, hub: 'Pune' })), 'and the hub');
    await no(setDoc(P(as('priya'), 'priya'), mine('everyone', { fields: { open: false }, open: ['Mentoring'] })));
    await ok(setDoc(P(as('priya'), 'priya'), mine('everyone', { fields: { role: true }, role: 'x' })));
    await ok(setDoc(P(as('priya'), 'priya'), mine('everyone', { fields: { role: false } })));
    const H = (db, u) => doc(db, 'galleryHidden', u);
    await ok(setDoc(H(as('priya'), 'priya'), { role: 'Researcher', bio: 'b', open: ['Mentoring'], updatedAt: serverTimestamp() }));
    await ok(getDoc(H(as('priya'), 'priya')));
    await no(getDoc(H(as('dev'), 'priya')), 'no other member reads it');
    await no(getDoc(H(as('boss'), 'priya')), 'nor an admin');
    await no(setDoc(H(as('priya'), 'priya'), { email: 'p@example.com', updatedAt: serverTimestamp() }));
    await no(setDoc(H(as('dev'), 'priya'), { role: 'x', updatedAt: serverTimestamp() }));
  });
  test('choosing Nobody deletes the profile; the owner may', async () => { await ok(deleteDoc(P(as('dev'), 'dev'))); });
  test('the link: https only, no credentials, owner only', async () => {
    const L = (db, u) => doc(db, 'galleryLinks', u);
    await ok(setDoc(L(as('priya'), 'priya'), { link: 'https://linkedin.com/in/p', updatedAt: serverTimestamp() }));
    await no(setDoc(L(as('priya'), 'priya'), { link: 'javascript:alert(1)', updatedAt: serverTimestamp() }));
    await no(setDoc(L(as('priya'), 'priya'), { link: 'https://a:b@x.org', updatedAt: serverTimestamp() }));
    await no(setDoc(L(as('priya'), 'dev'), { link: 'https://x.org', updatedAt: serverTimestamp() }));
  });
});

describe('people gallery: open views, consent, reports, appeals', () => {
  const V = (db, viewed, viewer) => doc(db, 'galleryViews', viewed, 'by', viewer);
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'galleryProfiles', 'priya'), prof('Priya Sharma', 'group', { groupId: 'gD' })); });
  });
  test('a viewer writes their own view row, with the time now; the person viewed reads it', async () => {
    await ok(setDoc(V(as('priya'), 'sneha', 'priya'), { viewerUid: 'priya', name: 'Priya Sharma', at: serverTimestamp() }));
    await ok(getDoc(V(as('sneha'), 'sneha', 'priya')));
    await no(getDoc(V(as('dev'), 'sneha', 'priya')));
  });
  test('R4-2: a named view row only when the person viewed may see the viewer: never past My group only, or a pause', async () => {
    const row = () => ({ viewerUid: 'priya', name: 'Priya Sharma', at: serverTimestamp() });
    await no(setDoc(V(as('priya'), 'dev', 'priya'), row()), 'priya is My group only (gD), dev is outside it');
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'galleryProfiles', 'priya'), prof('Priya Sharma', 'everyone')); });
    await ok(setDoc(V(as('priya'), 'dev', 'priya'), row()), 'everyone: dev may see her, so her name goes');
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'galleryProfiles', 'priya'), prof('Priya Sharma', 'everyone', { paused: true })); });
    await no(setDoc(V(as('priya'), 'dev', 'priya'), row()), 'paused: no name goes');
  });
  test('refused: a view in someone else\'s name, a back-dated view, a view of yourself, a view of a hidden profile', async () => {
    await no(setDoc(V(as('priya'), 'dev', 'sneha'), { viewerUid: 'sneha', name: 'S', at: serverTimestamp() }));
    await no(setDoc(V(as('priya'), 'dev', 'priya'), { viewerUid: 'priya', name: 'P', at: Timestamp.fromMillis(1) }));
    await no(setDoc(V(as('dev'), 'dev', 'dev'), { viewerUid: 'dev', name: 'D', at: serverTimestamp() }));
    await no(setDoc(V(as('priya'), 'nobody-here', 'priya'), { viewerUid: 'priya', name: 'P', at: serverTimestamp() }));
  });
  test('S11: the name on a view row is the viewer\'s own profile name; a viewer with no profile leaves no row', async () => {
    await no(setDoc(V(as('priya'), 'dev', 'priya'), { viewerUid: 'priya', name: 'Dev Nair', at: serverTimestamp() }));
    await no(setDoc(V(as('priya'), 'dev', 'priya'), { viewerUid: 'priya', name: 'Priya', at: serverTimestamp() }));
    await no(setDoc(V(as('mira'), 'dev', 'mira'), { viewerUid: 'mira', name: 'Mira Rao', at: serverTimestamp() }));
  });
  test('S13: no view row on a profile the viewer may not read (another group\'s, or server paused)', async () => {
    await no(setDoc(V(as('priya'), 'kabir', 'priya'), { viewerUid: 'priya', name: 'Priya Sharma', at: serverTimestamp() }));
    await ok(setDoc(V(as('priya'), 'sneha', 'priya'), { viewerUid: 'priya', name: 'Priya Sharma', at: serverTimestamp() }));
  });
  test('consent: the three choices at start, end or in settings; a paused member can still hide; admins read it', async () => {
    const C = (db, u) => doc(db, 'galleryConsent', u);
    await ok(setDoc(C(as('priya'), 'priya'), { choice: 'group', moment: 'start', cohortId: 'c2', name: 'Priya Sharma', at: serverTimestamp() }));
    await ok(setDoc(C(as('bot'), 'bot'), { choice: 'nobody', moment: 'settings', at: serverTimestamp() }));
    await no(setDoc(C(as('priya'), 'priya'), { choice: 'public', moment: 'start', at: serverTimestamp() }));
    await no(setDoc(C(as('priya'), 'priya'), { choice: 'group', moment: 'later', at: serverTimestamp() }));
    await no(setDoc(C(as('priya'), 'sneha'), { choice: 'nobody', moment: 'start', at: serverTimestamp() }));
    await ok(getDoc(C(as('boss'), 'priya')));
    await no(getDoc(C(as('sneha'), 'priya')));
  });
  test('reports: a member reports another, in their own name; only admins read reports', async () => {
    const c = collection(as('priya'), 'galleryReports');
    await ok(addDoc(c, { reporterUid: 'priya', about: 'dev', why: 'Spam or selling', at: serverTimestamp() }));
    await no(addDoc(c, { reporterUid: 'sneha', about: 'dev', why: 'Spam or selling', at: serverTimestamp() }));
    await no(addDoc(c, { reporterUid: 'priya', about: 'priya', why: 'Spam or selling', at: serverTimestamp() }));
    await no(getDocs(collection(as('priya'), 'galleryReports')));
  });
  test('appeals: the paused member writes to Maithili; only they and admins read it', async () => {
    await ok(setDoc(doc(as('bot'), 'galleryAppeals', 'bot'), { text: 'I was looking for mentors.', at: serverTimestamp() }));
    await no(setDoc(doc(as('bot'), 'galleryAppeals', 'bot'), { text: 'x'.repeat(1001), at: serverTimestamp() }));
    await no(getDoc(doc(as('priya'), 'galleryAppeals', 'bot')));
    await ok(getDoc(doc(as('boss'), 'galleryAppeals', 'bot')));
  });
});
