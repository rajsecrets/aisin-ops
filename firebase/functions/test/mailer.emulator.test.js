// The mail sender (src/mailer.js) against the Firestore emulator, with a fake SMTP transport. Emulator only.
// Skipped when FIRESTORE_EMULATOR_HOST is not set, so plain `npm test` stays offline.
// What the in-memory tests cannot show: real transactions, so two triggers for one document at the same moment
// still send once, and two sends racing for the last place under the daily cap still respect it.
import { test, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSmtp, quiet } from './fake.js';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-aisin';
const KEY = 'k'.repeat(43);
const PW = 'not-a-real-password-2';

describe('mail sender (emulator)', { skip: !EMULATOR && 'FIRESTORE_EMULATOR_HOST not set' }, () => {
  let db, fns, M, Timestamp;
  const deps = (smtp, o = {}) => ({ secret: KEY, createTransport: smtp.createTransport, logger: quiet, ...o });
  const mail = (o = {}) => ({ to: 'asha@example.com', message: { subject: 'Hello', text: 'Plain text.' }, kind: 'decision', createdBy: 'test', createdAt: Timestamp.now(), ...o });

  before(async () => {
    if (!PROJECT.startsWith('demo-')) throw new Error('Function tests run against a demo- project only.');
    process.env.GCLOUD_PROJECT = PROJECT;
    process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: PROJECT });
    process.env.MAIL_KEY = KEY;
    fns = await import('../index.js');   // initializeApp
    M = await import('../src/mailer.js');
    const F = await import('firebase-admin/firestore');
    Timestamp = F.Timestamp;
    db = F.getFirestore();
  });

  beforeEach(async () => {
    const res = await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
    assert.ok(res.ok, 'clear emulator');
  });

  const connect = () => db.doc('private/mail').set({ user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, secure: true, fromName: 'AI Safety India', replyTo: '',
    password: M.encryptPassword(PW, KEY, 'team@example.org') });

  test('the deployed trigger: before set up, a new mail waits as RETRY and nothing is sent', async () => {
    await db.doc('mail/w1').set(mail());
    const r = await fns.sendMail.run({ params: { mailId: 'w1' } });
    assert.equal(r.state, 'RETRY');
    const d = (await db.doc('mail/w1').get()).get('delivery');
    assert.equal(d.state, 'RETRY');
    assert.equal(d.errorCode, 'NOT_SET_UP');
  });

  test('two triggers for the same document at once: one send', async () => {
    await connect();
    await db.doc('mail/a1').set(mail());
    const smtp = fakeSmtp();
    const rs = await Promise.all([M.processMail(db, 'a1', deps(smtp)), M.processMail(db, 'a1', deps(smtp)), M.processMail(db, 'a1', deps(smtp))]);
    assert.equal(smtp.sent.length, 1);
    assert.equal(rs.filter((r) => r.state === 'SUCCESS').length, 1);
    const d = (await db.doc('mail/a1').get()).get('delivery');
    assert.equal(d.state, 'SUCCESS');
    assert.equal(d.attempts, 1);
    assert.ok(d.endTime instanceof Timestamp);
    assert.equal((await db.doc(`mailCounters/${(await import('../src/config.js')).istDay()}`).get()).get('sent'), 1);
  });

  test('the cap holds when sends race for the last places', async () => {
    await connect();
    const smtp = fakeSmtp();
    for (let i = 0; i < 6; i++) await db.doc(`mail/m${i}`).set(mail());
    const rs = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => M.processMail(db, `m${i}`, deps(smtp, { cap: 3 }))));
    assert.equal(smtp.sent.length, 3);
    assert.equal(rs.filter((r) => r.state === 'RETRY').length, 3);
  });

  test('uptime still counts today\'s mail by delivery.state', async () => {
    await connect();
    const smtp = fakeSmtp();
    await db.doc('mail/ok').set(mail());
    await db.doc('mail/bad').set(mail({ to: 'nobody' }));
    await M.processMail(db, 'ok', deps(smtp));
    await M.processMail(db, 'bad', deps(smtp));
    const { countMailToday } = await import('../src/uptime.js');
    const c = await countMailToday(db, new Date(), { Timestamp });
    assert.equal(c.sent, 1);
    assert.equal(c.failed, 1);
  });

  test('saveMailSettings and sendTestMail write private/mail and settings/mailStatus, never the password in clear', async () => {
    const smtp = fakeSmtp();
    const auth = { uid: 'own', token: { email: 'adityaraj.ceo@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000) } };   // owners()
    const r = await M.saveSettings(db, auth, { user: 'team@example.org', password: PW }, deps(smtp));
    assert.equal(r.ok, true);
    const p = (await db.doc('private/mail').get()).data();
    assert.ok(!JSON.stringify(p).includes(PW));
    assert.equal(M.decryptPassword(p.password, KEY, p.user), PW);
    const t = await M.sendTest(db, auth, deps(smtp));
    assert.equal(t.ok, true);
    const s = (await db.doc('settings/mailStatus').get()).data();
    assert.equal(s.state, 'connected');
    assert.ok(s.lastTestAt instanceof Timestamp);
    assert.ok(!JSON.stringify(s).includes(PW) && !('password' in s));
  });

  // The fallback (off by default) against real transactions: the fallback cap holds when sends race, and the breaker
  // and its counts land in mailCounters and settings/mailStatus as the offline tests expect.
  test('fallback on: over the cap the fallback takes the rest up to its own cap, and the breaker opens after three', async () => {
    await connect();
    const fb = M.parseFallback(JSON.stringify({ provider: 'ses', user: 'u', pass: 'p', dailyCap: 2 }), quiet);
    const h = fakeSmtp(), f = fakeSmtp();
    const createTransport = (o) => (o.host === fb.host ? f : h).createTransport(o);
    for (let i = 0; i < 5; i++) await db.doc(`mail/c${i}`).set(mail());
    const rs = await Promise.all([0, 1, 2, 3, 4].map((i) => M.processMail(db, `c${i}`, deps({ createTransport }, { cap: 1, fallback: fb }))));
    assert.equal(h.sent.length, 1); assert.equal(f.sent.length, 2);
    assert.equal(rs.filter((r) => r.state === 'RETRY').length, 2);
    const day = (await import('../src/config.js')).istDay();
    const c = (await db.doc(`mailCounters/${day}`).get()).data();
    assert.equal(c.sent, 1); assert.equal(c.fallbackSent, 2); assert.deepEqual(c.byProvider, { hostinger: 1, ses: 2 });

    const down = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' });
    const h2 = fakeSmtp({ verify: down }), f2 = fakeSmtp();
    const ct2 = (o) => (o.host === fb.host ? f2 : h2).createTransport(o);
    const big = M.parseFallback(JSON.stringify({ provider: 'ses', user: 'u', pass: 'p' }), quiet);
    for (let i = 0; i < 3; i++) { await db.doc(`mail/d${i}`).set(mail()); await M.processMail(db, `d${i}`, deps({ createTransport: ct2 }, { fallback: big })); }
    assert.equal((await db.doc('mail/d2').get()).get('delivery.provider'), 'ses');
    assert.equal((await db.doc(`mailCounters/${day}`).get()).get('smtpFails'), 3);
    assert.ok((await db.doc('settings/mailStatus').get()).get('breakerUntil') instanceof Timestamp);
    assert.equal(h2.sent.length, 0);
  });

  test('the deployed callables: an admin who is not the owner gets permission-denied and nothing is read or written', async () => {
    await connect();
    const admin = { uid: 'boss', token: { email: 'boss@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000), admin: true } };
    await db.doc('staff/boss').set({ role: 'admin' });
    for (const [name, data] of [['saveMailSettings', { user: 'team@example.org', host: 'smtp.attacker.example', port: 587 }], ['sendTestMail', {}]]) {
      await assert.rejects(fns[name].run({ auth: admin, data, rawRequest: {} }), (e) => e.code === 'permission-denied', name);
      await assert.rejects(fns[name].run({ data, rawRequest: {} }), (e) => e.code === 'unauthenticated', name + ' signed out');
    }
    assert.equal((await db.doc('private/mail').get()).get('host'), 'smtp.hostinger.com');
    assert.equal((await db.doc('settings/mailStatus').get()).exists, false);
  });
});
