// npm test   The second owner (v2.1.1): mail@aisafetyindia.org is in OWNERS (src/config.js) next to the first owner,
// the same list as owners() in firestore.rules. Verified, it may save and test the mailbox and is admin; unverified,
// look-alikes and a non-owner are refused. Offline: a fake SMTP transport and the in-memory Firestore.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OWNER_EMAIL, OWNERS, isOwnerEmail } from '../src/config.js';
import { isMailOwner, saveSettings, sendTest, encryptPassword } from '../src/mailer.js';
import { isOwnerCaller } from '../src/owners.js';
import { isAdminCaller } from '../src/reminders.js';
import { fakeDb, fakeSmtp, quiet } from './fake.js';

const SECOND = 'mail@aisafetyindia.org';
const KEY = 'k'.repeat(43);
const PW = 'not-a-real-password-1';
const NOW = new Date('2026-10-20T05:30:00Z');
const CFG = { user: 'team@example.org', host: 'smtp.hostinger.com', port: 465, secure: true, fromName: 'AI Safety India', replyTo: 'contact@example.org' };
const connected = () => ({ 'private/mail': { ...CFG, password: encryptPassword(PW, KEY, CFG.user) } });
const deps = (smtp) => ({ secret: KEY, createTransport: smtp.createTransport, now: NOW, logger: quiet });
const caller = (email, verified = true, uid = 'u2') => ({ uid, token: { email, email_verified: verified, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000) } });
const noReads = () => new Proxy({}, { get: (_, k) => { throw new Error(`Firestore was used (${String(k)})`); } });

test('OWNERS is the two owners, lowercase, the first one first (team notices still go to it)', () => {
  assert.deepEqual(OWNERS, ['adityaraj.ceo@gmail.com', SECOND]);
  assert.equal(OWNER_EMAIL, OWNERS[0]);
  for (const e of OWNERS) assert.equal(e, e.toLowerCase());
});

test('the second owner, verified: mail owner, owner caller and admin', async () => {
  assert.equal(isMailOwner(caller(SECOND)), true);
  assert.equal(await isOwnerCaller(noReads(), caller(SECOND)), true);
  assert.equal(await isAdminCaller(caller(SECOND)), true, 'no staff read needed');
  assert.equal(isMailOwner(caller(OWNER_EMAIL)), true, 'the first owner still is');
});

test('the second owner saves the mail settings and gets the test email', async () => {
  const db = fakeDb(), smtp = fakeSmtp();
  const s = await saveSettings(db, caller(SECOND), { user: 'team@example.org', password: PW, replyTo: 'contact@example.org' }, deps(smtp));
  assert.equal(s.ok, true, JSON.stringify(s));
  const db2 = fakeDb(connected()), smtp2 = fakeSmtp();
  const r = await sendTest(db2, caller(SECOND), deps(smtp2));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.to, SECOND, 'the test email goes to the caller');
  assert.equal(smtp2.sent[0].to, SECOND);
});

test('capitals MAIL@AISAFETYINDIA.ORG, verified: accepted (the email is lowered on purpose, as myEmail() in the rules)', async () => {
  assert.equal(isMailOwner(caller('MAIL@AISAFETYINDIA.ORG')), true);
  assert.equal(await isOwnerCaller(noReads(), caller('MAIL@AISAFETYINDIA.ORG')), true);
});

const ATTACKS = {
  'the second owner unverified': caller(SECOND, false),
  'the second owner in capitals unverified': caller('MAIL@AISAFETYINDIA.ORG', false),
  'email_verified as the string "true"': caller(SECOND, 'true'),
  'look-alike mail@aisafetyindia.org.evil.com': caller('mail@aisafetyindia.org.evil.com'),
  'look-alike mail+x@aisafetyindia.org': caller('mail+x@aisafetyindia.org'),
  'look-alike mail@aisafetyindia.co': caller('mail@aisafetyindia.co'),
  'look-alike xmail@aisafetyindia.org': caller('xmail@aisafetyindia.org'),
  'a non-owner': caller('victor@example.com'),
  'no uid': { token: { email: SECOND, email_verified: true, firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000) } },
};
for (const [who, auth] of Object.entries(ATTACKS)) {
  test(`refused: ${who}`, async () => {
    assert.equal(isMailOwner(auth), false);
    assert.equal(isOwnerEmail(String(auth.token.email).toLowerCase()) && auth.token.email_verified === true && !!auth.uid, false);
    if (auth.uid) assert.equal(await isOwnerCaller(noReads(), auth), false);
    const smtp = fakeSmtp();
    assert.equal((await saveSettings(fakeDb(), auth, { user: 'team@example.org', password: PW }, deps(smtp))).code, 'NOT_OWNER');
    assert.equal((await sendTest(fakeDb(connected()), auth, deps(smtp))).code, 'NOT_OWNER');
    assert.equal(smtp.sent.length, 0);
  });
}

test('OWNERS is the same list as owners() in firebase/firestore.rules', async () => {
  const { readFileSync } = await import('node:fs');
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const list = rules.match(/function owners\(\)\s*\{\s*return (\[[^\]]*\]);/)[1];
  assert.deepEqual(JSON.parse(list.replace(/'/g, '"')), OWNERS);
});
