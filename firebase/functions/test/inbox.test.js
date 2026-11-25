// node --test test/inbox.test.js   The admin mailbox (src/inbox/), offline: a fake IMAP client (test/inbox-fake.js), the
// in-memory Firestore and the fake SMTP transport (test/fake.js). No test connects to a mail server or uses a real login.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeInbox, InboxError, LIMITS, threadsOf, replyRecipients, safeName, safeType } from '../src/inbox/inbox.js';
import { partsOf, referencesOf, decodeBytes, snippetOf, IMAP_HOST } from '../src/inbox/imap.js';
import { encryptPassword, mailOwner } from '../src/mailer.js';
import { strongSignIn } from '../src/signin.js';
import { fakeDb, fakeSmtp, smtpError } from './fake.js';
import { fakeImap, mail } from './inbox-fake.js';

const KEY = 'k'.repeat(43);
const PW = 'not-a-real-password-1';
const CFG = { user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, secure: true, fromName: 'AI Safety India', replyTo: '' };
const authTime = Math.floor(Date.now() / 1000);
const google = { firebase: { sign_in_provider: 'google.com' }, auth_time: authTime, email_verified: true };
const ADMIN = { uid: 'adm', token: { ...google, email: 'admin@example.com', admin: true } };
const OWNER = { uid: 'own', token: { ...google, email: 'adityaraj.ceo@gmail.com', admin: true } };
const OPERATOR = { uid: 'op1', token: { ...google, email: 'op@example.com' } };
const STRANGER = { uid: 'str', token: { ...google, email: 'someone@example.com' } };
const WEAK = { uid: 'adm', token: { email: 'admin@example.com', email_verified: true, admin: true, firebase: { sign_in_provider: 'password' }, auth_time: authTime } };

const seed = (extra = {}) => ({ 'private/mail': { ...CFG, password: encryptPassword(PW, KEY, CFG.user) }, 'staff/op1': { role: 'operator', email: 'op@example.com', name: 'Op One' }, ...extra });
const boxesOf = (messages = [], more = {}) => ({
  INBOX: { messages }, 'INBOX.Sent': { specialUse: '\\Sent' }, 'INBOX.Trash': { specialUse: '\\Trash' }, 'INBOX.Archive': { specialUse: '\\Archive' }, ...more,
});

function setup({ db = fakeDb(seed()), boxes = boxesOf(), smtp = fakeSmtp(), imapBehaviour = {}, lookup } = {}) {
  const imap = fakeImap(boxes, imapBehaviour);
  const logs = [];
  const clock = { t: Date.parse('2026-11-18T06:00:00Z') };
  const logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  const inbox = makeInbox({
    db, secret: () => KEY, createImap: imap.createImap, createTransport: smtp.createTransport, logger, now: () => clock.t,
    isAdminCaller: async (a) => a?.token?.email_verified === true && strongSignIn(a) && a.token.admin === true,
    isOwner: (a) => mailOwner(db, a),
    lookup: lookup || (async () => [{ address: '93.184.216.34', family: 4 }]),
  });
  const call = (auth, data) => inbox.adminMail({ auth, data });
  return { db, imap, smtp, logs, clock, call };
}
let ridN = 0;
const rid = () => `press-${String(++ridN).padStart(4, '0')}`;
const fails = async (p, code, reason) => {
  await assert.rejects(p, (e) => {
    assert.ok(e instanceof InboxError, `an InboxError, got ${e?.message}`);
    assert.equal(e.code, code);
    assert.equal(e.details.reason, reason);
    return true;
  });
};
const three = () => [
  mail({ uid: 1, subject: 'Career advising', text: 'I am moving from product management to policy work.\n\nThank you,\nRitu', date: '2026-11-18T04:00:00Z' }),
  mail({ uid: 2, from: 'Dev Anand <dev@example.com>', subject: 'Problem report', text: 'The form would not send.', flags: ['\\Seen'], date: '2026-11-18T04:30:00Z' }),
  mail({ uid: 3, subject: 'Re: Career advising', text: 'One more thing.\n\n> I am moving from product', inReplyTo: '<m1@example.com>', references: ['<m1@example.com>'], date: '2026-11-18T05:00:00Z' }),
];

// ---------- who may call ----------

test('access: signed out, a stranger, a weak sign-in and an operator who is not listed are refused before any connection', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  await fails(s.call(null, { action: 'status' }), 'unauthenticated', 'SIGN_IN');
  await fails(s.call(STRANGER, { action: 'status' }), 'permission-denied', 'NOT_ALLOWED');
  await fails(s.call(WEAK, { action: 'list', folder: 'inbox', mode: 'sync' }), 'permission-denied', 'NOT_ALLOWED');
  await fails(s.call(OPERATOR, { action: 'list', folder: 'inbox', mode: 'sync' }), 'permission-denied', 'NOT_ALLOWED');
  assert.equal(s.imap.state.connects, 0);
  assert.equal(s.imap.state.options.length, 0);
});

test('access: the owner lists an operator; read only does not allow sending; an admin cannot change the list', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  await fails(s.call(ADMIN, { action: 'setAccess', uid: 'op1', read: true, send: false }), 'permission-denied', 'NOT_ALLOWED');
  await fails(s.call(OWNER, { action: 'setAccess', uid: 'nobody', read: true, send: false }), 'not-found', 'GONE');
  const r = await s.call(OWNER, { action: 'setAccess', uid: 'op1', read: true, send: false });
  assert.deepEqual(r.operators, [{ uid: 'op1', name: 'Op One', email: 'op@example.com', read: true, send: false }]);
  const st = await s.call(OPERATOR, { action: 'status' });
  assert.deepEqual(st.can, { read: true, send: false, grant: false });
  const l = await s.call(OPERATOR, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.equal(l.threads.length, 2);
  await fails(s.call(OPERATOR, { action: 'send', requestId: rid(), mode: 'reply', folder: 'inbox', v: l.v, uid: 1, text: 'hi' }), 'permission-denied', 'NOT_ALLOWED');
  await fails(s.call(OPERATOR, { action: 'access' }), 'permission-denied', 'NOT_ALLOWED');
  await s.call(OWNER, { action: 'setAccess', uid: 'op1', read: false, send: false });
  await fails(s.call(OPERATOR, { action: 'status' }), 'permission-denied', 'NOT_ALLOWED');
  assert.ok(s.db.data('private/mailAccess'));
});

test('access: an operator whose staff record is gone loses the mailbox even if still listed', async () => {
  const db = fakeDb(seed({ 'private/mailAccess': { operators: { op1: { read: true, send: true } } }, 'staff/op1': { role: 'reviewer' } }));
  const s = setup({ db });
  await fails(s.call(OPERATOR, { action: 'status' }), 'permission-denied', 'NOT_ALLOWED');
});

// ---------- status and the saved login ----------

test('status: not set up, not Hostinger, a password that cannot be opened; none of them connects', async () => {
  let s = setup({ db: fakeDb({}) });
  assert.equal((await s.call(ADMIN, { action: 'status' })).reason, 'NOT_SET_UP');
  await fails(s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' }), 'failed-precondition', 'NOT_SET_UP');
  s = setup({ db: fakeDb({ 'private/mail': { ...CFG, host: 'smtp.evil.example', password: encryptPassword(PW, KEY, CFG.user) } }) });
  const st = await s.call(ADMIN, { action: 'status' });
  assert.equal(st.connected, false);
  assert.equal(st.reason, 'NOT_HOSTINGER');
  await fails(s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' }), 'failed-precondition', 'NOT_HOSTINGER');
  assert.equal(s.imap.state.options.length, 0, 'the saved password is never offered to another server');
  s = setup({ db: fakeDb({ 'private/mail': { ...CFG, password: encryptPassword(PW, 'x'.repeat(43), CFG.user) } }) });
  assert.equal((await s.call(ADMIN, { action: 'status' })).reason, 'NEEDS_PASSWORD');
  await fails(s.call(ADMIN, { action: 'read', folder: 'inbox', v: 1, uids: [1] }), 'failed-precondition', 'NEEDS_PASSWORD');
  assert.equal(s.imap.state.connects, 0);
});

test('the connection: only the fixed host and port, the checked address, the name on the certificate, no logging', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  const o = s.imap.state.options[0];
  assert.equal(o.host, '93.184.216.34');
  assert.equal(o.port, 993);
  assert.equal(o.secure, true);
  assert.equal(o.servername, IMAP_HOST);
  assert.equal(o.tls.servername, 'imap.hostinger.com');
  assert.equal(o.tls.rejectUnauthorized, true);
  assert.equal(o.logger, false);
  assert.deepEqual(o.auth, { user: 'team@example.org', pass: PW });
  assert.equal(s.imap.state.logouts, 1, 'closed after the call');
  assert.equal(s.imap.state.locks, 0);
});

test('the connection: a name that resolves to a private address is refused; a refused login says save the password again', async () => {
  let s = setup({ boxes: boxesOf(three()), lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '169.254.169.254', family: 4 }] });
  await fails(s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' }), 'unavailable', 'MAIL_DOWN');
  assert.equal(s.imap.state.options.length, 0);
  s = setup({ boxes: boxesOf(three()), imapBehaviour: { connect: Object.assign(new Error('Command failed'), { authenticationFailed: true }) } });
  await fails(s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' }), 'failed-precondition', 'NEEDS_PASSWORD');
  assert.equal(s.imap.state.logouts, 1, 'closed after an error too');
  s = setup({ boxes: boxesOf(three()), imapBehaviour: { connect: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) } });
  await fails(s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' }), 'unavailable', 'MAIL_DOWN');
});

// ---------- list ----------

test('list: cache first (empty), then sync fills it; conversations are grouped; the 15 second rule', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  const empty = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' });
  assert.deepEqual([empty.fresh, empty.threads.length, empty.syncedAt, s.imap.state.connects], [false, 0, null, 0]);
  const r = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.equal(r.fresh, true);
  assert.equal(r.v, 7001);
  assert.deepEqual([r.total, r.unread, r.nextBefore], [3, 2, null]);
  assert.equal(r.threads.length, 2);
  const [a, b] = r.threads;
  assert.deepEqual(a.uids, [3, 1]);
  assert.equal(a.count, 2);
  assert.equal(a.subject, 'Re: Career advising');
  assert.equal(a.snippet, 'One more thing.', 'quoted lines are left out of the first line');
  assert.equal(a.unread, true);
  assert.deepEqual(a.from, { name: 'Ritu Malhotra', address: 'ritu@example.com' });
  assert.match(a.id, /^t_[0-9a-f]{8}$/);
  assert.deepEqual([b.uids, b.unread, b.snippet], [[2], false, 'The form would not send.']);
  // the cache now answers without a connection, and a second sync inside 15 seconds does too
  const c = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' });
  assert.deepEqual(c.threads, r.threads);
  const again = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.equal(again.fresh, false);
  assert.equal(s.imap.state.connects, 1);
  s.clock.t += LIMITS.syncEveryMs + 1;
  s.imap.state.commands.length = 0;
  assert.equal((await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' })).fresh, true);
  assert.equal(s.imap.state.connects, 2);
  assert.equal(s.imap.state.commands.filter((x) => x[0] === 'fetch' && x[2].includes('bodyParts')).length, 0, 'known first lines are not read again');
  const cached = s.db.data('mailCache/inbox');
  assert.equal(cached.items.length, 3);
  assert.ok(!JSON.stringify(cached).includes('<m1@example.com>'), 'message ids are kept as short hashes only');
  assert.ok(!('text' in cached.items[0]) && !('html' in cached.items[0]), 'no body in the cache');
});

test('list: a folder the mailbox does not have is an empty list; older pages come from the mailbox, not the cache', async () => {
  const many = Array.from({ length: 5 }, (_, i) => mail({ uid: i + 1, subject: `S${i + 1}`, text: `t${i + 1}`, messageId: `<x${i + 1}@e.com>` }));
  const s = setup({ boxes: { INBOX: { messages: many } } });
  const arch = await s.call(ADMIN, { action: 'list', folder: 'archive', mode: 'sync' });
  assert.deepEqual([arch.total, arch.threads.length], [0, 0]);
  const older = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync', before: 3 });
  assert.deepEqual(older.threads.map((t) => t.uids[0]), [2, 1]);
  assert.equal(older.nextBefore, null);
  assert.equal(s.db.data('mailCache/inbox'), undefined);
  await fails(s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync', before: -1 }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'list', folder: 'drafts', mode: 'cache' }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'all' }), 'invalid-argument', 'BAD_REQUEST');
});

test('threadsOf: replies join by ids in any order, separate mail stays apart, newest conversation first', () => {
  const it = (uid, m, r, date, extra = {}) => ({ uid, m, r, date, subject: `s${uid}`, from: { name: `n${uid}`, address: `a${uid}@e.com` }, seen: true, flagged: false, answered: false, att: false, snippet: '', ...extra });
  const same = { subject: 'Plans' };
  const t = threadsOf([it(5, 'e', ['a', 'c'], 50, { subject: 'RE: Fwd: plans ' }), it(4, 'd', [], 40, { flagged: true }), it(3, 'c', ['a'], 30, { seen: false, subject: 'Re: Plans' }), it(1, 'a', [], 10, same), it(9, '', [], 5)]);
  assert.deepEqual(t.map((x) => x.uids), [[5, 3, 1], [4], [9]]);
  assert.deepEqual([t[0].unread, t[0].flagged, t[1].flagged, t[0].people], [true, false, true, ['n5', 'n3', 'n1']]);
  assert.equal(t[0].id, threadsOf([it(1, 'a', [], 10)])[0].id, 'the id comes from the oldest message');
  // an email that names the ids of two other conversations, with its own subject, joins neither and merges nothing
  const funder = it(1, 'f', [], 10, { subject: 'Grant agreement' }), lawyer = it(2, 'l', [], 20, { subject: 'Contract' });
  const ours = [it(41, 'o1', ['f'], 15, { subject: 'Re: Grant agreement' }), it(42, 'o2', ['l'], 25, { subject: 'Re: Contract' })];
  const attack = threadsOf([funder, lawyer, it(3, 'x', ['f', 'l'], 99, { subject: 'Re: new bank details' }), it(4, 'f', [], 98, { subject: 'Something else' })], ours);
  assert.deepEqual(attack.map((x) => [x.uids, x.sentUids]), [[[3], []], [[4], []], [[2], [42]], [[1], [41]]]);
});

// ---------- read ----------

test('read: plain text, marks it read in the mailbox and in the cache', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  const l = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  const r = await s.call(ADMIN, { action: 'read', folder: 'inbox', v: l.v, uids: [3, 1] });
  assert.equal(r.messages.length, 2);
  const m = r.messages.find((x) => x.uid === 1);
  assert.equal(m.text, 'I am moving from product management to policy work.\n\nThank you,\nRitu');
  assert.equal(m.html, null);
  assert.equal(m.messageId, '<m1@example.com>');
  assert.deepEqual(m.to, [{ name: '', address: 'team@example.org' }]);
  assert.equal(m.flags.seen, true);
  assert.ok(s.imap.state.boxes.INBOX.messages.every((x) => x.flags.has('\\Seen')));
  assert.equal((await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' })).unread, 0);
  assert.equal(s.imap.state.locks, 0);
});

test('read: markRead false leaves it unread; a wrong validity number is STALE; a missing message is GONE', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  await s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: [1], markRead: false });
  assert.ok(!s.imap.state.boxes.INBOX.messages[0].flags.has('\\Seen'));
  await fails(s.call(ADMIN, { action: 'read', folder: 'inbox', v: 9, uids: [1] }), 'failed-precondition', 'STALE');
  await fails(s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: [99] }), 'not-found', 'GONE');
  await fails(s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: Array.from({ length: 11 }, (_, i) => i + 1) }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'read', folder: 'inbox', uids: [1] }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: ['1'] }), 'invalid-argument', 'BAD_REQUEST');
  assert.equal(s.imap.state.locks, 0);
  assert.equal(s.imap.state.logouts, s.imap.state.connects);
});

test('read: HTML mail comes back as a safe page; remote pictures blocked until asked for; inline pictures become data', async () => {
  const html = '<html><head><style>p{color:red;background:url(https://track.example/bg.png)}</style></head><body onload="x()"><p>Hello <b>there</b></p>'
    + '<script>alert(1)</script><img src="https://cdn.example/a.png"><img src="cid:logo1"><img src="https://t.example/p.gif" width="1" height="1">'
    + '<a href="javascript:alert(1)">bad</a><a href="https://ok.example/x">ok</a><form action="https://x.example"><input></form></body></html>';
  const msg = mail({ uid: 1, subject: 'News', text: 'Hello there', html, inline: [{ id: 'logo1', type: 'image/png', content: 'PNGDATA' }],
    attachments: [{ name: '../../cv.pdf', type: 'application/pdf', content: 'PDF' }, { name: 'page.html', type: 'text/html', content: '<script>1</script>' }] });
  const s = setup({ boxes: boxesOf([msg]) });
  const m = (await s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: [1] })).messages[0];
  assert.equal(m.text, 'Hello there');
  assert.match(m.html, /^<!doctype html>/);
  assert.match(m.html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"/);
  for (const badThing of ['<script', 'onload', 'javascript:', 'cdn.example', 't.example', 'track.example', '<form', '<input', 'cid:']) assert.ok(!m.html.includes(badThing), badThing);
  assert.ok(m.html.includes(`data:image/png;base64,${Buffer.from('PNGDATA').toString('base64')}`), 'the inline picture');
  assert.ok(m.html.includes('href="https://ok.example/x" target="_blank" rel="noopener noreferrer"'));
  assert.equal(m.blockedImages, 2, 'one picture and one CSS background; the tracking pixel is removed, not counted');
  assert.equal(m.htmlTooLarge, false);
  assert.deepEqual(m.attachments, [
    { part: '3', name: '.._.._cv.pdf'.replace(/^\.+/, ''), type: 'application/pdf', size: 3, inline: false },
    { part: '4', name: 'page.html', type: 'application/octet-stream', size: 18, inline: false },
  ]);
  const withPics = (await s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: [1], images: true })).messages[0];
  assert.ok(withPics.html.includes('src="https://cdn.example/a.png"'));
  assert.ok(withPics.html.includes("img-src data: https:"));
  assert.ok(!withPics.html.includes('t.example'), 'the tracking pixel stays out');
  assert.equal(withPics.blockedImages, 0);
});

test('read: HTML over the limit is not cleaned: the text is shown and htmlTooLarge is set; HTML only mail gets text made from it', async () => {
  const big = `<p>${'x'.repeat(LIMITS.htmlBytes + 10)}</p>`;
  const s = setup({ boxes: boxesOf([mail({ uid: 1, text: 'short text', html: big }), mail({ uid: 2, html: '<div>Only <b>HTML</b> here</div><p>Second</p>' }), mail({ uid: 3, html: big })]) });
  const r = await s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: [1, 2, 3] });
  const [a, b, c] = [1, 2, 3].map((u) => r.messages.find((m) => m.uid === u));
  assert.deepEqual([a.html, a.htmlTooLarge, a.text], [null, true, 'short text']);
  assert.equal(b.text, 'Only HTML here\nSecond');
  assert.ok(b.html.includes('<div>Only <b>HTML</b> here</div>'));
  assert.equal(c.html, null);
  assert.equal(c.htmlTooLarge, true);
  assert.ok(c.text.startsWith('xxxx') && c.text.length <= LIMITS.textChars);
});

// ---------- flags and move ----------

test('flags: read, unread and flag change the mailbox and the cache; nothing to change is refused', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.deepEqual(await s.call(ADMIN, { action: 'flags', folder: 'inbox', v: 7001, uids: [1, 3, 99], set: { seen: true, flagged: true } }), { ok: true, changed: 2 });
  const box = s.imap.state.boxes.INBOX.messages;
  assert.ok(box[0].flags.has('\\Seen') && box[0].flags.has('\\Flagged') && box[2].flags.has('\\Flagged'));
  let c = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' });
  assert.deepEqual([c.unread, c.threads[0].flagged, c.threads[0].unread], [0, true, false]);
  await s.call(ADMIN, { action: 'flags', folder: 'inbox', v: 7001, uids: [2], set: { seen: false } });
  c = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' });
  assert.equal(c.unread, 1);
  await fails(s.call(ADMIN, { action: 'flags', folder: 'inbox', v: 7001, uids: [2], set: {} }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'flags', folder: 'inbox', v: 7001, uids: [], set: { seen: true } }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'flags', folder: 'inbox', v: 7001, uids: [77], set: { seen: true } }), 'not-found', 'GONE');
  await fails(s.call(ADMIN, { action: 'flags', folder: 'inbox', v: 7001, uids: Array.from({ length: 51 }, (_, i) => i + 1), set: { seen: true } }), 'invalid-argument', 'BAD_REQUEST');
});

test('move: mark done goes to Archive, delete goes to Trash and is never a hard delete, put back works, with an audit entry', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.deepEqual(await s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [3, 1], to: 'archive' }), { ok: true, moved: 2 });
  assert.equal(s.imap.state.boxes['INBOX.Archive'].messages.length, 2);
  assert.deepEqual((await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' })).threads.map((t) => t.uids), [[2]]);
  assert.deepEqual(await s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [2], to: 'trash' }), { ok: true, moved: 1 });
  assert.equal(s.imap.state.boxes['INBOX.Trash'].messages.length, 1);
  assert.equal(s.imap.state.boxes.INBOX.messages.length, 0);
  const audits = [...s.db.store.entries()].filter(([k]) => k.startsWith('auditLog/')).map(([, v]) => v);
  assert.equal(audits.length, 1);
  assert.deepEqual([audits[0].actor, audits[0].action, audits[0].note], ['adm', 'email', 'inbox mail moved to Trash: 1 from inbox']);
  // put back from Trash
  assert.deepEqual(await s.call(ADMIN, { action: 'move', folder: 'trash', v: 7001, uids: [1], to: 'inbox' }), { ok: true, moved: 1 });
  assert.equal(s.imap.state.boxes.INBOX.messages.length, 1);
  // no hard delete, no odd routes
  await fails(s.call(ADMIN, { action: 'move', folder: 'trash', v: 7001, uids: [1], to: 'trash' }), 'failed-precondition', 'NO_HARD_DELETE');
  await fails(s.call(ADMIN, { action: 'move', folder: 'sent', v: 7001, uids: [1], to: 'inbox' }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [1], to: 'inbox' }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [1], to: 'junk' }), 'invalid-argument', 'BAD_REQUEST');
  await fails(s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [55], to: 'trash' }), 'not-found', 'GONE');
  assert.ok(!s.imap.state.commands.some((c) => /delete|expunge/i.test(c[0])));
  assert.equal(s.imap.state.locks, 0);
});

test('move: a mailbox with no Archive folder gets one on the first mark done; with no Trash folder a delete is refused, not done another way', async () => {
  const s = setup({ boxes: { INBOX: { messages: three() } } });
  assert.deepEqual(await s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [2], to: 'archive' }), { ok: true, moved: 1 });
  assert.deepEqual(s.imap.state.created, ['Archive']);
  await fails(s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [1], to: 'trash' }), 'not-found', 'GONE');
  assert.equal(s.imap.state.boxes.INBOX.messages.length, 2);
});

test('move: a server without its own MOVE gets no move at all (the fallback would expunge); a future date is cut to the arrival time', async () => {
  const s = setup({ boxes: boxesOf(three()), imapBehaviour: { noMove: true } });
  await fails(s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [1], to: 'trash' }), 'failed-precondition', 'NO_MOVE');
  assert.equal(s.imap.state.boxes.INBOX.messages.length, 3);
  assert.ok(!s.imap.state.commands.some((c) => c[0] === 'move'));
  const future = mail({ uid: 1, subject: 'Top', text: 'x', date: '2027-06-01T00:00:00Z' });
  future.internalDate = new Date('2026-11-18T05:00:00Z');
  const d = setup({ boxes: boxesOf([future]) });
  assert.equal((await d.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' })).threads[0].date, '2026-11-18T05:00:00.000Z');
});

// ---------- attachments ----------

test('attachment: only on request, a safe type, a clean name, a size limit; body parts are not attachments', async () => {
  const msg = mail({ uid: 1, text: 'see attached', attachments: [
    { name: 'cv.pdf', type: 'application/pdf', content: 'PDFBYTES' },
    { name: 'evil.svg', type: 'image/svg+xml', content: '<svg onload=1>' },
    { name: 'huge.zip', type: 'application/zip', content: 'z'.repeat(LIMITS.attachmentBytes + 5) },
  ] });
  const s = setup({ boxes: boxesOf([msg]) });
  const a = await s.call(ADMIN, { action: 'attachment', folder: 'inbox', v: 7001, uid: 1, part: '2' });
  assert.deepEqual(a, { ok: true, name: 'cv.pdf', type: 'application/pdf', size: 8, base64: Buffer.from('PDFBYTES').toString('base64') });
  const b = await s.call(ADMIN, { action: 'attachment', folder: 'inbox', v: 7001, uid: 1, part: '3' });
  assert.equal(b.type, 'application/octet-stream');
  await fails(s.call(ADMIN, { action: 'attachment', folder: 'inbox', v: 7001, uid: 1, part: '4' }), 'out-of-range', 'TOO_LARGE');
  await fails(s.call(ADMIN, { action: 'attachment', folder: 'inbox', v: 7001, uid: 1, part: '1' }), 'not-found', 'GONE');
  await fails(s.call(ADMIN, { action: 'attachment', folder: 'inbox', v: 7001, uid: 1, part: '9' }), 'not-found', 'GONE');
  for (const part of ['', 'TEXT', '1.MIME', '2;x', 2, '1'.repeat(40)]) await fails(s.call(ADMIN, { action: 'attachment', folder: 'inbox', v: 7001, uid: 1, part }), 'invalid-argument', 'BAD_REQUEST');
  assert.equal(safeName('..\\..//etc/passwd\r\nX'), '.._.._etc_passwd X'.replace(/^\.+/, ''));
  assert.equal(safeName(''), 'attachment');
  assert.equal(safeName('\u202egpj.exe'), 'gpj.exe', 'no direction marks');
  assert.equal(safeType('TEXT/HTML'), 'application/octet-stream');
  assert.equal(safeType('image/PNG'), 'image/png');
});

// ---------- send ----------

const header = (raw, name) => { const m = new RegExp(`^${name}: (.*(?:\\r\\n[ \\t].*)*)`, 'mi').exec(raw); return m ? m[1].replace(/\r\n[ \t]+/g, ' ') : null; };

test('send: a reply has the right recipients, subject and threading headers, goes out once, is saved to Sent and marks the original', async () => {
  const orig = mail({ uid: 3, subject: 'Career advising', text: 'Is the cohort open?', html: '<p>Is the cohort <b>open</b>?</p><script>x</script>', messageId: '<m3@example.com>',
    references: ['<m1@example.com>', '<m2@example.com>'], replyTo: ['Ritu <ritu.reply@example.com>'], to: ['team@example.org', 'other@example.com'], cc: ['cc@example.com'] });
  const s = setup({ boxes: boxesOf([orig]) });
  await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  const r = await s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'reply', folder: 'inbox', v: 7001, uid: 3, text: 'Hello Ritu,\n\nYes, it is.' });
  assert.equal(r.ok, true);
  assert.equal(r.savedToSent, true);
  assert.match(r.messageId, /^<[0-9a-f-]{36}@example\.org>$/);
  assert.equal(s.smtp.sent.length, 1);
  assert.deepEqual(s.smtp.sent[0].envelope, { from: 'team@example.org', to: ['ritu.reply@example.com'] });
  const raw = s.smtp.sent[0].raw.toString('utf8');
  assert.equal(header(raw, 'In-Reply-To'), '<m3@example.com>');
  assert.equal(header(raw, 'References'), '<m1@example.com> <m2@example.com> <m3@example.com>');
  assert.equal(header(raw, 'Subject'), 'Re: Career advising');
  assert.equal(header(raw, 'To'), 'ritu.reply@example.com');
  assert.equal(header(raw, 'From'), 'AI Safety India <team@example.org>');
  assert.equal(header(raw, 'Message-ID'), r.messageId);
  assert.equal(header(raw, 'Cc'), null);
  assert.ok(raw.includes('Yes, it is.') && raw.includes('> Is the cohort open?'));
  assert.ok(!raw.includes('<script'), 'the quoted original is cleaned');
  assert.deepEqual(s.imap.state.appended.map((a) => [a.path, a.flags, a.raw === raw]), [['INBOX.Sent', ['\\Seen'], true]]);
  assert.ok(s.imap.state.boxes.INBOX.messages[0].flags.has('\\Answered'));
  assert.equal((await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' })).threads[0].answered, true);
  assert.equal(s.db.data('mailCounters/2026-11-18').sent, 1);
  const audit = [...s.db.store.entries()].filter(([k]) => k.startsWith('auditLog/')).map(([, v]) => v.note);
  assert.deepEqual(audit, ['inbox reply of inbox uid 3 sent: 1 recipient (1 outside example.org), 0 attachments']);
  assert.equal(s.imap.state.locks, 0);
  assert.equal(s.imap.state.logouts, s.imap.state.connects);
});

test('send: reply all adds the other recipients without our own address; a subject that already starts with Re: is kept', async () => {
  const orig = mail({ uid: 3, subject: 'RE: Plans', text: 'ok', to: ['TEAM@example.org', 'other@example.com'], cc: ['cc@example.com', 'ritu@example.com'] });
  const s = setup({ boxes: boxesOf([orig]) });
  await s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'replyAll', folder: 'inbox', v: 7001, uid: 3, text: 'Thanks all' });
  assert.deepEqual(s.smtp.sent[0].envelope.to, ['ritu@example.com', 'other@example.com', 'cc@example.com']);
  const raw = s.smtp.sent[0].raw.toString('utf8');
  assert.equal(header(raw, 'Subject'), 'RE: Plans');
  assert.equal(header(raw, 'Cc'), 'other@example.com, cc@example.com');
  assert.equal(s.db.data('mailCounters/2026-11-18').sent, 3);
  assert.deepEqual(replyRecipients({ from: { address: 'a@e.com' }, replyTo: [], to: [{ address: 'Team@Example.org' }], cc: [] }, 'replyAll', 'team@example.org'), { to: ['a@e.com'], cc: [] });
});

test('send: a forward needs a recipient, starts a new conversation, carries the attachments and marks the original forwarded', async () => {
  const orig = mail({ uid: 1, subject: 'Report', text: 'see file', attachments: [{ name: 'r.pdf', type: 'application/pdf', content: 'PDFBYTES' }] });
  const s = setup({ boxes: boxesOf([orig]) });
  await fails(s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'forward', folder: 'inbox', v: 7001, uid: 1, text: 'fyi' }), 'invalid-argument', 'BAD_REQUEST');
  const r = await s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'forward', folder: 'inbox', v: 7001, uid: 1, text: 'For you', to: ['Kavya@Example.com'] });
  assert.equal(r.savedToSent, true);
  const raw = s.smtp.sent[0].raw.toString('utf8');
  assert.deepEqual(s.smtp.sent[0].envelope.to, ['kavya@example.com']);
  assert.equal(header(raw, 'Subject'), 'Fwd: Report');
  assert.equal(header(raw, 'In-Reply-To'), null);
  assert.equal(header(raw, 'References'), null);
  assert.ok(raw.includes('---------- Forwarded message ----------') && raw.includes('filename=r.pdf') && raw.includes(Buffer.from('PDFBYTES').toString('base64')));
  assert.ok(s.imap.state.boxes.INBOX.messages[0].flags.has('$Forwarded'));
  // without the attachments when asked
  await s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'forward', folder: 'inbox', v: 7001, uid: 1, text: 'no files', to: ['k@example.com'], includeAttachments: false });
  assert.ok(!s.smtp.sent[1].raw.toString('utf8').includes('filename=r.pdf'));
});

test('send: bad input is refused before any connection; header injection in an address or the text cannot add a header', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  const base = { action: 'send', requestId: rid(), mode: 'reply', folder: 'inbox', v: 7001, uid: 1, text: 'hi' };
  for (const patch of [{ mode: 'new' }, { uid: 0 }, { text: '' }, { text: '   ' }, { text: 'x'.repeat(LIMITS.replyChars + 1) }, { to: 'a@e.com' }, { to: ['a@e.com\r\nBcc: x@e.com'] },
    { to: ['not an address'] }, { cc: ['a@e.com', 'x'] }, { to: Array.from({ length: 11 }, (_, i) => `a${i}@e.com`) }, { to: [] , mode: 'forward' }]) {
    await fails(s.call(ADMIN, { ...base, ...patch }), 'invalid-argument', 'BAD_REQUEST');
  }
  assert.equal(s.imap.state.connects, 0);
  await s.call(ADMIN, { ...base, text: 'line one\r\nBcc: spy@example.com\r\n\r\nline two' });
  const raw = s.smtp.sent[0].raw.toString('utf8');
  const head = raw.slice(0, raw.indexOf('\r\n\r\n'));
  assert.ok(!/^Bcc:/mi.test(head));
  assert.deepEqual(s.smtp.sent[0].envelope.to, ['ritu@example.com']);
});

test('send: the personal hourly limit, the daily cap, and a mail server that refuses', async () => {
  let s = setup({ boxes: boxesOf(three()) });
  const base = { action: 'send', requestId: rid(), mode: 'reply', folder: 'inbox', v: 7001, uid: 1, text: 'hi' };
  for (let i = 0; i < LIMITS.sendsPerHour; i++) { await s.call(ADMIN, { ...base, requestId: rid() }); s.clock.t += 61_000; }
  await fails(s.call(ADMIN, { ...base, requestId: rid() }), 'resource-exhausted', 'SLOW_DOWN');
  assert.equal(s.smtp.sent.length, LIMITS.sendsPerHour);
  s = setup({ boxes: boxesOf(three()), db: fakeDb(seed({ 'mailCounters/2026-11-18': { sent: 900 } })) });
  await fails(s.call(ADMIN, { ...base, requestId: rid() }), 'resource-exhausted', 'DAILY_LIMIT');
  assert.equal(s.smtp.sent.length, 0);
  s = setup({ boxes: boxesOf(three()), smtp: fakeSmtp({ send: smtpError('EAUTH', 535) }) });
  const press = rid();
  await fails(s.call(ADMIN, { ...base, requestId: press }), 'unavailable', 'MAIL_DOWN');
  assert.equal(s.imap.state.appended.length, 0, 'nothing is saved to Sent when nothing was sent');
  assert.ok(!s.imap.state.boxes.INBOX.messages[0].flags.has('\\Answered'));
  assert.equal(s.imap.state.logouts, s.imap.state.connects);
});

test('send: when the copy cannot be saved to Sent the email is still out and the answer says so', async () => {
  const s = setup({ boxes: boxesOf(three()), imapBehaviour: { append: new Error('quota') } });
  const r = await s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'reply', folder: 'inbox', v: 7001, uid: 1, text: 'hi' });
  assert.deepEqual([r.ok, r.savedToSent, s.smtp.sent.length], [true, false, 1]);
});

test('send: the same press of Send never goes out twice; a press the mail server refused may be tried again; an id is needed', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  const base = { action: 'send', mode: 'reply', folder: 'inbox', v: 7001, uid: 1, text: 'hi', requestId: 'same-press-0001' };
  await s.call(ADMIN, base);
  await fails(s.call(ADMIN, base), 'already-exists', 'ALREADY_SENT');
  await fails(s.call(ADMIN, { ...base, text: 'other words' }), 'already-exists', 'ALREADY_SENT');
  assert.equal(s.smtp.sent.length, 1);
  assert.equal(s.imap.state.appended.length, 1);
  assert.equal((await s.call(OWNER, base)).ok, true, 'another person may use the same id');
  for (const requestId of [undefined, '', 'short', 'has space 12345', 'x'.repeat(65), 12345678]) await fails(s.call(ADMIN, { ...base, requestId }), 'invalid-argument', 'BAD_REQUEST');
  const down = setup({ boxes: boxesOf(three()), smtp: fakeSmtp({ send: smtpError('ECONNREFUSED') }) });
  await fails(down.call(ADMIN, base), 'unavailable', 'MAIL_DOWN');
  await fails(down.call(ADMIN, base), 'unavailable', 'MAIL_DOWN');   // not ALREADY_SENT: a sure refusal, nothing went out
  // a timeout can come after the server took the email: that press stays used
  const dropped = setup({ boxes: boxesOf(three()), smtp: fakeSmtp({ send: smtpError('ETIMEDOUT') }) });
  await fails(dropped.call(ADMIN, base), 'unavailable', 'MAYBE_SENT');
  await fails(dropped.call(ADMIN, base), 'already-exists', 'ALREADY_SENT');
});

test('the cache stays under Firestore\'s size limit whatever the mail holds, and a failed cache write does not fail the list', async () => {
  const long = (n) => '\u0928'.repeat(n);
  const many = Array.from({ length: 300 }, (_, i) => mail({ uid: i + 1, subject: long(200), from: `${long(100)} <a${i}@example.com>`, text: long(400),
    to: Array.from({ length: 5 }, (_, k) => `${long(100)} <${'t'.repeat(200)}${k}@example.com>`), messageId: `<big${i}@e.com>` }));
  const s = setup({ boxes: boxesOf(many) });
  const r = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.equal(r.threads.length, 300, 'the answer still holds everything that was read');
  const c = s.db.data('mailCache/inbox');
  assert.ok(Buffer.byteLength(JSON.stringify(c)) < 900_000, `${Buffer.byteLength(JSON.stringify(c))} bytes`);
  assert.ok(c.items.length >= 100 && c.items.every((it) => it.to.length === 0), 'the "to" lists go first, then the oldest headers');
  assert.equal(c.items[0].uid, 300, 'the newest are kept');
  const broken = setup({ boxes: boxesOf(three()) });
  const real = broken.db.doc;
  broken.db.doc = (p) => (p.startsWith('mailCache/') ? { ...real(p), set: async () => { throw new Error('too large'); } } : real(p));
  assert.equal((await broken.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' })).threads.length, 2);
});

test('folders by name: only at the top level or right under INBOX; the server\'s own mark wins', async () => {
  const s = setup({ boxes: { INBOX: { messages: three() }, 'Clients/Trash': {}, 'Old.Archive': {}, 'INBOX.Trash': {}, Archive: {} } });
  await s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [1], to: 'trash' });
  await s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [2], to: 'archive' });
  assert.deepEqual([s.imap.state.boxes['INBOX.Trash'].messages.length, s.imap.state.boxes['Clients/Trash'].messages.length], [1, 0]);
  assert.deepEqual([s.imap.state.boxes.Archive.messages.length, s.imap.state.boxes['Old.Archive'].messages.length], [1, 0]);
  const marked = setup({ boxes: { INBOX: { messages: three() }, Trash: {}, 'Team/Bin': { specialUse: '\\Trash' } } });
  await marked.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [1], to: 'trash' });
  assert.equal(marked.imap.state.boxes['Team/Bin'].messages.length, 1);
});

// ---------- the two extras: sent replies inside a conversation, and a new email ----------

test('conversations show the team\'s own replies from Sent: counted, named in sentUids, read from the Sent folder', async () => {
  const sentBox = { specialUse: '\\Sent', uidValidity: 8002, messages: [
    mail({ uid: 11, from: 'AI Safety India <team@example.org>', to: ['ritu@example.com'], subject: 'Re: Career advising', text: 'Yes, it is open.', messageId: '<our1@example.org>',
      inReplyTo: '<m1@example.com>', references: ['<m1@example.com>'], flags: ['\\Seen'], date: '2026-11-18T04:40:00Z' }),
    mail({ uid: 12, from: 'AI Safety India <team@example.org>', to: ['someone@example.com'], subject: 'Unrelated', text: 'Other mail.', messageId: '<our2@example.org>', flags: ['\\Seen'] }),
  ] };
  const s = setup({ boxes: boxesOf(three(), { 'INBOX.Sent': sentBox }) });
  const r = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.equal(r.sentV, 8002);
  const [a, b] = r.threads;
  assert.deepEqual([a.uids, a.sentUids, a.count], [[3, 1], [11], 3]);
  assert.deepEqual([b.uids, b.sentUids, b.count], [[2], [], 1]);
  assert.equal(a.from.address, 'ritu@example.com', 'the row still shows the other person, as in the mockup');
  assert.equal(s.imap.state.connects, 1, 'Sent is read in the same connection');
  assert.deepEqual((await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'cache' })).threads, r.threads);
  const ours = await s.call(ADMIN, { action: 'read', folder: 'sent', v: r.sentV, uids: a.sentUids });
  assert.equal(ours.messages[0].text, 'Yes, it is open.');
  // the Sent and Trash lists themselves carry no sentUids of their own
  const sent = await s.call(ADMIN, { action: 'list', folder: 'sent', mode: 'cache' });
  assert.deepEqual([sent.threads.length, sent.sentV, sent.threads.every((t) => t.sentUids.length === 0)], [2, 0, true]);
});

test('after a reply, the next sync is not held back and the reply shows in its conversation', async () => {
  const boxes = boxesOf(three());
  const s = setup({ boxes });
  const l = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  const sent = await s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'reply', folder: 'inbox', v: l.v, uid: 3, text: 'Thanks' });
  // what a real server does with the saved copy: it lands in Sent with the headers of the email that went out
  boxes['INBOX.Sent'].messages.push(mail({ uid: 1, from: 'AI Safety India <team@example.org>', to: ['ritu@example.com'], subject: 'Re: Career advising', text: 'Thanks',
    messageId: sent.messageId, inReplyTo: '<m3@example.com>', references: ['<m1@example.com>', '<m3@example.com>'], flags: ['\\Seen'] }));
  const again = await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  assert.equal(again.fresh, true, 'inside 15 seconds, but a send just happened');
  assert.deepEqual([again.threads[0].sentUids, again.threads[0].count, again.threads[0].answered], [[1], 3, true]);
  assert.equal((await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' })).fresh, false, 'then the 15 second rule holds again');
});

test('a new email: needs a recipient and a subject, goes out once with no threading headers, is saved to Sent', async () => {
  const s = setup({ boxes: boxesOf(three()) });
  const base = { action: 'send', mode: 'new', text: 'Hello Shreya,\n\nCould we speak this week? <b>not bold</b>', to: ['Shreya@Example.com'], subject: 'Bengaluru meetups this winter' };
  const r = await s.call(ADMIN, { ...base, requestId: rid(), cc: ['kavya@example.com'] });
  assert.deepEqual([r.ok, r.savedToSent], [true, true]);
  assert.deepEqual(s.smtp.sent[0].envelope, { from: 'team@example.org', to: ['shreya@example.com', 'kavya@example.com'] });
  const raw = s.smtp.sent[0].raw.toString('utf8');
  assert.equal(header(raw, 'Subject'), 'Bengaluru meetups this winter');
  assert.equal(header(raw, 'To'), 'shreya@example.com');
  assert.equal(header(raw, 'Cc'), 'kavya@example.com');
  assert.equal(header(raw, 'In-Reply-To'), null);
  assert.equal(header(raw, 'References'), null);
  const unwrapped = raw.replace(/=\r\n/g, '');   // quoted-printable soft line breaks
  assert.ok(unwrapped.includes('&lt;b&gt;not bold&lt;/b&gt;') && !unwrapped.includes('<b>not bold</b><'), 'typed text is escaped in the HTML part');
  assert.ok(!raw.includes('wrote:') && !raw.includes('Forwarded message'));
  assert.equal(s.imap.state.appended.length, 1);
  assert.equal(s.db.data('mailCounters/2026-11-18').sent, 2);
  assert.ok(s.imap.state.boxes.INBOX.messages.every((m) => !m.flags.has('\\Answered')), 'no original is marked');
  const notes = [...s.db.store.entries()].filter(([k]) => k.startsWith('auditLog/')).map(([, v]) => v.note);
  assert.deepEqual(notes, ['inbox new email sent: 2 recipients (2 outside example.org), 0 attachments']);
  for (const patch of [{ to: undefined }, { to: [] }, { subject: undefined }, { subject: '' }, { subject: '   ' }, { subject: 'x'.repeat(201) }, { subject: ['a'] }, { text: '' }, { to: ['bad'] }]) {
    await fails(s.call(ADMIN, { ...base, requestId: rid(), ...patch }), 'invalid-argument', 'BAD_REQUEST');
  }
  await s.call(ADMIN, { ...base, requestId: rid(), subject: 'Line one\r\nBcc: spy@example.com' });
  const raw2 = s.smtp.sent[1].raw.toString('utf8');
  assert.ok(!/^Bcc:/mi.test(raw2.slice(0, raw2.indexOf('\r\n\r\n'))));
  assert.deepEqual(s.smtp.sent[1].envelope.to, ['shreya@example.com']);
  // read only access cannot write a new email either
  await s.call(OWNER, { action: 'setAccess', uid: 'op1', read: true, send: false });
  await fails(s.call(OPERATOR, { ...base, requestId: rid() }), 'permission-denied', 'NOT_ALLOWED');
  assert.equal(s.imap.state.locks, 0);
  assert.equal(s.imap.state.logouts, s.imap.state.connects);
});

// ---------- limits and logs ----------

test('limits: 60 calls a minute per person, then SLOW_DOWN with a wait; the next minute is open again', async () => {
  const s = setup();
  for (let i = 0; i < LIMITS.callsPerMinute; i++) await s.call(ADMIN, { action: 'status' });
  await assert.rejects(s.call(ADMIN, { action: 'status' }), (e) => e.details.reason === 'SLOW_DOWN' && e.details.retryAfter > 0 && e.details.retryAfter <= 60);
  assert.equal((await s.call(OWNER, { action: 'status' })).ok, true, 'another person is not held back');
  s.clock.t += 60_000;
  assert.equal((await s.call(ADMIN, { action: 'status' })).ok, true);
});

test('logs and stored data: no subject, address, body, file name or password anywhere', async () => {
  const msg = mail({ uid: 1, subject: 'SECRET-SUBJECT', from: 'Private Person <private.person@example.com>', text: 'SECRET-BODY', attachments: [{ name: 'SECRET-FILE.pdf', type: 'application/pdf', content: 'x' }] });
  const s = setup({ boxes: boxesOf([msg]) });
  await s.call(ADMIN, { action: 'list', folder: 'inbox', mode: 'sync' });
  await s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: [1] });
  await s.call(ADMIN, { action: 'attachment', folder: 'inbox', v: 7001, uid: 1, part: '2' });
  await s.call(ADMIN, { action: 'send', requestId: rid(), mode: 'reply', folder: 'inbox', v: 7001, uid: 1, text: 'SECRET-REPLY' });
  await s.call(ADMIN, { action: 'move', folder: 'inbox', v: 7001, uids: [1], to: 'trash' });
  await s.call(ADMIN, { action: 'read', folder: 'inbox', v: 7001, uids: [1] }).catch(() => {});
  const logged = JSON.stringify(s.logs);
  for (const secret of ['SECRET', 'private.person', 'team@example.org', PW]) assert.ok(!logged.includes(secret), `log has ${secret}`);
  assert.ok(s.logs.length >= 6);
  const stored = JSON.stringify([...s.db.store.entries()].filter(([k]) => !k.startsWith('private/mail') && !k.startsWith('mailCache/')));
  for (const secret of ['SECRET', 'private.person', PW]) assert.ok(!stored.includes(secret), `stored ${secret}`);
  const cache = JSON.stringify([...s.db.store.entries()].filter(([k]) => k.startsWith('mailCache/')));
  for (const secret of ['SECRET-BODY', 'SECRET-FILE', 'SECRET-REPLY', PW]) assert.ok(!cache.includes(secret), `cache has ${secret}`);
});

test('a request that is not an object, or names no known action, is refused', async () => {
  const s = setup();
  for (const data of [null, 'list', [], { action: 'delete' }, { action: 'expunge' }, { action: ['list'] }, {}]) await fails(s.call(ADMIN, data), 'invalid-argument', 'BAD_REQUEST');
});

// ---------- the small parts ----------

test('partsOf: body, attachments and inline pictures; an attached email is one attachment; a deep or huge structure stops', () => {
  const p = partsOf({ type: 'multipart/mixed', childNodes: [
    { type: 'multipart/alternative', part: '1', childNodes: [{ type: 'text/plain', part: '1.1', size: 5 }, { type: 'text/html', part: '1.2', size: 9 }] },
    { type: 'image/png', part: '2', id: '<Logo@x>', disposition: 'inline', size: 4 },
    { type: 'message/rfc822', part: '3', size: 100, childNodes: [{ type: 'text/plain', part: '3.1' }] },
    { type: 'text/plain', part: '4', disposition: 'attachment', dispositionParameters: { filename: 'notes.txt' }, size: 3 },
    { type: 'text/html', part: '5', parameters: { name: 'page.html' }, size: 3 },
  ] });
  assert.deepEqual([p.text.part, p.html.part, p.inline.map((x) => [x.part, x.id]), p.attachments.map((x) => x.part)], ['1.1', '1.2', [['2', 'logo@x']], ['3', '4', '5']]);
  assert.equal(partsOf({ type: 'text/plain', size: 3 }).text.part, '1');
  let deep = { type: 'text/plain', part: 'x' };
  for (let i = 0; i < 60; i++) deep = { type: 'multipart/mixed', childNodes: [deep] };
  assert.equal(partsOf(deep).text, null);
  assert.equal(partsOf(null).attachments.length, 0);
});

test('referencesOf, decodeBytes and snippetOf', () => {
  assert.deepEqual(referencesOf(Buffer.from('References: <a@x>\r\n <b@x> junk <c d@x>\r\n\t<e@x>\r\n\r\n')), ['<a@x>', '<b@x>', '<e@x>']);
  assert.deepEqual(referencesOf(Buffer.from('Subject: x\r\n\r\n')), []);
  assert.equal(referencesOf(`References: ${Array.from({ length: 80 }, (_, i) => `<${i}@x>`).join(' ')}`).length, 30);
  assert.equal(decodeBytes(Buffer.from(Buffer.from('नमस्ते दुनिया').toString('base64').slice(0, 21)), 'base64', 'utf-8'), 'नमस्त', 'a cut in the middle of a character leaves no broken mark');
  assert.equal(decodeBytes(Buffer.from('caf=C3=A9 =\r\nau lait=3D'), 'quoted-printable', 'utf-8'), 'café au lait=');
  assert.equal(decodeBytes(Buffer.from([0x63, 0x61, 0x66, 0xe9]), '7bit', 'iso-8859-1'), 'café');
  assert.equal(decodeBytes(Buffer.from('plain'), '7bit', 'no-such-charset'), 'plain');
  assert.equal(snippetOf('Hi there,\n\n> quoted\nSecond line\nOn Mon, 1 Jan 2026 someone wrote:\nolder'), 'Hi there, Second line');
  assert.equal(snippetOf(`${'word '.repeat(100)}`).length, 160);
});
