// Report a problem (connector 4) against the Firestore and Auth emulators: what is stored, the trap, the stored rate
// limits (shared by every instance), the day cap, and Mark fixed (who may, the audit entry, the email and its cap).
// Emulator only (demo-aisin). From firebase/:
//   npx firebase-tools emulators:exec --only firestore,auth --project demo-aisin "npm --prefix functions test"
// Skipped when the emulators are not running, so plain `npm test` stays offline.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

const FS = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';

const tok = (uid, email, verified, extra = {}) => ({ uid, token: { email, email_verified: verified, name: 'Ananya Krishnan', firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000), ...extra } });
const MEMBER = tok('ananya', 'ananya.k@example.com', true);
const REVIEWER = tok('rev', 'rev@example.com', true, { reviewer: true });
const ADMIN = tok('boss', 'boss@example.com', true, { admin: true });
const FIXTURE = { version: 1, text: 'The Join session button does nothing on my phone.', email: 'visitor@example.com', website: '', openedMs: 5400,
  context: { page: 'https://aisafetyindia.org/events', device: 'iPhone, iOS 18', browser: 'Safari 18', viewport: '390x844' } };
const from = (ip) => ({ headers: { 'x-forwarded-for': `6.6.6.6, ${ip}` } });

describe('report a problem (emulator)', { skip: !FS && 'Firestore emulator not running' }, () => {
  let db, fns, R, FieldValue, Timestamp, instant, reminders;

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    process.env.UNSUBSCRIBE_SECRET ||= 's'.repeat(48);
    process.env.MAIL_KEY ||= 'k'.repeat(43);
    fns = await import('../index.js');
    R = await import('../src/report/report.js');
    instant = await import('../src/instant.js');
    reminders = await import('../src/reminders.js');
    const F = await import('firebase-admin/firestore');
    ({ FieldValue, Timestamp } = F);
    db = F.getFirestore();
  });

  beforeEach(async () => {
    const r = await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(r.ok, 'clear the emulator');
  });

  const call = (name, auth, data, raw = from('203.0.113.9')) => fns[name].run({ auth: auth || undefined, data, rawRequest: raw });
  const problems = async () => (await db.collection('submissions').where('type', '==', 'problem').get()).docs;
  const code = (c) => (e) => { assert.equal(e.code, c); return true; };

  test('the fixture from a visitor is stored with the exact shape', async () => {
    const r = await call('reportProblem', null, FIXTURE);
    assert.equal(r.ok, true);
    assert.match(r.ref, /^PRB-[A-Z0-9]{4}$/);
    const [d] = await problems();
    const s = d.data();
    assert.match(d.id, /^[A-Za-z0-9]{20}$/);
    assert.deepEqual(Object.keys(s).sort(), ['answers', 'consents', 'createdAt', 'email', 'name', 'page', 'ref', 'status', 'type']);
    assert.deepEqual({ ...s, consents: { ...s.consents, at: null }, createdAt: null }, {
      type: 'problem', status: 'new', name: '', email: 'visitor@example.com', ref: r.ref, page: 'https://aisafetyindia.org/events',
      answers: { text: FIXTURE.text, page: 'https://aisafetyindia.org/events', device: 'iPhone, iOS 18', browser: 'Safari 18', viewport: '390x844' },
      consents: { privacy: true, at: null }, createdAt: null,
    });
    const limits = (await db.collection('rateLimits').get()).docs.map((x) => x.id).sort();
    assert.equal(limits.length, 2);
    assert.ok(limits.includes('report_global'));
    assert.ok(!limits.join(' ').includes('203.0.113.9'), 'no address is stored');
  });

  test('a member: the name, the email and the uid come from the token, never from what was typed', async () => {
    await call('reportProblem', MEMBER, { ...FIXTURE, email: 'someone.else@example.com', context: null });
    const s = (await problems())[0].data();
    assert.equal(s.uid, 'ananya');
    assert.equal(s.email, 'ananya.k@example.com');
    assert.equal(s.name, 'Ananya Krishnan');
    assert.equal(s.page, '');
    assert.ok((await db.doc('rateLimits/report_u_ananya').get()).exists);
  });

  test('a filled trap or a send under 3 seconds stores nothing and says ok', async () => {
    assert.deepEqual(await call('reportProblem', null, { ...FIXTURE, website: 'x' }), { ok: true, ref: null });
    assert.deepEqual(await call('reportProblem', null, { ...FIXTURE, openedMs: 900 }), { ok: true, ref: null });
    assert.equal((await problems()).length, 0);
    assert.equal((await db.collection('rateLimits').get()).size, 0);
  });

  test('a bad field is refused as invalid-argument with the field', async () => {
    await assert.rejects(call('reportProblem', null, { ...FIXTURE, text: 'x'.repeat(2001) }), (e) => e.code === 'invalid-argument' && e.details?.field === 'text');
    assert.equal((await problems()).length, 0);
  });

  test('a page of javascript:alert(1) is stored as text', async () => {
    await call('reportProblem', null, { ...FIXTURE, context: { ...FIXTURE.context, page: 'javascript:alert(1)' } });
    assert.equal((await problems())[0].data().answers.page, 'javascript:alert(1)');
  });

  test('a 6th report from one address in 10 minutes is refused; another address still gets through', async () => {
    for (let i = 0; i < 5; i++) await call('reportProblem', null, FIXTURE);
    await assert.rejects(call('reportProblem', null, FIXTURE), code('resource-exhausted'));
    await call('reportProblem', null, FIXTURE, from('198.51.100.7'));
    assert.equal((await problems()).length, 6);
  });

  test('two instances share one count (the limits live in Firestore)', async () => {
    const mk = () => R.makeReport({ db, FieldValue, Timestamp, key: () => 'k', origins: R.pageOrigins(PROJECT), isAdminCaller: async () => false, queueMails: instant.queueMails, logger: { info() {} } });
    const [one, two] = [mk(), mk()];
    const req = { data: FIXTURE, rawRequest: from('192.0.2.44') };
    for (let i = 0; i < 5; i++) await (i % 2 ? one : two).reportProblem(req);
    await assert.rejects(one.reportProblem(req), (e) => e.code === 'resource-exhausted');
    await assert.rejects(two.reportProblem(req), (e) => e.code === 'resource-exhausted');
  });

  test('IPv6: one /56 is held to four times the per-address numbers', async () => {
    for (let i = 0; i < 20; i++) await call('reportProblem', null, FIXTURE, from(`2001:db8:aa:bb${String(i).padStart(2, '0')}::1`));
    await assert.rejects(call('reportProblem', null, FIXTURE, from('2001:db8:aa:bb99::1')), code('resource-exhausted'));
  });

  test('over the day cap the project says closed-today', async () => {
    const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    await db.doc('rateLimits/report_global').set({ day, count: 200 });
    await assert.rejects(call('reportProblem', null, FIXTURE), code('unavailable'));
    assert.equal((await problems()).length, 0);
  });

  test('Mark fixed: refused to visitors and members; a reviewer marks it Done with its audit entry and the email', async () => {
    const { ref } = await call('reportProblem', null, FIXTURE);
    const id = (await problems())[0].id;
    const data = { id, email: true, message: 'Thanks for telling us. It works again.' };
    await assert.rejects(call('reportFixed', null, data), code('unauthenticated'));
    await assert.rejects(call('reportFixed', MEMBER, data), code('permission-denied'));
    await assert.rejects(call('reportFixed', tok('u2', 'u2@example.com', false, { reviewer: true }), data), code('permission-denied'));
    const r = await call('reportFixed', REVIEWER, data);
    assert.deepEqual(r, { ok: true, emailed: true, reason: null });
    const s = (await db.doc(`submissions/${id}`).get()).data();
    assert.equal(s.status, 'done');
    const audit = (await db.doc(`auditLog/${s.lastAuditId}`).get()).data();
    assert.equal(audit.actor, 'rev');
    assert.equal(audit.subId, id);
    assert.equal(audit.to, 'done');
    const mail = (await db.doc(`mail/sub-${id}-fixed`).get()).data();
    assert.equal(mail.to, 'visitor@example.com');
    assert.deepEqual(mail.message, { subject: `About your problem report ${ref}`, text: data.message });
    // the same email again is never queued twice
    assert.equal((await call('reportFixed', ADMIN, data)).emailed, false);
  });

  test('Mark fixed emails to one typed address count against the per-address cap', async () => {
    const ids = [];
    for (let i = 0; i < 4; i++) {
      await call('reportProblem', null, FIXTURE, from(`192.0.2.${10 + i}`));
    }
    for (const d of await problems()) ids.push(d.id);
    const sent = [];
    for (const id of ids) sent.push((await call('reportFixed', ADMIN, { id, email: true, message: 'Fixed.' })).emailed);
    assert.deepEqual(sent, [true, true, true, false]);
  });

  test('Mark fixed only works on a problem report, and without an email sends none', async () => {
    await db.doc('submissions/AAAAAAAAAAAAAAAAAAAA').set({ type: 'contact', status: 'new' });
    await assert.rejects(call('reportFixed', ADMIN, { id: 'AAAAAAAAAAAAAAAAAAAA', email: false, message: '' }), code('not-found'));
    await call('reportProblem', null, FIXTURE);
    const id = (await problems())[0].id;
    assert.deepEqual(await call('reportFixed', ADMIN, { id, email: false, message: '' }), { ok: true, emailed: false, reason: null });
    assert.equal((await db.doc(`mail/sub-${id}-fixed`).get()).exists, false);
    assert.ok(reminders);
  });
});
