// Red team fixes: what must still WORK after the rules were tightened (docs/security/RED_TEAM_REPORT.md).
// The attacks themselves are in attacks.rules.test.mjs. Emulator only (demo- project). Run from the repo root: npm run test:rules
//   - the owner is never locked out: owners() keep every admin power, including over their own Team entry
//   - other admins still manage every non-owner member
//   - a fresh invite is claimed as before; one inside inviteDays() too
//   - H4: admins and reviewers log Inbox changes as action 'submission' with subId, in the same batch

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDocs, setDoc, updateDoc, deleteDoc, collection, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';
// v2.10 (red team B3): submissions take only Firestore auto ids (20 letters and digits); sid('s1') is a fixed one
const sid = (s) => (String(s).replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(20)).slice(0, 20);

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const OWNER = 'adityaraj.ceo@gmail.com';
const DAY = 24 * 3600 * 1000;

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const as = (uid, email, extra = {}) => env.authenticatedContext(uid, { email, email_verified: true, ...extra }).firestore();
const owner = () => as('own', OWNER);
const owner2 = () => as('own-phone', OWNER);   // the owner signed in on a second account (another uid, same email)
const admin = () => as('boss', 'boss@example.com');
const reviewer = () => as('rev', 'rev@example.com');
const staff = (role, email, o = {}) => ({ role, canShortlist: role === 'admin', email, addedBy: 'boss', at: Timestamp.now(), ...o });
const t = () => Timestamp.now();

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff', 'boss'), staff('admin', 'boss@example.com', { addedBy: 'own' }));
    await setDoc(doc(db, 'staff', 'boss2'), staff('admin', 'boss2@example.com'));
    await setDoc(doc(db, 'staff', 'rev'), staff('reviewer', 'rev@example.com'));
    await setDoc(doc(db, 'staff', 'own'), staff('admin', OWNER, { addedBy: 'own' }));
    await setDoc(doc(db, 'submissions', sid('s1')), { type: 'contact', status: 'new', name: 'P', email: 'p@example.com', answers: { role: 'r', topic: 't', message: 'm' },
      consents: { privacy: true, at: t() }, createdAt: t() });
  });
});

describe('the owner is never locked out', () => {
  test('owner lists the team, invites, changes and removes other members', async () => {
    await assertSucceeds(getDocs(collection(owner(), 'staff')));
    await assertSucceeds(setDoc(doc(owner(), 'invites', 'new@example.com'), { role: 'admin', canShortlist: true, invitedBy: 'own', at: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(owner(), 'staff', 'boss'), { role: 'reviewer', updatedBy: 'own', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(owner(), 'staff', 'boss2')));
  });
  test('owner on a second account manages the owner Team entry (owner-safe allows owners)', async () => {
    await assertSucceeds(updateDoc(doc(owner2(), 'staff', 'own'), { canShortlist: true, updatedBy: 'own-phone', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(owner2(), 'staff', 'own')));
  });
  test('owner with no staff document at all is still admin', async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'staff', 'own')));
    await assertSucceeds(getDocs(collection(owner(), 'auditLog')));
    await assertSucceeds(setDoc(doc(owner(), 'staff', 'newbie'), staff('reviewer', 'n@example.com', { addedBy: 'own', at: serverTimestamp() })));
  });
});

describe('admins still manage non-owner members', () => {
  test('admin demotes, promotes and removes another admin', async () => {
    await assertSucceeds(updateDoc(doc(admin(), 'staff', 'boss2'), { role: 'reviewer', updatedBy: 'boss', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(admin(), 'staff', 'rev'), { canShortlist: true, updatedBy: 'boss', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(doc(admin(), 'staff', 'boss2')));
    await assertSucceeds(setDoc(doc(admin(), 'staff', 'newbie'), staff('admin', 'newbie@example.com', { at: serverTimestamp() })));
  });
});

describe('invites inside inviteDays() are claimed as before', () => {
  const claim = (db, uid, email) => {
    const b = writeBatch(db);
    b.set(doc(db, 'staff', uid), { role: 'reviewer', canShortlist: false, email, addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(db, 'invites', email));
    return b.commit();
  };
  test('a fresh invite', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'invites', 'v@example.com'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: t() }));
    await assertSucceeds(claim(as('v', 'v@example.com'), 'v', 'v@example.com'));
  });
  test('a 13-day-old invite, email in capitals on the token', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'invites', 'w@example.com'),
      { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: Timestamp.fromMillis(Date.now() - 13 * DAY) }));
    await assertSucceeds(claim(as('w', 'W@Example.com'), 'w', 'w@example.com'));
  });
});

describe('H4: Inbox changes are logged as action "submission"', () => {
  // v2.10 Y6 (red team B7): the submission names its entry (lastAuditId), as firebase-admin-db.js setSubmission writes it
  const change = (db, uid, entry, patch = { status: 'done' }) => {
    const b = writeBatch(db), a = doc(collection(db, 'auditLog'));
    b.update(doc(db, 'submissions', sid('s1')), { ...patch, updatedAt: serverTimestamp(), lastAuditId: a.id });
    b.set(a, { actor: uid, action: 'submission', subId: sid('s1'), at: serverTimestamp(), ...entry });
    return b.commit();
  };
  test('admin: status with from and to', async () => {
    await assertSucceeds(change(admin(), 'boss', { from: 'new', to: 'done' }));
  });
  test('reviewer: status and assignee, with their own entry', async () => {
    await assertSucceeds(change(reviewer(), 'rev', { from: 'new', to: 'in_progress' }, { status: 'in_progress' }));
    await assertSucceeds(change(reviewer(), 'rev', { note: 'assignee none > rev' }, { assignee: 'rev', status: 'in_progress' }));
  });
  test('admin: delete with its entry', async () => {
    const db = admin(), b = writeBatch(db);
    b.delete(doc(db, 'submissions', sid('s1')));
    b.set(doc(collection(db, 'auditLog')), { actor: 'boss', action: 'submission', subId: sid('s1'), note: 'delete (contact)', at: serverTimestamp() });
    await assertSucceeds(b.commit());
  });
  // v2.10 Y6 (red team B7, rules/attack.mjs S07): a reviewer's change needs its entry; the plain update is refused
  test('B7: a reviewer update without an entry is refused', async () => {
    await assertFails(updateDoc(doc(reviewer(), 'submissions', sid('s1')), { status: 'spam', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(reviewer(), 'submissions', sid('s1')), { assignee: 'anyone at all', updatedAt: serverTimestamp() }));
  });
  // admins may log any action and delete any submission, so their writes stay as they were (the directory's Approve,
  // firebase-orgs-admin.js approve, marks the request done with a note entry); a lastAuditId they set must still be right
  test('admins: a plain update and the old entries (status with note submissions/{id}) still work', async () => {
    await assertSucceeds(updateDoc(doc(admin(), 'submissions', sid('s1')), { status: 'spam', updatedAt: serverTimestamp() }));
    const db = admin(), b = writeBatch(db);
    b.update(doc(db, 'submissions', sid('s1')), { status: 'done', updatedAt: serverTimestamp() });
    b.set(doc(collection(db, 'auditLog')), { actor: 'boss', action: 'status', from: 'spam', to: 'done', note: `submissions/${sid('s1')}`, at: serverTimestamp() });
    await assertSucceeds(b.commit());
    await assertFails(updateDoc(doc(admin(), 'submissions', sid('s1')), { status: 'new', updatedAt: serverTimestamp(), lastAuditId: 'no-such-entry' }));
  });
});
