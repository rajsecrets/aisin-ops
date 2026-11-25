// Security alerts (src/alerts.js) against the Firestore and Auth emulators. Emulator only, never the real project.
// Skipped when the emulators are not running, so plain `npm test` stays offline.
// onStaffChange emails every owner on each staff/{uid} create, change or delete (who, what, by whom from auditLog);
// checkClaims finds custom-claim changes from the hourly job. Both stay off in production until ALERTS_ENABLED is true.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const FS = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

describe('security alerts (emulator)', { skip: !(FS && AUTH) && 'Firestore and Auth emulators not running' }, () => {
  let db, auth, AL, C, fns, FieldValue, Timestamp;

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    fns = await import('../index.js');
    AL = await import('../src/alerts.js');
    C = await import('../src/config.js');
    const F = await import('firebase-admin/firestore');
    ({ FieldValue, Timestamp } = F);
    db = F.getFirestore();
    auth = (await import('firebase-admin/auth')).getAuth();
  });

  beforeEach(async () => {
    const a = await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    const b = await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
    assert.ok(a.ok && b.ok, 'clear emulators');
  });

  const mails = async () => (await db.collection('mail').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const member = (o = {}) => ({ role: 'reviewer', canShortlist: false, email: 'rev@example.com', name: 'Rev', addedBy: 'boss', at: Timestamp.now(), ...o });
  const NOW = new Date();

  test('off by default: onStaffChange is not exported, so a deploy does not create it', () => {
    assert.equal(C.ALERTS_ENABLED, false);
    assert.equal(fns.onStaffChange, undefined);
    assert.deepEqual(C.OWNERS, [C.OWNER_EMAIL, 'mail@aisafetyindia.org']);
    assert.equal(AL.STAFF_ALERT_OPTIONS.document, 'staff/{uid}');
  });

  test('a member added by an admin: every owner is told who, what and by whom (from the audit log)', async () => {
    await db.collection('auditLog').doc('t1').set({ actor: 'boss', action: 'team', note: 'role newbie reviewer > admin', at: Timestamp.fromDate(NOW) });
    const r = await AL.onStaffWrite(db, { uid: 'newbie', before: null, after: member({ email: 'newbie@example.com', role: 'admin' }), eventId: 'ev1', now: NOW }, FieldValue);
    assert.equal(r.actor.uid, 'boss');
    const m = await mails();
    assert.equal(m.length, C.OWNERS.length);
    assert.deepEqual(m.map((x) => x.to), C.OWNERS);
    assert.match(m[0].message.subject, /newbie@example\.com was added/);
    assert.match(m[0].message.text, /role: admin/);
    assert.match(m[0].message.text, /Done by: boss \(audit log\)/);
    assert.equal(m[0].kind, 'alert-security');
  });

  test('a role change and a removal; the actor falls back to updatedBy, then to "unknown"', async () => {
    await AL.onStaffWrite(db, { uid: 'rev', before: member(), after: member({ role: 'admin', updatedBy: 'boss2' }), eventId: 'ev2', now: NOW }, FieldValue);
    await AL.onStaffWrite(db, { uid: 'rev', before: member(), after: null, eventId: 'ev3', now: NOW }, FieldValue);
    const m = await mails();
    const change = m.find((x) => x.id.startsWith('alert-staff-ev2')), gone = m.find((x) => x.id.startsWith('alert-staff-ev3'));
    assert.match(change.message.text, /role: reviewer > admin/);
    assert.match(change.message.text, /Done by: boss2/);
    assert.match(gone.message.subject, /was removed/);
    assert.match(gone.message.text, /Done by: unknown \(no audit entry/);
  });

  test('the trigger running twice for one event sends once; a write that changes nothing sends nothing', async () => {
    const ev = { uid: 'rev', before: null, after: member(), eventId: 'ev4', now: NOW };
    await AL.onStaffWrite(db, ev, FieldValue);
    await AL.onStaffWrite(db, ev, FieldValue);
    await AL.onStaffWrite(db, { uid: 'rev', before: member(), after: member({ updatedAt: Timestamp.now() }), eventId: 'ev5', now: NOW }, FieldValue);
    assert.equal((await mails()).length, C.OWNERS.length);
  });

  test('a hostile member name and email are escaped in the alert html', async () => {
    await AL.onStaffWrite(db, { uid: 'x', before: null, after: member({ name: '<img src=x onerror=alert(1)>', email: '"><script>@x.co' }), eventId: 'ev6', now: NOW }, FieldValue);
    const [m] = await mails();
    assert.ok(!m.message.html.includes('<img') && !m.message.html.includes('<script'));
    assert.ok(m.message.html.includes('&lt;img'));
  });

  test('the event mapper reads before and after from the Firestore event', () => {
    const snap = (d) => ({ exists: !!d, data: () => d });
    const c = AL.staffChangeOf({ params: { uid: 'u1' }, id: 'e', time: NOW.toISOString(), data: { before: snap(null), after: snap({ role: 'admin' }) } });
    assert.deepEqual({ uid: c.uid, before: c.before, after: c.after, eventId: c.eventId }, { uid: 'u1', before: null, after: { role: 'admin' }, eventId: 'e' });
  });

  test('custom claims: the first run records a baseline, later changes are emailed to the owners', async () => {
    await auth.createUser({ uid: 'a1', email: 'a1@example.com' });
    await auth.createUser({ uid: 'a2', email: 'a2@example.com' });
    await auth.setCustomUserClaims('a1', { reviewer: true });
    const first = await AL.checkClaims(db, auth, { FieldValue, now: NOW });
    assert.equal(first.baseline, true);
    assert.equal((await mails()).length, 0);
    await auth.setCustomUserClaims('a2', { admin: true });
    await auth.setCustomUserClaims('a1', null);
    const second = await AL.checkClaims(db, auth, { FieldValue, now: new Date(NOW.getTime() + 3600e3) });
    assert.deepEqual(second.changes.map((c) => `${c.uid}:${c.from}>${c.to}`), ['a1:reviewer>none', 'a2:none>admin']);
    const m = await mails();
    assert.equal(m.length, C.OWNERS.length);
    assert.match(m[0].message.text, /a2@example\.com \(a2\): none > admin/);
    const third = await AL.checkClaims(db, auth, { FieldValue, now: new Date(NOW.getTime() + 7200e3) });
    assert.equal(third.changes.length, 0, 'no change, no email');
  });
});
