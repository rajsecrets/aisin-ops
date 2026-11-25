// npm test   The owner from staff documents (src/owners.js, Phase 7 item 1), offline with the in-memory Firestore.
// Off by default (OWNER_FROM_STAFF false): the answers are exactly today's, with no Firestore read. The switched-on
// behaviour is tested by passing fromStaff: true, as the code does once the flag is flipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { teamRecipients, ownerList, isOwnerCaller, ownerEmailsFromStaff } from '../src/owners.js';
import { OWNER_EMAIL, OWNERS, OWNER_FROM_STAFF } from '../src/config.js';
import { applicationMails, submissionMails } from '../src/instant.js';
import { alertMail } from '../src/uptime.js';
import { staffChangeMails } from '../src/alerts.js';
import { fakeDb, quiet } from './fake.js';

// A db that fails the test if anything is read: proves the flag-off path never touches Firestore.
const noReads = () => new Proxy({}, { get: (_, k) => { throw new Error(`Firestore was used (${String(k)}) with the flag off`); } });
const owner = (email, extra = {}) => ({ role: 'owner', canShortlist: true, email, addedBy: 'script:set-owner', at: new Date(), ...extra });
const token = (email, verified = true) => ({ email, email_verified: verified });

test('off by default: OWNER_EMAIL as today, a string, and no read', async () => {
  assert.equal(OWNER_FROM_STAFF, false);
  assert.equal(await teamRecipients(noReads()), OWNER_EMAIL);
  assert.deepEqual(await ownerList(noReads()), OWNERS);
  assert.equal(await isOwnerCaller(noReads(), { uid: 'u', token: token(OWNER_EMAIL) }), true);
  assert.equal(await isOwnerCaller(noReads(), { uid: 'u', token: token(OWNER_EMAIL, false) }), false, 'a verified email, always');
  assert.equal(await isOwnerCaller(noReads(), { uid: 'u', token: token('someone@example.com') }), false);
  // The mail builders keep today's "to" when no team is given.
  assert.equal(applicationMails('c_u_participant', { name: 'Asha', email: 'asha@example.com' }).find((m) => m.kind === 'team').doc.to, OWNER_EMAIL);
  assert.equal(submissionMails('s1', { type: 'contact', name: 'A', email: 'a@example.com', answers: {} }).find((m) => m.kind === 'team').doc.to, OWNER_EMAIL);
  assert.deepEqual(staffChangeMails({ uid: 'x', before: null, after: { role: 'admin', email: 'x@example.com' } }).map((m) => m.doc.to), OWNERS);
});

test('from staff: the owners\' emails, sorted and unique; bad ones left out; other roles ignored', async () => {
  const db = fakeDb({
    'staff/o1': owner('Owner.Two@Example.org'), 'staff/o2': owner('owner.one@example.org'), 'staff/o3': owner('owner.one@example.org'),
    'staff/o4': owner('not an email'), 'staff/a1': { role: 'admin', email: 'admin@example.org' },
  });
  assert.deepEqual(await ownerEmailsFromStaff(db), ['owner.one@example.org', 'owner.two@example.org']);
  assert.deepEqual(await teamRecipients(db, { fromStaff: true, logger: quiet }), ['owner.one@example.org', 'owner.two@example.org']);
  assert.deepEqual(await ownerList(db, { fromStaff: true, logger: quiet }), ['owner.one@example.org', 'owner.two@example.org']);
});

test('from staff with no owner: the sending address with one warning, else OWNER_EMAIL so nothing is lost', async () => {
  const warns = [];
  const logger = { warn: (...a) => warns.push(a) };
  assert.deepEqual(await teamRecipients(fakeDb({ 'private/mail': { user: 'Team@Example.org' } }), { fromStaff: true, logger }), ['team@example.org']);
  assert.equal(warns.length, 1);
  assert.ok(!JSON.stringify(warns).includes('team@example.org'), 'the warning names the fallback kind, not the address');
  assert.deepEqual(await teamRecipients(fakeDb({}), { fromStaff: true, logger: quiet }), [OWNER_EMAIL]);
});

test('from staff: the owner is the staff document whose email is the caller\'s verified email; the email alone is not enough', async () => {
  const db = fakeDb({ 'staff/own': owner('boss@example.org'), 'staff/adm': { role: 'admin', email: 'adm@example.org' } });
  const is = (uid, t) => isOwnerCaller(db, { uid, token: t }, { fromStaff: true });
  assert.equal(await is('own', token('boss@example.org')), true);
  assert.equal(await is('own', token('BOSS@example.org')), true, 'compared lower case');
  assert.equal(await is('own', token('boss@example.org', false)), false, 'unverified');
  assert.equal(await is('own', token('other@example.org')), false, 'the document is tied to its address');
  assert.equal(await is('own', { email_verified: true }), false, 'no email');
  assert.equal(await is('adm', token('adm@example.org')), false, 'an admin is not the owner');
  assert.equal(await is('nobody', token(OWNER_EMAIL)), false, 'the old hardcoded email alone is not the owner any more');
  assert.equal(await isOwnerCaller(db, null, { fromStaff: true }), false);
});

test('the builders put the given team in "to": a list of owners, for team notices and uptime alerts', () => {
  const team = ['owner.one@example.org', 'owner.two@example.org'];
  assert.deepEqual(applicationMails('c_u_participant', { name: 'Asha', email: 'asha@example.com' }, {}, new Date(), team).find((m) => m.kind === 'team').doc.to, team);
  const ev = { type: 'down', incident: { id: 'i1', kind: 'site', startedAt: new Date(), checks: 2, lastError: 'HTTP 500' } };
  assert.deepEqual(alertMail(ev, { id: 'live', label: 'aisafetyindia.org', url: 'https://aisafetyindia.org/healthz' }, {}, new Date(), team).doc.to, team);
  assert.equal(alertMail(ev, { id: 'live', label: 'aisafetyindia.org', url: 'https://aisafetyindia.org/healthz' }, {}, new Date()).doc.to, OWNER_EMAIL);
  assert.deepEqual(staffChangeMails({ uid: 'x', before: null, after: { role: 'admin', email: 'x@example.com' }, owners: team }).map((m) => m.doc.to), team);
});
