// Strong and recent sign-in for admins (app 0.1, security review F3): firestore.rules strongSignIn() and recentSignIn().
// An admin, the owner included, gets admin power only with a second factor in this sign-in or a Google sign-in; staff
// and invite changes, and changes to the owner's own Team entry, also need a sign-in from the last 12 hours.
// Emulator only (demo-aisin). Run from the repo root: npm run test:rules
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const OWNER = 'mail@aisafetyindia.org'; // one of owners() in firestore.rules
const NOW = () => Math.floor(Date.now() / 1000);
const HOURS = 3600;

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff', 'boss'), { role: 'admin', canShortlist: true, email: 'boss@example.com', addedBy: 'own', at: new Date() });
    await setDoc(doc(db, 'staff', 'rev'), { role: 'reviewer', canShortlist: false, email: 'rev@example.com', addedBy: 'boss', at: new Date() });
    await setDoc(doc(db, 'staff', 'ownerdoc'), { role: 'admin', canShortlist: true, email: OWNER, addedBy: 'own', at: new Date() });
    await setDoc(doc(db, 'settings', 'reminders'), { on: false });
  });
});

const sign = {
  google: { sign_in_provider: 'google.com', identities: {} },
  password: { sign_in_provider: 'password', identities: {} },
  passwordMfa: { sign_in_provider: 'password', sign_in_second_factor: 'totp', identities: {} },
};
const as = (uid, email, firebase, ageHours = 0, extra = {}) => {
  const t = NOW() - ageHours * HOURS;
  return env.authenticatedContext(uid, { email, email_verified: true, firebase, iat: t, auth_time: t, ...extra }).firestore();
};

describe('strong sign-in: isAdmin()', () => {
  test('a staff admin with a password only is not an admin', async () => {
    await assertFails(getDoc(doc(as('boss', 'boss@example.com', sign.password), 'staff', 'rev')));
    await assertFails(getDoc(doc(as('boss', 'boss@example.com', sign.password), 'settings', 'reminders')));
  });
  test('an admin claim with a password only is not an admin', async () => {
    await assertFails(getDoc(doc(as('x', 'x@example.com', sign.password, 0, { admin: true }), 'staff', 'rev')));
  });
  test('the owner with a password only is not an admin', async () => {
    await assertFails(getDoc(doc(as('own', OWNER, sign.password), 'staff', 'rev')));
  });
  test('a custom token (no provider) is not an admin', async () => {
    await assertFails(getDoc(doc(as('boss', 'boss@example.com', { sign_in_provider: 'custom', identities: {} }), 'staff', 'rev')));
  });
  test('Google sign-in, or a password with a second factor, is', async () => {
    await assertSucceeds(getDoc(doc(as('boss', 'boss@example.com', sign.google), 'staff', 'rev')));
    await assertSucceeds(getDoc(doc(as('boss', 'boss@example.com', sign.passwordMfa), 'staff', 'rev')));
    await assertSucceeds(getDoc(doc(as('own', OWNER, sign.passwordMfa), 'settings', 'reminders')));
  });
  test('reminders settings: no side door through the staff role', async () => {
    await assertFails(setDoc(doc(as('boss', 'boss@example.com', sign.password), 'settings', 'reminders'), { on: true }));
    await assertSucceeds(setDoc(doc(as('boss', 'boss@example.com', sign.google), 'settings', 'reminders'), { on: true }));
  });
});

describe('recent sign-in: staff and invite changes', () => {
  const invite = (db) => setDoc(doc(db, 'invites', 'new@example.com'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: serverTimestamp() });
  test('a sign-in older than 12 hours cannot invite, change or remove staff', async () => {
    const stale = as('boss', 'boss@example.com', sign.google, 13);
    await assertSucceeds(getDoc(doc(stale, 'staff', 'rev')));        // still an admin for everything else
    await assertFails(invite(stale));
    await assertFails(updateDoc(doc(stale, 'staff', 'rev'), { canShortlist: true, updatedBy: 'boss', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(stale, 'staff', 'rev')));
  });
  test('a sign-in from the last 12 hours can', async () => {
    const fresh = as('boss', 'boss@example.com', sign.google, 11);
    await assertSucceeds(invite(fresh));
    await assertSucceeds(updateDoc(doc(fresh, 'staff', 'rev'), { canShortlist: true, updatedBy: 'boss', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(fresh, 'staff', 'rev')));
  });
  test("the owner's own Team entry: only the owner, signed in strongly in the last 12 hours", async () => {
    await assertFails(deleteDoc(doc(as('boss', 'boss@example.com', sign.google), 'staff', 'ownerdoc')));
    await assertFails(deleteDoc(doc(as('own', OWNER, sign.google, 13), 'staff', 'ownerdoc')));
    await assertSucceeds(deleteDoc(doc(as('own', OWNER, sign.google, 1), 'staff', 'ownerdoc')));
  });
});
