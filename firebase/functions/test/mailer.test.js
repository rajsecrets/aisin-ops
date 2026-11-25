// npm test   The mail sender (src/mailer.js), offline: a fake SMTP transport and an in-memory Firestore (test/fake.js).
// Encryption, template rendering, the daily cap, sending once, the switches, and the error path.
// The same paths against the real Firestore emulator are in mailer.emulator.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  encryptPassword, decryptPassword, cleanSettings, renderMail, processMail, drainMail, saveSettings, sendTest,
  plainError, publicStatus, mailKind, recipients, MAIL_DAILY_CAP, DEFAULT_HOST,
} from '../src/mailer.js';
import { fakeDb, fakeSmtp, smtpError, quiet } from './fake.js';

const KEY = 'k'.repeat(43);
const PW = 'not-a-real-password-1';
const NOW = new Date('2026-10-20T05:30:00Z');   // 11:00 IST
const ADMIN = { uid: 'boss', token: { email: 'boss@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000), admin: true } };
// owners() in firestore.rules and OWNER_EMAIL in src/config.js: only this caller may save or test the mailbox (F1)
const OWNER = { uid: 'own', token: { email: 'adityaraj.ceo@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000) } };
const CFG = { user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, secure: true, fromName: 'AI Safety India', replyTo: 'contact@example.org' };
const emailsDir = new URL('../../../web/src/emails/', import.meta.url);
const tplFile = (name) => {
  const html = readFileSync(new URL(`${name}.html`, emailsDir), 'utf8');
  return { subject: html.match(/<title>([\s\S]*?)<\/title>/)[1], html, text: readFileSync(new URL(`${name}.txt`, emailsDir), 'utf8') };
};
const connected = (extra = {}) => ({ 'private/mail': { ...CFG, password: encryptPassword(PW, KEY, CFG.user) }, ...extra });
const deps = (smtp, o = {}) => ({ secret: KEY, createTransport: smtp.createTransport, now: NOW, logger: quiet, ...o });

// ---------- encryption ----------

test('the password: AES-256-GCM round trip, a fresh IV each time, no plain text stored', () => {
  const a = encryptPassword(PW, KEY, 'team@example.org'), b = encryptPassword(PW, KEY, 'team@example.org');
  assert.equal(a.alg, 'aes-256-gcm');
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ct, b.ct);
  assert.ok(!JSON.stringify(a).includes(PW));
  assert.equal(Buffer.from(a.iv, 'base64').length, 12);
  assert.equal(Buffer.from(a.tag, 'base64').length, 16);
  assert.equal(decryptPassword(a, KEY, 'team@example.org'), PW);
  assert.equal(decryptPassword(a, KEY, 'TEAM@example.org'), PW, 'the address is compared lower case');
});

test('the password: a wrong key, another address or a changed byte cannot open it', () => {
  const box = encryptPassword(PW, KEY, 'team@example.org');
  assert.throws(() => decryptPassword(box, 'x'.repeat(43), 'team@example.org'), { code: 'BAD_KEY' });
  assert.throws(() => decryptPassword(box, KEY, 'other@example.org'), { code: 'BAD_KEY' });
  const ct = Buffer.from(box.ct, 'base64'); ct[0] ^= 1;
  assert.throws(() => decryptPassword({ ...box, ct: ct.toString('base64') }, KEY, 'team@example.org'), { code: 'BAD_KEY' });
  assert.throws(() => encryptPassword(PW, 'short', 'team@example.org'), { code: 'NO_KEY' });
  assert.throws(() => encryptPassword(PW, undefined, 'team@example.org'), { code: 'NO_KEY' });
});

// ---------- settings ----------

test('settings: defaults, and the password is only optional when one is saved for the same address', () => {
  const c = cleanSettings({ user: ' Team@Example.org ', password: PW });
  assert.equal(c.ok, true);
  assert.deepEqual(c.cfg, { user: 'team@example.org', host: DEFAULT_HOST, port: 465, secure: true, fromName: 'Maithili at AI Safety India', replyTo: '' });
  assert.equal(cleanSettings({ user: 'team@example.org' }).field, 'password');
  const prev = { user: 'team@example.org', host: DEFAULT_HOST, port: 465, password: encryptPassword(PW, KEY, 'team@example.org') };
  assert.equal(cleanSettings({ user: 'team@example.org' }, prev).ok, true);
  assert.equal(cleanSettings({ user: 'new@example.org' }, prev).field, 'password', 'a new address needs its own password');
  assert.equal(cleanSettings({ user: 'nope', password: PW }).field, 'user');
  assert.equal(cleanSettings({ user: 'team@example.org', password: PW, host: 'smtp hostinger' }).field, 'host');
  assert.equal(cleanSettings({ user: 'team@example.org', password: PW, port: 'abc' }).field, 'port');
  assert.equal(cleanSettings({ user: 'team@example.org', password: PW, replyTo: 'x@' }).field, 'replyTo');
  assert.equal(cleanSettings({ user: 'team@example.org', password: PW, port: 587 }).cfg.secure, false);
  assert.equal(cleanSettings({ user: 'team@example.org', password: PW, fromName: 'Evil" <x@y.z>\r\nBcc: a@b.c' }).cfg.fromName, 'Evil x@y.z Bcc: a@b.c');
});

test('saveMailSettings: checks the login before saving, stores only the encrypted password', async () => {
  const db = fakeDb(), smtp = fakeSmtp();
  const r = await saveSettings(db, OWNER, { user: 'team@example.org', password: PW, replyTo: 'contact@example.org' }, deps(smtp));
  assert.equal(r.ok, true);
  assert.equal(smtp.opened[0].host, 'smtp.hostinger.com');
  assert.equal(smtp.opened[0].port, 465);
  assert.equal(smtp.opened[0].secure, true);
  const p = db.data('private/mail');
  assert.equal(p.user, 'team@example.org');
  assert.ok(!JSON.stringify(p).includes(PW), 'no plain password in private/mail');
  assert.equal(decryptPassword(p.password, KEY, p.user), PW);
  const s = db.data('settings/mailStatus');
  assert.equal(s.state, 'connected');
  assert.equal(s.from, 'Maithili at AI Safety India <team@example.org>');
  assert.equal(s.passwordSaved, true);
  assert.ok(!JSON.stringify(s).includes(PW) && !('password' in s), 'the status has no password in any form');
  assert.ok(!JSON.stringify(r).includes(PW) && !JSON.stringify(r).includes(p.password.ct), 'nothing of the password goes back to the page');
  assert.equal(r.status.state, 'connected');

  // Change the From name only: no password needed, the saved one is reused and still checked.
  const r2 = await saveSettings(db, OWNER, { user: 'team@example.org', fromName: 'AISIN Team' }, deps(smtp));
  assert.equal(r2.ok, true);
  assert.equal(smtp.opened[1].auth.pass, PW);
  assert.equal(db.data('settings/mailStatus').from, 'AISIN Team <team@example.org>');
});

test('saveMailSettings: a wrong password is not saved, and the status says why in plain words', async () => {
  const db = fakeDb(), smtp = fakeSmtp({ verify: smtpError('EAUTH', 535, 'Invalid login: 535 5.7.8 Error: authentication failed') });
  const r = await saveSettings(db, OWNER, { user: 'team@example.org', password: 'wrong' }, deps(smtp));
  assert.equal(r.ok, false);
  assert.equal(r.field, 'password');
  assert.match(r.error, /did not accept this email address and password/);
  assert.equal(db.data('private/mail'), undefined, 'nothing saved');
  const s = db.data('settings/mailStatus');
  assert.equal(s.state, 'error');
  assert.equal(s.lastError, r.error);
  assert.equal(s.lastErrorCode, 'EAUTH');
  assert.ok(!JSON.stringify(s).includes('wrong'));
});

test('saveMailSettings: no MAIL_KEY means no server call and a clear message', async () => {
  const db = fakeDb(), smtp = fakeSmtp();
  const r = await saveSettings(db, OWNER, { user: 'team@example.org', password: PW }, deps(smtp, { secret: '' }));
  assert.equal(r.ok, false);
  assert.match(r.error, /MAIL_KEY/);
  assert.equal(smtp.opened.length, 0);
});

// ---------- F1: the owner only, and the saved password never goes to a new server ----------

test('saveMailSettings and sendTestMail: an admin who is not the owner is refused, and no server is contacted', async () => {
  const db = fakeDb(connected()), smtp = fakeSmtp();
  const r = await saveSettings(db, ADMIN, { user: CFG.user, host: 'smtp.attacker.example', port: 587 }, deps(smtp));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'NOT_OWNER');
  assert.match(r.error, /Only the owner can change mail settings/);
  const t = await sendTest(db, ADMIN, deps(smtp));
  assert.equal(t.code, 'NOT_OWNER');
  assert.equal(smtp.opened.length, 0, 'no SMTP connection for a non-owner');
  assert.equal(db.data('private/mail').host, 'smtp.hostinger.com', 'nothing changed');
  assert.equal(db.data('settings/mailStatus'), undefined, 'no status written');
  const shout = { uid: 'own', token: { email: 'ADITYARAJ.CEO@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000) } };
  assert.equal((await saveSettings(fakeDb(), shout, { user: CFG.user, password: PW }, deps(fakeSmtp()))).ok, true, 'the owner email in any case');
});

test('saveMailSettings: a new host, port or address without the password is refused before any connection', async () => {
  for (const change of [{ host: 'smtp.attacker.example' }, { port: 587 }, { user: 'other@example.org' }]) {
    const db = fakeDb(connected()), smtp = fakeSmtp();
    const r = await saveSettings(db, OWNER, { user: CFG.user, host: CFG.host, port: CFG.port, ...change }, deps(smtp));
    assert.equal(r.ok, false, JSON.stringify(change));
    assert.equal(r.field, 'password', JSON.stringify(change));
    assert.match(r.error, /needs the password again/);
    assert.equal(smtp.opened.length, 0, 'the stored password is never sent: ' + JSON.stringify(change));
  }
  // The same host, port and address: the saved password is reused with them only.
  const db = fakeDb(connected()), smtp = fakeSmtp();
  assert.equal((await saveSettings(db, OWNER, { user: CFG.user, host: 'SMTP.Hostinger.com ', port: '465' }, deps(smtp))).ok, true);
  assert.equal(smtp.opened[0].host, 'smtp.hostinger.com');
  // A new host with a new password is fine, and that password is the one used.
  const r = await saveSettings(db, OWNER, { user: CFG.user, host: 'smtp.example.net', port: 587, password: 'another-pass' }, deps(smtp));
  assert.equal(r.ok, true);
  assert.equal(smtp.opened[1].host, 'smtp.example.net');
  assert.equal(smtp.opened[1].auth.pass, 'another-pass');
  assert.equal(db.data('private/mail').host, 'smtp.example.net');
});

test('saveMailSettings: IP literals, localhost, single labels and ports other than 465 and 587 are refused', async () => {
  const bad = ['127.0.0.1', '10.0.0.5', '169.254.169.254', '0x7f.1', '[::1]', '::1', 'localhost', 'mail.localhost', 'smtp', 'printer.local',
    'metadata.google.internal', '1.2.3.4.nip', '1.2.3.4', 'smtp.hostinger.com.', '-smtp.example.com'];
  for (const host of bad) {
    const db = fakeDb(), smtp = fakeSmtp();
    const r = await saveSettings(db, OWNER, { user: CFG.user, password: PW, host }, deps(smtp));
    if (host === '1.2.3.4.nip') { assert.equal(r.ok, true, 'a real DNS name that starts with digits is fine'); continue; }
    assert.equal(r.field, 'host', host);
    assert.equal(smtp.opened.length, 0, host);
  }
  for (const port of [25, 2525, 22, 80, 443, 0, 65536, 'abc', 465.5]) {
    const smtp = fakeSmtp();
    const r = await saveSettings(fakeDb(), OWNER, { user: CFG.user, password: PW, port }, deps(smtp));
    assert.equal(r.field, 'port', String(port));
    assert.equal(smtp.opened.length, 0, String(port));
  }
  for (const port of [465, 587, '587']) assert.equal(cleanSettings({ user: CFG.user, password: PW, port }).ok, true, String(port));
});

test('saveMailSettings: the owner can save, and the saved settings are the ones used', async () => {
  const db = fakeDb(), smtp = fakeSmtp();
  const r = await saveSettings(db, OWNER, { user: CFG.user, password: PW, host: 'smtp.hostinger.com', port: 587 }, deps(smtp));
  assert.equal(r.ok, true);
  assert.equal(r.status.port, 587);
  assert.equal(smtp.opened[0].requireTLS, true);
  const p = db.data('private/mail');
  assert.deepEqual([p.user, p.host, p.port], [CFG.user, 'smtp.hostinger.com', 587]);
  assert.equal(p.updatedBy, 'own');
});

test('plain errors for the usual SMTP failures', () => {
  assert.match(plainError(smtpError('ETIMEDOUT')), /Could not reach the mail server/);
  assert.match(plainError(smtpError('EDNS', undefined, 'getaddrinfo ENOTFOUND smtp.hostingr.com')), /Could not reach/);
  assert.match(plainError(smtpError('ESOCKET', undefined, 'wrong version number')), /secure connection/);
  assert.match(plainError(smtpError('EENVELOPE', 550)), /refused the address/);
  assert.match(plainError(smtpError('EMESSAGE', 554, 'daily sending quota exceeded')), /holding back/);
  for (const m of ['EAUTH', 'ETIMEDOUT', 'X'].map((c) => plainError(smtpError(c)))) assert.ok(!m.includes('\u2014'), 'no em dashes');
});

test('publicStatus: only safe fields, and "none" without a document', () => {
  assert.deepEqual(publicStatus(null), { state: 'none' });
  const p = publicStatus({ state: 'connected', user: 'team@example.org', password: { ct: 'x' }, lastTestAt: NOW });
  assert.equal(p.lastTestAt, NOW.toISOString());
  assert.ok(!('password' in p));
});

// ---------- rendering ----------

test('templates render with Handlebars as the extension did: {{x}} escaped in html, {{{x}}} as written in text', () => {
  const tpl = tplFile('form-new');
  const data = { type_label: 'advising request', headline: 'New advising request.', name: "Priya O'Brien", first_name: 'Priya', received_at: '20 October, 10:42 IST',
    ref: 'ADV-4K7Q', facts: [{ label: 'Email', value: 'priya@example.com', first: true }, { label: 'Stage', value: 'R&D', first: false }],
    excerpt_label: 'Where are you stuck?', excerpt: 'Between <two> paths', action_label: 'Open in Inbox', action_url: 'https://aisafetyindia.org/admin-v2/inbox#f/advising?a=1&b=2', full_in: 'the Inbox', preview: 'Pune.' };
  const m = renderMail({ to: 'x@example.com', template: { name: 'form-new', data } }, tpl);
  assert.equal(m.subject, 'New advising request', 'v2.10 (A11): the subject is the form type only, never the typed name');
  assert.ok(m.html.includes('Priya O&#x27;Brien'));
  assert.ok(m.html.includes('Between &lt;two&gt; paths'));
  assert.ok(m.html.includes('R&amp;D'));
  assert.ok(!m.html.includes('{{'), 'every field filled');
  assert.ok(m.text.includes("Priya O'Brien"));
  assert.ok(m.text.includes('https://aisafetyindia.org/admin-v2/inbox#f/advising?a=1&b=2'));
  assert.ok(m.text.includes('Stage: R&D'));
});

test('the reminder template: {{#if where}} hides the row; a message document is sent as written', () => {
  const tpl = tplFile('reminder');
  const base = { title: 'Applications close on Friday.', when: 'Friday 31 October', note: 'Finish it.', action_label: 'Apply', action_url: 'https://aisafetyindia.org/apply.html', unsubscribe_url: 'https://example.org/u' };
  const without = renderMail({ template: { name: 'reminder', data: base } }, tpl);
  const withWhere = renderMail({ template: { name: 'reminder', data: { ...base, where: 'Delhi' } } }, tpl);
  assert.ok(!without.html.includes('Delhi') && withWhere.html.includes('Delhi'));
  assert.equal(without.subject, 'Applications close on Friday.');
  const m = renderMail({ message: { subject: 'Hello {{x}}', text: 'Plain' } });
  assert.deepEqual(m, { subject: 'Hello {{x}}', text: 'Plain' });
  assert.throws(() => renderMail({ template: { name: 'nope' } }, null), { code: 'NO_TEMPLATE' });
  assert.throws(() => renderMail({}), { code: 'BAD_DOC' });
});

test('mail kinds come from the kind the writers already set', () => {
  assert.equal(mailKind({ kind: 'app-received' }), 'confirmation');
  assert.equal(mailKind({ kind: 'form-received-advising' }), 'confirmation');
  assert.equal(mailKind({ kind: 'app-team' }), 'team');
  assert.equal(mailKind({ kind: 'form-new-org' }), 'team');
  assert.equal(mailKind({ kind: 'reminder-closingSoon-7' }), 'reminder');
  assert.equal(mailKind({ kind: 'reminder-test' }), 'test');
  assert.equal(mailKind({ kind: 'decision' }), 'other');
  assert.equal(mailKind({ kind: 'uptime-down' }), 'other');
});

// ---------- sending ----------

const tplDocs = () => ({ 'emailTemplates/received': tplFile('received'), 'emailTemplates/reminder': tplFile('reminder') });
const appMail = (o = {}) => ({ to: 'asha@example.com', template: { name: 'received', data: { first_name: 'Asha', name_comma: ', Asha', track: 'AI Governance', cohort: 'Cohort 2', decision_date: 'Friday 20 November', action_url: 'https://aisafetyindia.org/account.html' } },
  kind: 'app-received', createdBy: 'function:applicationEmails', createdAt: NOW, ...o });

test('sendMail: sends once, writes delivery as the extension did, and a second trigger does nothing', async () => {
  const db = fakeDb(connected({ ...tplDocs(), 'mail/a1': appMail() })), smtp = fakeSmtp();
  const r = await processMail(db, 'a1', deps(smtp));
  assert.equal(r.state, 'SUCCESS');
  assert.equal(smtp.sent.length, 1);
  const m = smtp.sent[0];
  assert.deepEqual(m.from, { name: 'AI Safety India', address: 'team@example.org' });
  assert.deepEqual(m.to, ['asha@example.com']);
  assert.equal(m.replyTo, 'contact@example.org');
  assert.equal(m.subject, 'We have your application');
  assert.ok(m.html.includes('Asha') && m.text.includes('Asha'));
  assert.equal(smtp.opened[0].auth.pass, PW);
  const d = db.data('mail/a1').delivery;
  assert.equal(d.state, 'SUCCESS');
  assert.equal(d.attempts, 1);
  assert.ok(d.endTime instanceof Date);
  assert.equal(d.error, null);
  assert.equal(d.info.messageId, '<m1@test>');
  assert.ok(db.data('mail/a1').expireAt instanceof Date, 'a TTL date is added when the writer left it out');
  assert.equal(db.data('mailCounters/2026-10-20').sent, 1);

  const again = await processMail(db, 'a1', deps(smtp));
  assert.equal(again.skipped, 'already SUCCESS');
  assert.equal(smtp.sent.length, 1, 'never twice');
  assert.equal(db.data('mailCounters/2026-10-20').sent, 1);
});

test('sendMail: the document replyTo wins; a missing document is skipped', async () => {
  const db = fakeDb(connected({ ...tplDocs(), 'mail/t1': appMail({ kind: 'app-team', replyTo: 'asha@example.com' }) })), smtp = fakeSmtp();
  await processMail(db, 't1', deps(smtp));
  assert.equal(smtp.sent[0].replyTo, 'asha@example.com');
  assert.equal((await processMail(db, 'gone', deps(smtp))).skipped, 'gone');
});

test('sendMail: an SMTP failure is ERROR with a plain message, counted once, never logged with the body', async () => {
  const logs = [];
  const logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  const db = fakeDb(connected({ ...tplDocs(), 'mail/a1': appMail() })), smtp = fakeSmtp({ send: smtpError('EAUTH', 535) });
  const r = await processMail(db, 'a1', deps(smtp, { logger }));
  assert.equal(r.state, 'ERROR');
  const d = db.data('mail/a1').delivery;
  assert.equal(d.state, 'ERROR');
  assert.equal(d.attempts, 1);
  assert.equal(d.errorCode, 'EAUTH');
  assert.match(d.error, /did not accept/);
  assert.equal(db.data('settings/mailStatus').state, 'error', 'a login failure shows in Settings');
  const all = JSON.stringify(logs);
  assert.ok(!all.includes(PW) && !all.includes('Asha') && !all.includes('asha@example.com'), 'logs carry ids and codes only');
  assert.equal((await processMail(db, 'a1', deps(fakeSmtp()))).skipped, 'already ERROR', 'an error is final, as with the extension');
});

test('sendMail: a missing template or a bad address is ERROR without a send', async () => {
  const db = fakeDb(connected({ 'mail/x1': appMail({ template: { name: 'not-a-template', data: {} } }), 'mail/x2': appMail({ to: 'not an address' }), 'mail/x3': appMail({ to: [] }) })), smtp = fakeSmtp();
  assert.equal((await processMail(db, 'x1', deps(smtp))).state, 'ERROR');
  assert.match(db.data('mail/x1').delivery.error, /not in emailTemplates/);
  assert.equal((await processMail(db, 'x2', deps(smtp))).state, 'ERROR');
  assert.equal((await processMail(db, 'x3', deps(smtp))).state, 'ERROR');
  assert.equal(smtp.sent.length, 0);
});

test('sendMail: the switches in settings/notifications, reminder test mode and the reminder cap', async () => {
  const reminder = (o = {}) => ({ to: 'p@example.com', template: { name: 'reminder', data: { title: 'T', when: 'W', note: 'N', action_label: 'A', action_url: 'https://aisafetyindia.org/apply.html', unsubscribe_url: 'https://example.org/u?u=1' } }, kind: 'reminder-notApplied', createdAt: NOW, ...o });
  const db = fakeDb(connected({ ...tplDocs(),
    'settings/notifications': { confirmations: false, teamNotices: false },
    'mail/c1': appMail(), 'mail/t1': appMail({ kind: 'form-new-advising' }), 'mail/d1': appMail({ kind: 'decision' }),
    'mail/r1': reminder(), 'mail/r2': reminder(), 'mail/r3': reminder(), 'mail/rt': reminder({ kind: 'reminder-test' }) }));
  const smtp = fakeSmtp();
  assert.equal((await processMail(db, 'c1', deps(smtp))).state, 'SKIPPED');
  assert.match(db.data('mail/c1').delivery.error, /Confirmations are switched off/);
  assert.equal((await processMail(db, 't1', deps(smtp))).state, 'SKIPPED');
  assert.equal((await processMail(db, 'd1', deps(smtp))).state, 'SUCCESS', 'decisions are not behind the instant switches');
  // settings/reminders missing: test mode counts as on, so no live reminder goes out. The test reminder always does.
  assert.equal((await processMail(db, 'r1', deps(smtp))).state, 'SKIPPED');
  assert.match(db.data('mail/r1').delivery.error, /test mode/);
  assert.equal((await processMail(db, 'rt', deps(smtp))).state, 'SUCCESS');
  db.store.set('settings/reminders', { testMode: false });
  db.store.delete('mail/r1'); db.store.set('mail/r1', reminder());
  assert.equal((await processMail(db, 'r1', deps(smtp, { reminderCap: 2 }))).state, 'SUCCESS');
  assert.equal(smtp.sent.at(-1).headers['List-Unsubscribe'], '<https://example.org/u?u=1>');
  assert.equal((await processMail(db, 'r2', deps(smtp, { reminderCap: 2 }))).state, 'SUCCESS');
  assert.equal((await processMail(db, 'r3', deps(smtp, { reminderCap: 2 }))).state, 'SKIPPED', 'over the reminder cap');
  assert.match(db.data('mail/r3').delivery.error, /reminder daily cap of 2/);
  assert.equal(db.data('mailCounters/2026-10-20').reminders, 2);
  assert.equal(db.data('mailCounters/2026-10-20').sent, 4);
});

test('the daily cap: over it, mail waits as RETRY and goes out the next India day', async () => {
  const seed = connected(tplDocs());
  for (let i = 1; i <= 4; i++) seed[`mail/m${i}`] = appMail({ kind: 'decision', createdAt: new Date(NOW.getTime() + i * 1000) });
  const db = fakeDb(seed), smtp = fakeSmtp();
  for (let i = 1; i <= 4; i++) await processMail(db, `m${i}`, deps(smtp, { cap: 2 }));
  assert.equal(smtp.sent.length, 2);
  assert.equal(db.data('mail/m3').delivery.state, 'RETRY');
  assert.equal(db.data('mail/m3').delivery.errorCode, 'DAILY_CAP');
  assert.match(db.data('mail/m3').delivery.error, /limit of 2 emails/);
  assert.equal(db.data('mailCounters/2026-10-20').sent, 2);

  // Same day: the hourly sweep finds the cap still full and stops at once.
  let r = await drainMail(db, deps(smtp, { cap: 2 }));
  assert.equal(r.waiting, 1);
  assert.equal(smtp.sent.length, 2);
  // Next India day (00:30 IST): both go out, oldest first, each once.
  const tomorrow = new Date('2026-10-20T19:00:00Z');
  r = await drainMail(db, deps(smtp, { cap: 2, now: tomorrow }));
  assert.equal(r.sent, 2);
  assert.equal(smtp.sent.length, 4);
  assert.equal(db.data('mail/m3').delivery.state, 'SUCCESS');
  assert.equal(db.data('mailCounters/2026-10-21').sent, 2);
  r = await drainMail(db, deps(smtp, { cap: 2, now: tomorrow }));
  assert.equal(r.sent, 0, 'nothing left');
  assert.equal(MAIL_DAILY_CAP, 900, 'under Hostinger\'s 1,000 a day');
});

test('not set up yet: mail waits as RETRY, then the sweep sends it once the account is saved; old mail is given up', async () => {
  const db = fakeDb({ ...tplDocs(), 'mail/a1': appMail(), 'mail/old': appMail({ createdAt: new Date(NOW.getTime() - 4 * 864e5) }) }), smtp = fakeSmtp();
  assert.equal((await processMail(db, 'a1', deps(smtp))).state, 'RETRY');
  assert.equal(db.data('mail/a1').delivery.errorCode, 'NOT_SET_UP');
  db.store.set('mail/old', { ...db.data('mail/old'), delivery: { state: 'RETRY', attempts: 0 } });
  const first = await drainMail(db, deps(smtp));
  assert.equal(first.waiting, 1);
  assert.equal(first.gaveUp, 1);
  assert.equal(db.data('mail/old').delivery.errorCode, 'GAVE_UP');
  await saveSettings(db, OWNER, { user: CFG.user, password: PW }, deps(smtp));
  const r = await drainMail(db, deps(smtp));
  assert.equal(r.sent, 1);
  assert.equal(db.data('mail/a1').delivery.state, 'SUCCESS');
  assert.equal(smtp.sent.length, 1);
});

test('a send that stopped part way is marked ERROR by the sweep, never sent again blindly', async () => {
  const db = fakeDb(connected({ ...tplDocs(), 'mail/p1': appMail({ delivery: { state: 'PROCESSING', attempts: 0, leaseExpireTime: new Date(NOW.getTime() - 1000) } }),
    'mail/p2': appMail({ delivery: { state: 'PROCESSING', attempts: 0, leaseExpireTime: new Date(NOW.getTime() + 60000) } }) })), smtp = fakeSmtp();
  const r = await drainMail(db, deps(smtp));
  assert.equal(r.stopped, 1);
  assert.equal(db.data('mail/p1').delivery.state, 'ERROR');
  assert.equal(db.data('mail/p2').delivery.state, 'PROCESSING', 'still inside its lease');
  assert.equal(smtp.sent.length, 0);
});

// ---------- the test email ----------

test('sendTestMail: a branded email to the caller only, counted, and the status remembers when', async () => {
  const db = fakeDb(connected()), smtp = fakeSmtp();
  const r = await sendTest(db, OWNER, deps(smtp));
  assert.equal(r.ok, true);
  assert.equal(r.to, 'adityaraj.ceo@gmail.com');
  assert.equal(smtp.sent.length, 1);
  const m = smtp.sent[0];
  assert.equal(m.to, 'adityaraj.ceo@gmail.com');
  assert.equal(m.subject, 'Test email from AI Safety India');
  assert.ok(m.html.includes('https://www.aisafetyindia.org/logo/horizontal.png'), 'the logo, on the canonical www site');
  assert.ok(m.html.includes('Libre Baskerville'), 'the serif headline');
  assert.ok(m.html.includes('#9B1C2E'), 'one crimson button');
  assert.ok(m.text.includes('Sent from: AI Safety India <team@example.org>'));
  assert.ok(!m.html.includes('\u2014') && !m.text.includes('\u2014'), 'no em dashes');
  const s = db.data('settings/mailStatus');
  assert.equal(s.state, 'connected');
  assert.equal(+s.lastTestAt, +NOW);
  assert.equal(db.data('mailCounters/2026-10-20').sent, 1);
});

test('sendTestMail: not set up, unverified caller, or the server says no', async () => {
  assert.match((await sendTest(fakeDb(), OWNER, deps(fakeSmtp()))).error, /Save the sending address/);
  assert.equal((await sendTest(fakeDb(connected()), { uid: 'x', token: { email: 'adityaraj.ceo@gmail.com', email_verified: false } }, deps(fakeSmtp()))).code, 'NOT_OWNER', 'the owner address unverified is not the owner');
  const db = fakeDb(connected());
  const r = await sendTest(db, OWNER, deps(fakeSmtp({ send: smtpError('ETIMEDOUT') })));
  assert.equal(r.ok, false);
  assert.match(r.error, /Could not reach/);
  assert.equal(db.data('settings/mailStatus').state, 'error');
  assert.match(db.data('settings/mailStatus').lastError, /Could not reach/);
});

// ---------- v2.10 Y5 (red team B4 B5, A3 A5): lanes and the priority reserve ----------

test('mail lanes and priority: what anyone can cause has a lane; decisions, replies, account mail and alerts are priority', async () => {
  const { mailLane, mailPriority } = await import('../src/mailer.js');
  assert.equal(mailLane({ kind: 'form-received-contact' }), 'forms');
  assert.equal(mailLane({ kind: 'form-new-advising' }), 'forms');
  assert.equal(mailLane({ kind: 'app-received' }), 'applications');
  assert.equal(mailLane({ kind: 'app-team' }), 'applications');
  for (const kind of ['decision', 'sub-reply', 'alert-security', 'uptime-down', undefined]) {
    assert.equal(mailLane({ kind }), null, String(kind));
    assert.equal(mailPriority({ kind }), true, String(kind));
  }
  assert.equal(mailPriority({ kind: 'decision', template: { name: 'verify-email' } }), true);
  for (const kind of ['form-received-org', 'app-received', 'reminder-closingSoon']) assert.equal(mailPriority({ kind }), false, kind);
});

test('the budget adds up: every lane, the reminders at their ceiling and the reserve fit in the daily cap', async () => {
  const C = await import('../src/config.js');
  const { MAX_DAILY_CAP } = await import('../src/reminders.js');
  const { TYPES } = await import('../src/instant.js');
  const types = Object.keys(TYPES).length;
  assert.ok(C.MAIL_LANES.forms >= types * (C.CONFIRM_PER_TYPE_DAY + C.TEAM_PER_TYPE_DAY), 'the forms lane never cuts a type inside its own budget');
  assert.ok(C.MAIL_LANES.applications >= C.APP_CONFIRM_PER_DAY + C.APP_TEAM_PER_DAY);
  assert.ok(C.MAIL_LANES.forms + C.MAIL_LANES.applications + MAX_DAILY_CAP + C.PRIORITY_RESERVE <= MAIL_DAILY_CAP);
  assert.ok(C.PRIORITY_RESERVE >= 100, 'room for a day of decisions');
});

test('B5 A5: a full forms lane skips form mail; applications, reminders and decisions still go', async () => {
  const rem = { to: 'p@example.com', template: { name: 'reminder', data: { title: 'T', when: 'W', note: 'N', action_label: 'A', action_url: 'https://aisafetyindia.org/apply.html' } }, kind: 'reminder-notApplied', createdAt: NOW };
  const db = fakeDb(connected({ ...tplDocs(), 'settings/reminders': { testMode: false },
    'mailCounters/2026-10-20': { sent: 200, lanes: { forms: 200 } },
    'mail/f1': appMail({ kind: 'form-received-contact' }), 'mail/f2': appMail({ kind: 'form-new-contact' }),
    'mail/a1': appMail(), 'mail/r1': rem, 'mail/d1': appMail({ kind: 'decision' }) }));
  const smtp = fakeSmtp();
  for (const id of ['f1', 'f2']) {
    assert.equal((await processMail(db, id, deps(smtp))).state, 'SKIPPED', id);
    assert.equal(db.data(`mail/${id}`).delivery.errorCode, 'LANE_FULL');
  }
  for (const id of ['a1', 'r1', 'd1']) assert.equal((await processMail(db, id, deps(smtp))).state, 'SUCCESS', id);
  assert.deepEqual(db.data('mailCounters/2026-10-20').lanes, { forms: 200, applications: 1 });
});

test('B4 A3: past cap minus the reserve only priority mail goes; form, application and reminder mail is skipped, never queued', async () => {
  const { PRIORITY_RESERVE } = await import('../src/config.js');
  const rem = { to: 'p@example.com', template: { name: 'reminder', data: { title: 'T', when: 'W', note: 'N', action_label: 'A', action_url: 'https://aisafetyindia.org/apply.html' } }, kind: 'reminder-notApplied', createdAt: NOW };
  const seed = connected({ ...tplDocs(), 'settings/reminders': { testMode: false },
    'mailCounters/2026-10-20': { sent: MAIL_DAILY_CAP - PRIORITY_RESERVE },
    'mail/a1': appMail(), 'mail/f1': appMail({ kind: 'form-received-org' }), 'mail/r1': rem });
  for (const t of ['accepted', 'rejected', 'waitlist', 'interview-invite']) seed[`mail/d-${t}`] = appMail({ kind: 'decision', template: { name: 'received', data: {} } });
  seed['mail/reply'] = appMail({ kind: 'sub-reply', template: undefined, message: { subject: 'Re', text: 'Hello' } });
  seed['mail/alert'] = appMail({ kind: 'uptime-down', template: undefined, message: { subject: 'Down', text: 'Down' } });
  const db = fakeDb(seed), smtp = fakeSmtp();
  for (const id of ['a1', 'f1', 'r1']) {
    assert.equal((await processMail(db, id, deps(smtp))).state, 'SKIPPED', id);
    assert.equal(db.data(`mail/${id}`).delivery.errorCode, 'RESERVED', id);
  }
  for (const id of ['d-accepted', 'd-rejected', 'd-waitlist', 'd-interview-invite', 'reply', 'alert']) {
    assert.equal((await processMail(db, id, deps(smtp))).state, 'SUCCESS', id);
  }
  assert.equal(smtp.sent.length, 6);
  // and the reserve is only the last 150: the day's real cap still stops priority mail at 900
  db.store.set('mailCounters/2026-10-20', { sent: MAIL_DAILY_CAP });
  db.store.set('mail/d2', appMail({ kind: 'decision' }));
  assert.equal((await processMail(db, 'd2', deps(smtp))).state, 'RETRY');
});

test('the sweep sends priority mail first, so waiting form mail never holds back a decision', async () => {
  const seed = connected(tplDocs());
  seed['mail/old-form'] = appMail({ kind: 'form-received-contact', createdAt: new Date(NOW.getTime() - 3600e3), delivery: { state: 'RETRY', attempts: 0 } });
  seed['mail/new-decision'] = appMail({ kind: 'decision', createdAt: NOW, delivery: { state: 'RETRY', attempts: 0 } });
  const db = fakeDb(seed), smtp = fakeSmtp();
  const r = await drainMail(db, deps(smtp, { cap: 1, reserve: 0 }));
  assert.equal(r.sent, 1);
  assert.equal(db.data('mail/new-decision').delivery.state, 'SUCCESS');
  assert.equal(db.data('mail/old-form').delivery.state, 'RETRY');
});

test('B1: the mailer refuses to send to an address with a comment, quotes or an invisible character', () => {
  for (const to of ['victim(1)@example.com', '(x)victim@example.com', 'victim@(c)example.com', 'victim@example.com(z)', '"victim"@example.com',
    'victim@ex­ample.com', 'vic​tim@example.com', 'victim@example.com:', 'victim@[example.com]', 'victim%40example.com@example.com']) {
    assert.equal(recipients({ to }), null, JSON.stringify(to));
  }
  assert.deepEqual(recipients({ to: 'victim@example.com' }), ['victim@example.com']);
});
