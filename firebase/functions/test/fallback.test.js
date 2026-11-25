// npm test   The mail fallback (src/mailer.js, Phase 7 item 2), offline: fake SMTP transports for Hostinger and for the
// fallback provider, and the in-memory Firestore from fake.js. Off by default (FALLBACK_ENABLED false); every test below
// that switches it on passes the fallback config in, as index.js would with the flag on.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encryptPassword, processMail, drainMail, sendTest, parseFallback, serverDown, fallbackOptions,
  MAIL_FALLBACK_KEY, FALLBACK_SECRETS, FALLBACK_PROVIDERS, NO_FALLBACK, BREAKER_FAILS, BREAKER_MS,
} from '../src/mailer.js';
import { FALLBACK_ENABLED } from '../src/config.js';
import { fakeDb, fakeSmtp, smtpError, quiet } from './fake.js';

const KEY = 'k'.repeat(43);
const PW = 'not-a-real-password-3';
const NOW = new Date('2026-10-20T05:30:00Z');   // 11:00 IST
const CFG = { user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, secure: true, fromName: 'AI Safety India', replyTo: '' };
const SES_PASS = 'ses-smtp-password-never-logged';
const SES = parseFallback(JSON.stringify({ provider: 'ses', user: 'AKIAEXAMPLEUSER', pass: SES_PASS, from: 'team@example.org' }), quiet);
const OWNER = { uid: 'own', token: { email: 'adityaraj.ceo@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000) } };
const later = (ms) => new Date(NOW.getTime() + ms);

const mail = (o = {}) => ({ to: 'asha@example.com', message: { subject: 'Hello', text: 'Plain text.' }, kind: 'decision', createdAt: NOW, ...o });
const seed = (extra = {}) => ({ 'private/mail': { ...CFG, password: encryptPassword(PW, KEY, CFG.user) }, ...extra });
// Two fake servers: createTransport picks one by host, as nodemailer would connect to one or the other.
function servers({ hostinger = {}, fallback = {} } = {}) {
  const h = fakeSmtp(hostinger), f = fakeSmtp(fallback);
  const verifies = { hostinger: 0 };
  const createTransport = (o) => {
    if (o.host === SES.host) return f.createTransport(o);
    const t = h.createTransport(o);
    const v = t.verify;
    t.verify = async () => { verifies.hostinger++; return v(); };
    return t;
  };
  return { createTransport, h, f, hb: hostinger, fbb: fallback, verifies };
}
const deps = (s, o = {}) => ({ secret: KEY, createTransport: s.createTransport, now: NOW, logger: quiet, fallback: SES, ...o });
const down = () => smtpError('ECONNECTION', undefined, 'connect ECONNREFUSED');

test('off by default: no flag, no secret declared, no secret on any function, mail exactly as before', async () => {
  assert.equal(FALLBACK_ENABLED, false);
  assert.equal(MAIL_FALLBACK_KEY, null);
  assert.deepEqual(FALLBACK_SECRETS, []);
  const { declaredParams } = await import('firebase-functions/params');
  assert.ok(!declaredParams.some((p) => p.name === 'MAIL_FALLBACK_KEY'), 'defineSecret is never called while the flag is off');
  // No fallback passed (what index.js does with the flag off): the delivery has no provider fields and Hostinger's
  // cap gives RETRY as it always did; no verify() call either.
  const db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail() })), s = servers();
  assert.equal((await processMail(db, 'a', deps(s, { fallback: null, cap: 1 }))).state, 'SUCCESS');
  assert.equal((await processMail(db, 'b', deps(s, { fallback: null, cap: 1 }))).state, 'RETRY');
  assert.equal(s.verifies.hostinger, 0);
  for (const id of ['a', 'b']) {
    const del = db.data(`mail/${id}`).delivery;
    assert.ok(!('provider' in del) && !('fallbackReason' in del), id);
  }
  assert.deepEqual(Object.keys(db.data('mailCounters/2026-10-20')).sort(), ['date', 'expireAt', 'reminders', 'sent']);
  assert.equal(s.f.sent.length, 0);
});

test('the secret: SES and Brevo defaults, "none", and every bad value means none with one error log, never its content', () => {
  assert.equal(SES.provider, 'ses'); assert.equal(SES.host, 'email-smtp.ap-south-1.amazonaws.com'); assert.equal(SES.port, 587); assert.equal(SES.dailyCap, 1000);
  const b = parseFallback('{"provider":"brevo","user":"u@example.org","pass":"p"}', quiet);
  assert.equal(b.host, 'smtp-relay.brevo.com'); assert.equal(b.dailyCap, 250); assert.equal(b.label, 'Brevo');
  assert.equal(parseFallback('{"provider":"ses","user":"u","pass":"p","dailyCap":50}', quiet).dailyCap, 50);
  assert.equal(parseFallback('{"provider":"ses","user":"u","pass":"p","dailyCap":5000}', quiet).dailyCap, 1000, 'never above the provider default');
  assert.equal(parseFallback('{"provider":"none"}', quiet), NO_FALLBACK);
  assert.equal(parseFallback('', quiet), NO_FALLBACK);
  for (const bad of ['not json SECRET-1', '[]', '{"provider":"mailgun","user":"u","pass":"SECRET-2"}', '{"provider":"ses","user":"u"}',
    '{"provider":"ses","user":"u","pass":"SECRET-3","port":25}', '{"provider":"ses","user":"u","pass":"SECRET-4","host":"127.0.0.1"}',
    '{"provider":"ses","user":"u","pass":"SECRET-5","host":"localhost"}', '{"provider":"toString","user":"u","pass":"SECRET-6"}',
    '{"provider":"ses","user":"u","pass":"SECRET-7","from":"not an address"}']) {
    const logs = [];
    const logger = { error: (...a) => logs.push(a) };
    assert.equal(parseFallback(bad, logger), NO_FALLBACK, bad);
    assert.equal(parseFallback(bad, logger), NO_FALLBACK, bad);
    assert.equal(logs.length, 1, `${bad}: one log per value`);
    assert.ok(!JSON.stringify(logs).includes('SECRET'), 'the value is never logged');
  }
  assert.deepEqual(Object.keys(FALLBACK_PROVIDERS).sort(), ['brevo', 'ses']);
});

test('transport options: STARTTLS on 587 and 2587, TLS on 465 and 2465', () => {
  assert.deepEqual([fallbackOptions(SES).secure, fallbackOptions(SES).requireTLS], [false, true]);
  const tls = parseFallback('{"provider":"ses","user":"u","pass":"p","port":465}', quiet);
  assert.deepEqual([fallbackOptions(tls).secure, fallbackOptions(tls).requireTLS], [true, false]);
  assert.equal(fallbackOptions(SES).auth.pass, SES_PASS);
});

test('what counts as "server unreachable": connection, TLS, login, 421 and 45x; not a refused recipient', () => {
  for (const e of [down(), smtpError('ETIMEDOUT'), smtpError('ESOCKET'), smtpError('EDNS'), smtpError('ETLS'), smtpError('EAUTH', 535),
    smtpError('EPROTOCOL', 421), smtpError('EENVELOPE', 451), smtpError('EPROTOCOL', 454)]) assert.equal(serverDown(e), true, `${e.code} ${e.responseCode}`);
  for (const e of [smtpError('EENVELOPE', 550), smtpError('EENVELOPE', 553), smtpError('EMESSAGE', 554), Object.assign(new Error('x'), { code: 'BAD_DOC' }),
    Object.assign(new Error('x'), { code: 'NO_TEMPLATE' }), null]) assert.equal(serverDown(e), false, String(e?.code));
});

test('under the cap: Hostinger, checked with verify() first, provider written', async () => {
  const db = fakeDb(seed({ 'mail/a': mail() })), s = servers();
  const r = await processMail(db, 'a', deps(s));
  assert.deepEqual(r, { state: 'SUCCESS', provider: 'hostinger', fallbackReason: null });
  assert.equal(s.verifies.hostinger, 1); assert.equal(s.h.sent.length, 1); assert.equal(s.f.sent.length, 0);
  const del = db.data('mail/a').delivery;
  assert.equal(del.provider, 'hostinger'); assert.equal(del.fallbackReason, null);
  const c = db.data('mailCounters/2026-10-20');
  assert.equal(c.sent, 1); assert.deepEqual(c.byProvider, { hostinger: 1 }); assert.equal(c.fallbackSent, undefined);
});

test('over Hostinger\'s cap: the fallback sends it with DAILY_CAP, from the fallback address, on its own count', async () => {
  const db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail({ replyTo: 'asha@example.com' }) })), s = servers();
  await processMail(db, 'a', deps(s, { cap: 1 }));
  const r = await processMail(db, 'b', deps(s, { cap: 1 }));
  assert.deepEqual(r, { state: 'SUCCESS', provider: 'ses', fallbackReason: 'DAILY_CAP' });
  assert.equal(s.h.sent.length, 1); assert.equal(s.f.sent.length, 1);
  assert.deepEqual(s.f.sent[0].from, { name: 'AI Safety India', address: 'team@example.org' });
  assert.equal(s.f.sent[0].replyTo, 'asha@example.com');
  assert.equal(s.f.opened[0].auth.user, 'AKIAEXAMPLEUSER');
  const del = db.data('mail/b').delivery;
  assert.equal(del.state, 'SUCCESS'); assert.equal(del.provider, 'ses'); assert.equal(del.fallbackReason, 'DAILY_CAP');
  const c = db.data('mailCounters/2026-10-20');
  assert.equal(c.sent, 1, 'Hostinger\'s count is unchanged'); assert.equal(c.fallbackSent, 1); assert.deepEqual(c.byProvider, { hostinger: 1, ses: 1 });
});

test('fallback "none" keeps today\'s RETRY over the cap; both caps reached is RETRY too', async () => {
  let db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail() })), s = servers();
  await processMail(db, 'a', deps(s, { cap: 1, fallback: NO_FALLBACK }));
  assert.equal((await processMail(db, 'b', deps(s, { cap: 1, fallback: NO_FALLBACK }))).state, 'RETRY');
  assert.equal(db.data('mail/b').delivery.errorCode, 'DAILY_CAP'); assert.equal(db.data('mail/b').delivery.provider, null);
  assert.equal(s.verifies.hostinger, 0, 'no fallback, no verify: the send is as today');

  const small = parseFallback('{"provider":"ses","user":"u","pass":"p","dailyCap":1}', quiet);
  db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail(), 'mail/c': mail() })); s = servers();
  const fbServers = { ...s, createTransport: (o) => s.createTransport(o.host === small.host ? { ...o, host: SES.host } : o) };
  for (const id of ['a', 'b']) await processMail(db, id, deps(fbServers, { cap: 1, fallback: small }));
  const r = await processMail(db, 'c', deps(fbServers, { cap: 1, fallback: small }));
  assert.equal(r.state, 'RETRY'); assert.match(r.reason, /limits are reached \(1 emails through Hostinger, 1 through Amazon SES\)/);
  assert.equal(s.h.sent.length + s.f.sent.length, 2);
});

test('the breaker: three unreachable failures open it, the third mail goes through the fallback, the fourth skips Hostinger', async () => {
  const db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail(), 'mail/c': mail(), 'mail/d': mail() }));
  const s = servers({ hostinger: { verify: down() } });
  for (const id of ['a', 'b']) {
    const r = await processMail(db, id, deps(s));
    assert.equal(r.state, 'RETRY', id);
    const del = db.data(`mail/${id}`).delivery;
    assert.equal(del.errorCode, 'SMTP_DOWN'); assert.match(del.error, /not sent; it is tried again/);
  }
  assert.equal(db.data('mailCounters/2026-10-20').smtpFails, 2);
  assert.equal(db.data('mailCounters/2026-10-20').sent, 0, 'counts taken at claim time are given back');
  const third = await processMail(db, 'c', deps(s));
  assert.deepEqual(third, { state: 'SUCCESS', provider: 'ses', fallbackReason: 'SMTP_DOWN' });
  assert.equal(BREAKER_FAILS, 3);
  const until = db.data('settings/mailStatus').breakerUntil;
  assert.equal(until.getTime(), NOW.getTime() + BREAKER_MS); assert.equal(BREAKER_MS, 30 * 60 * 1000);
  const before = s.verifies.hostinger;
  const fourth = await processMail(db, 'd', deps(s, { now: later(60_000) }));
  assert.equal(fourth.fallbackReason, 'SMTP_DOWN');
  assert.equal(s.verifies.hostinger, before, 'while open, Hostinger is not tried');
  assert.equal(s.h.sent.length, 0); assert.equal(s.f.sent.length, 2);
  // The sweep picks up the two that waited: the breaker is open, so they go through the fallback, each once.
  const r = await drainMail(db, deps(s, { now: later(120_000) }));
  assert.equal(r.sent, 2); assert.equal(s.f.sent.length, 4);
  for (const id of ['a', 'b']) assert.equal(db.data(`mail/${id}`).delivery.provider, 'ses');
  assert.equal(db.data('mailCounters/2026-10-20').fallbackSent, 4);
});

test('after 30 minutes one mail tries Hostinger again; a success closes the breaker and resets the count', async () => {
  const hb = { verify: down() };
  const db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail(), 'mail/c': mail(), 'mail/d': mail() })), s = servers({ hostinger: hb });
  for (const id of ['a', 'b', 'c']) await processMail(db, id, deps(s));
  assert.ok(db.data('settings/mailStatus').breakerUntil);
  hb.verify = null;                                     // Hostinger is back
  const r = await processMail(db, 'd', deps(s, { now: later(BREAKER_MS + 60_000) }));
  assert.deepEqual(r, { state: 'SUCCESS', provider: 'hostinger', fallbackReason: null });
  assert.equal(db.data('mailCounters/2026-10-20').smtpFails, 0);
  assert.equal(db.data('settings/mailStatus').breakerUntil, null);
});

test('a success between failures resets the count, so only failures in a row open the breaker', async () => {
  const hb = { verify: down() };
  const db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail(), 'mail/c': mail(), 'mail/d': mail() })), s = servers({ hostinger: hb });
  await processMail(db, 'a', deps(s)); await processMail(db, 'b', deps(s));
  hb.verify = null;
  await processMail(db, 'c', deps(s));
  assert.equal(db.data('mailCounters/2026-10-20').smtpFails, 0);
  hb.verify = down();
  assert.equal((await processMail(db, 'd', deps(s))).state, 'RETRY', 'one failure after a success does not open it');
  assert.equal(db.data('settings/mailStatus')?.breakerUntil ?? null, null);
});

test('a refused recipient (550) is ERROR as today and does not count toward the breaker', async () => {
  const db = fakeDb(seed({ 'mail/a': mail() })), s = servers({ hostinger: { send: smtpError('EENVELOPE', 550) } });
  const r = await processMail(db, 'a', deps(s));
  assert.equal(r.state, 'ERROR');
  const del = db.data('mail/a').delivery;
  assert.equal(del.provider, 'hostinger'); assert.equal(del.errorCode, 'EENVELOPE');
  assert.equal(db.data('mailCounters/2026-10-20').smtpFails, undefined);
  assert.equal(s.f.sent.length, 0);
});

test('an error after the message was handed over (DATA) is ERROR, never failed over and never resent', async () => {
  const db = fakeDb(seed({ 'mail/a': mail() })), s = servers({ hostinger: { send: smtpError('ETIMEDOUT', undefined, 'Timeout') } });
  const r = await processMail(db, 'a', deps(s));
  assert.equal(r.state, 'ERROR');
  assert.equal(s.f.sent.length, 0, 'it may have arrived: no second copy through the fallback');
  assert.equal(db.data('mailCounters/2026-10-20').smtpFails, undefined, 'the server answered, so it was not down');
  assert.equal((await drainMail(db, deps(s))).sent, 0);
  assert.equal((await processMail(db, 'a', deps(servers()))).skipped, 'already ERROR');
});

test('reminders never use the fallback: over the cap they wait, and they go to Hostinger without the verify step', async () => {
  const rem = (o = {}) => mail({ kind: 'reminder-notApplied', ...o });
  const db = fakeDb(seed({ 'settings/reminders': { testMode: false }, 'mail/r1': rem(), 'mail/r2': rem(), 'mail/x': mail() })), s = servers();
  assert.equal((await processMail(db, 'r1', deps(s, { cap: 1 }))).state, 'SUCCESS');
  assert.equal(s.verifies.hostinger, 0, 'a reminder is sent exactly as today');
  const r = await processMail(db, 'r2', deps(s, { cap: 1 }));
  assert.equal(r.state, 'RETRY'); assert.equal(db.data('mail/r2').delivery.errorCode, 'DAILY_CAP');
  assert.equal(s.f.sent.length, 0);
  // With the breaker open a reminder still goes to Hostinger (and fails as today if it is down), never to the fallback.
  const db2 = fakeDb(seed({ 'settings/reminders': { testMode: false }, 'settings/mailStatus': { breakerUntil: later(BREAKER_MS) }, 'mail/r3': rem() }));
  const s2 = servers({ hostinger: { send: down() } });
  assert.equal((await processMail(db2, 'r3', deps(s2))).state, 'ERROR');
  assert.equal(s2.f.sent.length, 0);
  assert.equal(db2.data('mail/r3').delivery.provider, 'hostinger');
});

test('the fallback itself failing is ERROR with its provider, and Hostinger\'s Settings status is left alone', async () => {
  const db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail() })), s = servers({ fallback: { send: smtpError('EAUTH', 535) } });
  await processMail(db, 'a', deps(s, { cap: 1 }));
  const r = await processMail(db, 'b', deps(s, { cap: 1 }));
  assert.equal(r.state, 'ERROR'); assert.match(r.reason, /Amazon SES did not take the email \(EAUTH\)/);
  const del = db.data('mail/b').delivery;
  assert.equal(del.provider, 'ses'); assert.equal(del.fallbackReason, 'DAILY_CAP');
  assert.equal(db.data('settings/mailStatus'), undefined, 'a fallback login problem does not mark Hostinger as broken');
});

test('every SUCCESS and ERROR carries the provider; logs carry ids, kinds and providers, never the key, the user or the body', async () => {
  const logs = [];
  const logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  const db = fakeDb(seed({ 'mail/a': mail(), 'mail/b': mail(), 'mail/c': mail(), 'mail/d': mail({ to: 'nobody' }) }));
  const s = servers({ hostinger: { verify: down() } });
  for (const id of ['a', 'b', 'c', 'd']) await processMail(db, id, deps(s, { logger }));
  for (const id of ['c', 'd']) assert.ok('provider' in db.data(`mail/${id}`).delivery, id);
  assert.equal(db.data('mail/c').delivery.provider, 'ses');
  const all = JSON.stringify(logs);
  for (const secret of [SES_PASS, 'AKIAEXAMPLEUSER', PW, 'Plain text.', 'asha@example.com']) assert.ok(!all.includes(secret), secret);
  assert.ok(logs.some(([m, o]) => m === 'mail' && o.provider === 'ses' && o.fallbackReason === 'SMTP_DOWN'));
  assert.ok(logs.some(([m, o]) => m === 'hostinger unreachable' && o.breaker === 'open'));
});

test('sendTestMail through the fallback: the owner only, to their own address, counted on the fallback', async () => {
  const db = fakeDb(seed()), s = servers();
  const r = await sendTest(db, OWNER, deps(s), { via: 'fallback' });
  assert.equal(r.ok, true); assert.equal(r.provider, 'ses');
  assert.equal(s.f.sent.length, 1); assert.equal(s.h.sent.length, 0);
  assert.deepEqual(s.f.sent[0].to, 'adityaraj.ceo@gmail.com');
  assert.match(s.f.sent[0].text, /came through the fallback, Amazon SES/);
  assert.equal(db.data('mailCounters/2026-10-20').fallbackSent, 1);
  const none = await sendTest(fakeDb(seed()), OWNER, deps(s, { fallback: NO_FALLBACK }), { via: 'fallback' });
  assert.equal(none.code, 'NO_FALLBACK');
  const admin = { uid: 'boss', token: { email: 'boss@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000), admin: true } };
  assert.equal((await sendTest(fakeDb(seed()), admin, deps(s), { via: 'fallback' })).code, 'NOT_OWNER');
  // The usual Hostinger test is unchanged.
  const h = await sendTest(fakeDb(seed()), OWNER, deps(servers()));
  assert.equal(h.ok, true);
});
