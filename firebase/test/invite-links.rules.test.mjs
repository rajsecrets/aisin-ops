// Copy invite link (Team, 25 Nov 2026; firebase/functions/src/invite-link.js): inviteLinks/{email} holds the SHA-256
// hash of a one-time token that grants Admin access, and inviteLinkRate/{key} the try counts. No browser may read or
// write either, the admin and the invited person included: only the functions (Admin SDK) touch them. The invite
// itself (invites/{email}) is unchanged and still carries no token or hash field.
// Emulator only (demo- project). From the repo root: npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const EMAIL = 'priya@example.org';
const HASH = 'a'.repeat(64);
const as = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true }).firestore();
const admin = () => as('boss', 'boss@example.org');
const invited = () => as('priya', EMAIL);
const anon = () => env.unauthenticatedContext().firestore();
const link = () => ({ hash: HASH, email: EMAIL, role: 'reviewer', inviteAt: Date.now(), invitedBy: 'boss', expiresAt: Timestamp.now(), createdBy: 'boss', createdAt: Timestamp.now(), used: false, usedAt: null, usedBy: null, revokedAt: null });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'staff', 'boss'), { role: 'admin', canShortlist: true, email: 'boss@example.org', addedBy: 'root', at: Timestamp.now() });
    await setDoc(doc(db, 'invites', EMAIL), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: Timestamp.now() });
    await setDoc(doc(db, 'inviteLinks', EMAIL), link());
    await setDoc(doc(db, 'inviteLinkRate', 'accept_priya'), { count: 1, windowStart: Timestamp.now(), last: Timestamp.now() });
  });
});

for (const [who, db] of [['an admin', admin], ['the invited person', invited], ['someone signed out', anon]]) {
  test(`${who} can not read an invite link, list them, or find one by its hash`, async () => {
    await no(getDoc(doc(db(), 'inviteLinks', EMAIL)));
    await no(getDocs(collection(db(), 'inviteLinks')));
    await no(getDocs(query(collection(db(), 'inviteLinks'), where('hash', '==', HASH))));
    await no(getDoc(doc(db(), 'inviteLinkRate', 'accept_priya')));
  });
  test(`${who} can not make, change or delete an invite link or a try count`, async () => {
    await no(setDoc(doc(db(), 'inviteLinks', 'new@example.org'), link()));
    await no(updateDoc(doc(db(), 'inviteLinks', EMAIL), { used: false, expiresAt: Timestamp.fromMillis(Date.now() + 9e9) }));
    await no(deleteDoc(doc(db(), 'inviteLinks', EMAIL)));
    await no(setDoc(doc(db(), 'inviteLinkRate', 'accept_priya'), { count: 0, windowStart: Timestamp.now(), last: Timestamp.now() }));
    await no(deleteDoc(doc(db(), 'inviteLinkRate', 'accept_priya')));
  });
}

test('an admin can not hide a token or hash on the invite itself (inviteShapeOk allows no such field)', async () => {
  await no(setDoc(doc(admin(), 'invites', 'meera@example.org'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: serverTimestamp(), hash: HASH }));
  await no(setDoc(doc(admin(), 'invites', 'meera@example.org'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: serverTimestamp(), token: 'x' }));
  await ok(setDoc(doc(admin(), 'invites', 'meera@example.org'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: serverTimestamp() }));
});
