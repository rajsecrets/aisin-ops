// The owner from staff (Phase 7, item 1) against the Firestore emulator: isAdminCaller (the admin callables) and the
// mail owner check, with the flag as deployed (off) and as it will be (fromStaff: true). Emulator only; skipped otherwise.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

describe('owner from staff (emulator)', { skip: !EMULATOR && 'FIRESTORE_EMULATOR_HOST not set' }, () => {
  let db, R, O, OWNER_EMAIL;
  const auth = (uid, email, extra = {}) => ({ uid, token: { email, email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000), ...extra } });

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    await import('../index.js');   // initializeApp
    R = await import('../src/reminders.js');
    O = await import('../src/owners.js');
    ({ OWNER_EMAIL } = await import('../src/config.js'));
    db = (await import('firebase-admin/firestore')).getFirestore();
  });
  beforeEach(async () => {
    const res = await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(res.ok, 'clear emulator');
    await db.doc('staff/own').set({ role: 'owner', canShortlist: true, email: 'boss@example.org', addedBy: 'script:set-owner', at: new Date() });
    await db.doc('staff/adm').set({ role: 'admin', canShortlist: true, email: 'adm@example.org', addedBy: 'own', at: new Date() });
    await db.doc('staff/rev').set({ role: 'reviewer', canShortlist: false, email: 'rev@example.org', addedBy: 'own', at: new Date() });
  });

  test('as deployed (flag off): the hardcoded email is admin, an owner document alone is not', async () => {
    assert.equal(await R.isAdminCaller(auth('anyone', OWNER_EMAIL)), true);
    assert.equal(await R.isAdminCaller(auth('own', 'boss@example.org')), false);
    assert.equal(await R.isAdminCaller(auth('adm', 'adm@example.org')), true);
  });

  test('flag on: the owner and admin documents are admin; the email alone, a reviewer or a mismatched email are not', async () => {
    const on = { fromStaff: true };
    assert.equal(await R.isAdminCaller(auth('own', 'boss@example.org'), on), true);
    assert.equal(await R.isAdminCaller(auth('adm', 'adm@example.org'), on), true);
    assert.equal(await R.isAdminCaller(auth('rev', 'rev@example.org'), on), false);
    assert.equal(await R.isAdminCaller(auth('someone', OWNER_EMAIL), on), false, 'the old email is no longer enough');
    assert.equal(await R.isAdminCaller(auth('own', 'other@example.org'), on), false, 'the owner document is tied to its address');
    assert.equal(await R.isAdminCaller({ uid: 'own', token: { email: 'boss@example.org', email_verified: false } }, on), false);
    assert.equal(await R.isAdminCaller(auth('x', 'x@example.org', { admin: true }), on), true, 'the admin claim still counts');
  });

  test('flag on: team mail goes to the owners in staff; the mail owner is the owner document', async () => {
    assert.deepEqual(await O.teamRecipients(db, { fromStaff: true }), ['boss@example.org']);
    assert.equal(await O.isOwnerCaller(db, auth('own', 'boss@example.org'), { fromStaff: true }), true);
    assert.equal(await O.isOwnerCaller(db, auth('adm', 'adm@example.org'), { fromStaff: true }), false);
    assert.equal(await O.teamRecipients(db), OWNER_EMAIL, 'and as deployed, still the hardcoded address');
  });
});
