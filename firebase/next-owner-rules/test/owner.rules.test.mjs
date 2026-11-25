// Rules tests for firebase/next-owner-rules/firestore.rules: the owner comes from staff/{uid} with role 'owner', not a
// hardcoded email (Phase 7, item 1; docs/migration/plan-hardening.md section 1). Emulator only, demo- project only.
// These rules are NOT the live ones: firebase/firestore.rules stays as it is until the owner switches (README.md here).
// Part of npm run test:rules; the packages come from firebase/test (no new dependency).
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const need = createRequire(new URL('../../test/package.json', import.meta.url));
const load = (m) => import(pathToFileURL(need.resolve(m)).href);
const { initializeTestEnvironment, assertSucceeds, assertFails } = await load('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, Timestamp } = await load('firebase/firestore');
const { nextRules, LIVE, NEXT } = await import('../make-rules.mjs');

const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const RULES = readFileSync(NEXT, 'utf8');
const OLD_OWNER = 'adityaraj.ceo@gmail.com';
const OWNER = { uid: 'own', email: 'boss@example.org' };
const ADMIN = { uid: 'adm', email: 'adm@example.org' };
const REV = { uid: 'rev', email: 'rev@example.org' };

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: RULES } });
});
after(async () => { await env?.cleanup(); });

const staffDoc = (role, email, extra = {}) => ({ role, canShortlist: role !== 'reviewer', email, addedBy: 'script:set-owner', at: Timestamp.now(), ...extra });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff', OWNER.uid), staffDoc('owner', OWNER.email));
    await setDoc(doc(db, 'staff', ADMIN.uid), staffDoc('admin', ADMIN.email, { addedBy: OWNER.uid }));
    await setDoc(doc(db, 'staff', REV.uid), staffDoc('reviewer', REV.email, { addedBy: OWNER.uid }));
    await setDoc(doc(db, 'settings', 'reminders'), { testMode: true });
    await setDoc(doc(db, 'private', 'mail'), { user: 'team@example.org' });
    await setDoc(doc(db, 'auditLog', 'a1'), { actor: 'x', action: 'team', note: 'n', at: Timestamp.now() });
  });
});

const as = (who, { verified = true, email = who.email, claims = {} } = {}) =>
  env.authenticatedContext(who.uid, { email, email_verified: verified, ...claims }).firestore();
// What an admin can do, as one list of attempts, so every identity is tried on the same things.
const adminThings = (db) => [
  ['read settings', () => getDoc(doc(db, 'settings', 'reminders'))],
  ['write settings', () => setDoc(doc(db, 'settings', 'reminders'), { testMode: true, x: 1 })],
  ['read the audit log', () => getDoc(doc(db, 'auditLog', 'a1'))],
  ['create a cohort (opening is the server action now)', () => setDoc(doc(db, 'cohorts', 'c9'), { name: 'Cohort 9', status: 'Planning' })],
  ['read another member', () => getDoc(doc(db, 'staff', REV.uid))],
  ['add a reviewer', () => setDoc(doc(db, 'staff', `newbie-${db._authUid}`), { role: 'reviewer', canShortlist: false, email: 'new@example.org', addedBy: db._authUid, at: serverTimestamp() })],
];
const withUid = (db, uid) => Object.assign(db, { _authUid: uid });

describe('the file', () => {
  test('is exactly the live rules with the owner change (make-rules.mjs), so nothing else drifts', () => {
    assert.equal(RULES, nextRules(readFileSync(LIVE, 'utf8')), 'run: node firebase/next-owner-rules/make-rules.mjs');
    assert.doesNotMatch(RULES, /owners\(\)|adityaraj/);
  });
  test('the live rules are unchanged: they still use the hardcoded owners (two since v2.1.1)', () => {
    assert.match(readFileSync(LIVE, 'utf8'), /function owners\(\)\s+\{ return \['adityaraj\.ceo@gmail\.com', 'mail@aisafetyindia\.org'\]; \}/);
  });
});

describe('the owner from staff', () => {
  test('a verified owner document is admin: settings, audit log, cohorts, the team', async () => {
    const db = withUid(as(OWNER), OWNER.uid);
    for (const [what, f] of adminThings(db)) await assertSucceeds(f(), what);
    await assertSucceeds(updateDoc(doc(db, 'staff', REV.uid), { role: 'admin', updatedBy: OWNER.uid, updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(db, 'staff', `newbie-${OWNER.uid}`)));
  });
  test('an owner document with an unverified email, or whose email is not the token\'s, is nothing', async () => {
    for (const db of [withUid(as(OWNER, { verified: false }), OWNER.uid), withUid(as(OWNER, { email: 'other@example.org' }), OWNER.uid),
      withUid(as(OWNER, { email: 'BOSS@example.org.evil.example' }), OWNER.uid)]) {
      for (const [what, f] of adminThings(db)) await assertFails(f(), what);
    }
  });
  test('the email matches lower case, as the token gives it', async () => {
    await assertSucceeds(getDoc(doc(as(OWNER, { email: 'Boss@Example.org' }), 'settings', 'reminders')));
  });
  test('the old hardcoded emails (both owners) with no staff document are refused, and so are look-alikes', async () => {
    for (const email of [OLD_OWNER, 'mail@aisafetyindia.org', 'ADITYARAJ.CEO@gmail.com', 'adityarajceo@gmail.com', 'adityaraj.ceo+admin@gmail.com', 'adityaraj.ceo@googlemail.com', 'adityaraj.ceo@gmail.com.evil.example']) {
      const db = withUid(as({ uid: 'old', email }), 'old');
      for (const [what, f] of adminThings(db)) await assertFails(f(), `${email}: ${what}`);
    }
  });
  test('admins and reviewers by staff document, and the admin claim, work as before', async () => {
    for (const [what, f] of adminThings(withUid(as(ADMIN), ADMIN.uid))) await assertSucceeds(f(), `admin: ${what}`);
    for (const [what, f] of adminThings(withUid(as({ uid: 'cl', email: 'cl@example.org' }, { claims: { admin: true } }), 'cl'))) await assertSucceeds(f(), `claim: ${what}`);
    const rdb = as(REV);
    await assertFails(getDoc(doc(rdb, 'settings', 'reminders')));
    await assertSucceeds(getDoc(doc(rdb, 'staff', REV.uid)));
  });
  test('nobody reads private/ or mailCounters, the owner included', async () => {
    await assertFails(getDoc(doc(as(OWNER), 'private', 'mail')));
    await assertFails(getDoc(doc(as(OWNER), 'mailCounters', '2026-10-21')));
  });
});

describe('nobody makes themselves, or anyone, the owner from a browser', () => {
  const ownerShape = (by) => ({ role: 'owner', canShortlist: true, email: 'x@example.org', addedBy: by, at: serverTimestamp() });
  test('an admin (and the owner) cannot create a staff document with role owner', async () => {
    await assertFails(setDoc(doc(as(ADMIN), 'staff', 'x'), ownerShape(ADMIN.uid)));
    await assertFails(setDoc(doc(as(OWNER), 'staff', 'x'), ownerShape(OWNER.uid)));
  });
  test('an admin (and the owner) cannot change anyone to owner', async () => {
    for (const [who, db] of [[ADMIN, as(ADMIN)], [OWNER, as(OWNER)]]) {
      await assertFails(updateDoc(doc(db, 'staff', REV.uid), { role: 'owner', updatedBy: who.uid, updatedAt: serverTimestamp() }));
    }
  });
  test('a signed-in person cannot create staff/{self} as owner, with or without an invite', async () => {
    const me = { uid: 'eve', email: 'eve@example.org' };
    await assertFails(setDoc(doc(as(me), 'staff', 'eve'), ownerShape('eve')));
    await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), 'invites', me.email), { role: 'admin', canShortlist: true, invitedBy: ADMIN.uid, at: Timestamp.now() }));
    const edb = as(me);
    const b = writeBatch(edb);
    b.set(doc(edb, 'staff', 'eve'), { role: 'owner', canShortlist: true, email: me.email, addedBy: ADMIN.uid, at: serverTimestamp() });
    b.delete(doc(edb, 'invites', me.email));
    await assertFails(b.commit());
    // The same invite claimed as it says (admin) still works.
    const ok = writeBatch(edb);
    ok.set(doc(edb, 'staff', 'eve'), { role: 'admin', canShortlist: true, email: me.email, addedBy: ADMIN.uid, at: serverTimestamp() });
    ok.delete(doc(edb, 'invites', me.email));
    await assertSucceeds(ok.commit());
  });
  test('an invite with role owner cannot be written', async () => {
    for (const [who, db] of [[ADMIN, as(ADMIN)], [OWNER, as(OWNER)]]) {
      await assertFails(setDoc(doc(db, 'invites', 'new@example.org'), { role: 'owner', canShortlist: true, invitedBy: who.uid, at: serverTimestamp() }));
    }
  });
});

describe('owner documents cannot be changed or deleted from a browser', () => {
  test('an admin cannot demote, edit or delete the owner', async () => {
    const db = as(ADMIN);
    await assertFails(updateDoc(doc(db, 'staff', OWNER.uid), { role: 'reviewer', updatedBy: ADMIN.uid, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db, 'staff', OWNER.uid), { canShortlist: false, updatedBy: ADMIN.uid, updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db, 'staff', OWNER.uid)));
  });
  test('the owner cannot edit or delete their own document either', async () => {
    const db = as(OWNER);
    await assertFails(updateDoc(doc(db, 'staff', OWNER.uid), { canShortlist: false, updatedBy: OWNER.uid, updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db, 'staff', OWNER.uid)));
  });
  test('a second owner cannot remove or change the first', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), 'staff', 'own2'), staffDoc('owner', 'two@example.org')));
    const db = as({ uid: 'own2', email: 'two@example.org' });
    await assertSucceeds(getDoc(doc(db, 'settings', 'reminders')), 'the second owner is an owner');
    await assertFails(deleteDoc(doc(db, 'staff', OWNER.uid)));
    await assertFails(updateDoc(doc(db, 'staff', OWNER.uid), { role: 'admin', updatedBy: 'own2', updatedAt: serverTimestamp() }));
  });
  test('the owner document stays readable by its owner and by admins', async () => {
    await assertSucceeds(getDoc(doc(as(OWNER), 'staff', OWNER.uid)));
    await assertSucceeds(getDoc(doc(as(ADMIN), 'staff', OWNER.uid)));
    await assertFails(getDoc(doc(as(REV), 'staff', OWNER.uid)));
  });
});
