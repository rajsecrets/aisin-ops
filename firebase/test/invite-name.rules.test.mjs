// 2.1.1: "+ Add reviewer" (admin-settings, Team) writes invites/{email} with the name the admin typed.
// The one rules change: inviteShapeOk allows an optional name (a string of up to 100 characters). Everything else
// about invites is as before. Emulator only (demo- project). Run from the repo root: npm run test:rules
//   - an admin invites with or without a name; the invited person claims it and joins with the invite's role
//   - attacks: a non-admin (reviewer, applicant, nobody) adding staff or an invite, someone inviting or adding
//     themselves, a bad shape (a long or non-string name, extra keys, a bad role, a backdated time, someone else as inviter)

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const as = (uid, email, verified = true) => env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
const admin = () => as('boss', 'boss@example.com');
const reviewer = () => as('rev', 'rev@example.com');
const applicant = () => as('alice', 'alice@example.com');
const anon = () => env.unauthenticatedContext().firestore();
const staff = (role, email) => ({ role, canShortlist: role === 'admin', email, addedBy: 'boss', at: Timestamp.now() });
const inv = (o = {}) => ({ role: 'reviewer', canShortlist: false, name: 'Meera Iyer', invitedBy: 'boss', at: serverTimestamp(), ...o });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff', 'boss'), staff('admin', 'boss@example.com'));
    await setDoc(doc(db, 'staff', 'rev'), staff('reviewer', 'rev@example.com'));
  });
});

describe('invites with a name: what an admin may do', () => {
  test('an admin adds a reviewer or an admin, with a name or without one (as before)', async () => {
    await assertSucceeds(setDoc(doc(admin(), 'invites', 'meera@example.com'), inv()));
    await assertSucceeds(setDoc(doc(admin(), 'invites', 'ravi@example.com'), inv({ role: 'admin', canShortlist: true, name: 'Ravi K' })));
    const { name, ...noName } = inv();
    await assertSucceeds(setDoc(doc(admin(), 'invites', 'old@example.com'), noName));
    await assertSucceeds(setDoc(doc(admin(), 'invites', 'max@example.com'), inv({ name: 'x'.repeat(100) })));
    await assertSucceeds(getDoc(doc(admin(), 'invites', 'meera@example.com')));
  });
  test('the invited person reads it and claims it once: staff with the invite role, the name on the invite', async () => {
    await assertSucceeds(setDoc(doc(admin(), 'invites', 'meera@example.com'), inv()));
    const me = as('meera', 'meera@example.com');
    await assertSucceeds(getDoc(doc(me, 'invites', 'meera@example.com')));
    const b = writeBatch(me);
    b.set(doc(me, 'staff', 'meera'), { role: 'reviewer', canShortlist: false, email: 'meera@example.com', name: 'Meera Iyer', addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(me, 'invites', 'meera@example.com'));
    await assertSucceeds(b.commit());
  });
});

describe('invites with a name: attacks that must fail', () => {
  test('a non-admin adds an invite or a staff document: reviewer, applicant, unverified admin, nobody', async () => {
    for (const db of [reviewer(), applicant(), anon(), as('boss', 'boss@example.com', false)]) {
      await assertFails(setDoc(doc(db, 'invites', 'meera@example.com'), inv({ invitedBy: 'rev' })));
      await assertFails(setDoc(doc(db, 'invites', 'meera@example.com'), inv()));
      await assertFails(setDoc(doc(db, 'staff', 'meera'), { ...staff('reviewer', 'meera@example.com'), addedBy: 'rev', at: serverTimestamp() }));
    }
  });
  test('someone adds themselves: an admin inviting their own address, a reviewer writing their own staff document', async () => {
    await assertFails(setDoc(doc(admin(), 'invites', 'boss@example.com'), inv()));
    await assertFails(setDoc(doc(reviewer(), 'invites', 'rev@example.com'), inv({ role: 'admin', canShortlist: true, invitedBy: 'rev' })));
    await assertFails(setDoc(doc(reviewer(), 'staff', 'rev'), { ...staff('admin', 'rev@example.com'), addedBy: 'rev', at: serverTimestamp() }));
    const me = as('meera', 'meera@example.com');   // no invite: no joining
    await assertFails(setDoc(doc(me, 'staff', 'meera'), { role: 'reviewer', canShortlist: false, email: 'meera@example.com', addedBy: 'boss', at: serverTimestamp() }));
  });
  test('a bad shape: long or non-string name, extra keys, bad role, someone else as inviter, a backdated time, a bad address', async () => {
    const db = admin();
    for (const bad of [inv({ name: 'x'.repeat(101) }), inv({ name: 42 }), inv({ name: ['Meera'] }), inv({ note: 'hi' }), inv({ role: 'owner' }),
      inv({ canShortlist: 'yes' }), inv({ invitedBy: 'rev' }), inv({ at: Timestamp.fromMillis(Date.now() - 864e5) })])
      await assertFails(setDoc(doc(db, 'invites', 'meera@example.com'), bad));
    await assertFails(setDoc(doc(db, 'invites', 'Meera@Example.com'), inv()));
    await assertFails(setDoc(doc(db, 'invites', 'not-an-email'), inv()));
  });
  test('a claim must match the invite: no higher role than invited', async () => {
    await assertSucceeds(setDoc(doc(admin(), 'invites', 'meera@example.com'), inv()));
    const me = as('meera', 'meera@example.com');
    const b = writeBatch(me);
    b.set(doc(me, 'staff', 'meera'), { role: 'admin', canShortlist: true, email: 'meera@example.com', name: 'Meera Iyer', addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(me, 'invites', 'meera@example.com'));
    await assertFails(b.commit());
  });
});
