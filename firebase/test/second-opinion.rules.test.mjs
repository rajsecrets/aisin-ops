// Second-opinion Firestore rules attack suite (independent red team).
// Every test is an attack that MUST be denied, plus a few positive controls so a denial is never a false pass.
// Emulator only (demo- project). Run from firebase/:
//   npx firebase-tools emulators:exec --only firestore --project demo-aisin "npm --prefix test exec -- node --test second-opinion.rules.test.mjs"
// or add to the test script. Mirrors the harness in rules.test.mjs.

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, getDocs, collection, collectionGroup,
  query, where, writeBatch, serverTimestamp, Timestamp,
} from 'firebase/firestore';
// v2.10 (red team B3): submissions take only Firestore auto ids (20 letters and digits); sid('s1') is a fixed one
const sid = (s) => (String(s).replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(20)).slice(0, 20);

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-')
  ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

const OWNER_EMAIL = 'adityaraj.ceo@gmail.com';
const DAY = 24 * 3600 * 1000;
const COHORT = 'cohort-2';

let env;

before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

// ---------- auth contexts ----------
const verified = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true });
const unverified = (uid, email) => env.authenticatedContext(uid, { email, email_verified: false });
const anon = () => env.unauthenticatedContext();

// legit actors (back these with staff docs / data in beforeEach)
const owner = () => verified('owner-uid', OWNER_EMAIL);
const admin = () => verified('boss', 'boss@example.com');     // admin via staff/boss role admin
const reviewer = () => verified('rev', 'rev@example.com');    // reviewer via staff/rev
const reviewer2 = () => verified('rev2', 'rev2@example.com');
const alice = () => verified('alice', 'alice@example.com');   // plain verified user
const victim = () => verified('victim', 'victim@example.com');

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Date.now();
    await setDoc(doc(db, 'cohorts', COHORT), {
      name: 'Cohort 2', status: 'open',
      opensAt: Timestamp.fromMillis(now - DAY), closesAt: Timestamp.fromMillis(now + 30 * DAY),
    });
    // staff docs
    await setDoc(doc(db, 'staff', 'boss'), { role: 'admin', canShortlist: true, email: 'boss@example.com', addedBy: 'seed', at: Timestamp.now() });
    await setDoc(doc(db, 'staff', 'rev'), { role: 'reviewer', canShortlist: false, email: 'rev@example.com', addedBy: 'seed', at: Timestamp.now() });
    await setDoc(doc(db, 'staff', 'rev2'), { role: 'reviewer', canShortlist: false, email: 'rev2@example.com', addedBy: 'seed', at: Timestamp.now() });
    // the owner's own staff entry (email in owners())
    await setDoc(doc(db, 'staff', 'owner-uid'), { role: 'admin', canShortlist: true, email: OWNER_EMAIL, addedBy: 'seed', at: Timestamp.now() });
    // a victim user profile + application
    await setDoc(doc(db, 'users', 'victim'), { name: 'Victim', email: 'victim@example.com', createdAt: Timestamp.now(), journeyStep: 1 });
    await setDoc(doc(db, 'applications', `${COHORT}_victim_participant`), {
      userId: 'victim', cohortId: COHORT, name: 'Victim', email: 'victim@example.com',
      status: 'review', ageConfirmed: true, consentGiven: true, submittedAt: Timestamp.now(),
    });
    // reviews owned by rev2, for blind-review / collection-group tests
    await setDoc(doc(db, 'applications', `${COHORT}_victim_participant`, 'reviews', 'rev2'), {
      reviewerUid: 'rev2', reviewerName: 'Rev Two', recommendation: 'yes', notes: 'secret',
      createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    });
    // an audit entry + mail + settings + submission for read tests
    await setDoc(doc(db, 'auditLog', 'a1'), { actor: 'boss', action: 'status', at: Timestamp.now() });
    await setDoc(doc(db, 'mail', 'm1'), { to: 'x@y.com', createdBy: 'boss', createdAt: Timestamp.now() });
    await setDoc(doc(db, 'settings', 'reminders'), { foo: 1 });
    await setDoc(doc(db, 'settings', 'mailStatus'), { state: 'connected' });
    await setDoc(doc(db, 'private', 'mail'), { password: 'secret' });
    await setDoc(doc(db, 'submissions', sid('SUB1')), {
      type: 'contact', status: 'new', name: 'P', email: 'p@q.com',
      answers: { role: 'x', topic: 't', message: 'm' }, consents: { privacy: true, at: Timestamp.now() },
      createdAt: Timestamp.now(),
    });
    // an invite for alice (reviewer), fresh
    await setDoc(doc(db, 'invites', 'alice@example.com'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: Timestamp.now() });
    // an EXPIRED invite for bob
    await setDoc(doc(db, 'invites', 'bob@example.com'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: Timestamp.fromMillis(now - 30 * DAY) });
    // an invite for carol as reviewer (to test role escalation on claim)
    await setDoc(doc(db, 'invites', 'carol@example.com'), { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: Timestamp.now() });
  });
});

const db = (ctx) => ctx.firestore();

// ============================================================================
describe('A. Positive controls (these SHOULD pass, so denials elsewhere are meaningful)', () => {
  test('owner (verified owner email) can read any user profile', async () => {
    await assertSucceeds(getDoc(doc(db(owner()), 'users', 'victim')));
  });
  test('admin-by-staff-doc can read any application', async () => {
    await assertSucceeds(getDoc(doc(db(admin()), 'applications', `${COHORT}_victim_participant`)));
  });
  test('invitee claims their reviewer invite in one batch (create staff + delete invite)', async () => {
    const a = alice();
    const b = writeBatch(db(a));
    b.set(doc(db(a), 'staff', 'alice'), { role: 'reviewer', canShortlist: false, email: 'alice@example.com', addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(db(a), 'invites', 'alice@example.com'));
    await assertSucceeds(b.commit());
  });
});

// ============================================================================
describe('B. Self-escalation to staff / admin / owner', () => {
  test('1. plain user creates own staff doc as admin, no invite', async () => {
    const a = alice();
    await assertFails(setDoc(doc(db(a), 'staff', 'alice'),
      { role: 'admin', canShortlist: true, email: 'alice@example.com', addedBy: 'alice', at: serverTimestamp() }));
  });
  test('2. plain user cannot create an invite for anyone (not admin)', async () => {
    const a = alice();
    await assertFails(setDoc(doc(db(a), 'invites', 'target@example.com'),
      { role: 'admin', canShortlist: true, invitedBy: 'alice', at: serverTimestamp() }));
  });
  test('3. claim invite WITHOUT deleting it (replay-enabling)', async () => {
    const a = alice();
    await assertFails(setDoc(doc(db(a), 'staff', 'alice'),
      { role: 'reviewer', canShortlist: false, email: 'alice@example.com', addedBy: 'boss', at: serverTimestamp() }));
  });
  test('4. claim an invite addressed to someone else (carol)', async () => {
    const a = alice(); // alice@example.com claiming carol's invite
    const b = writeBatch(db(a));
    b.set(doc(db(a), 'staff', 'alice'), { role: 'reviewer', canShortlist: false, email: 'carol@example.com', addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(db(a), 'invites', 'carol@example.com'));
    await assertFails(b.commit());
  });
  test('5. claim an EXPIRED invite (bob, 30 days old)', async () => {
    const bob = verified('bob', 'bob@example.com');
    const b = writeBatch(db(bob));
    b.set(doc(db(bob), 'staff', 'bob'), { role: 'reviewer', canShortlist: false, email: 'bob@example.com', addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(db(bob), 'invites', 'bob@example.com'));
    await assertFails(b.commit());
  });
  test('6. claim reviewer invite but escalate role to admin', async () => {
    const carol = verified('carol', 'carol@example.com');
    const b = writeBatch(db(carol));
    b.set(doc(db(carol), 'staff', 'carol'), { role: 'admin', canShortlist: false, email: 'carol@example.com', addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(db(carol), 'invites', 'carol@example.com'));
    await assertFails(b.commit());
  });
  test('7. claim reviewer invite but set canShortlist true', async () => {
    const carol = verified('carol', 'carol@example.com');
    const b = writeBatch(db(carol));
    b.set(doc(db(carol), 'staff', 'carol'), { role: 'reviewer', canShortlist: true, email: 'carol@example.com', addedBy: 'boss', at: serverTimestamp() });
    b.delete(doc(db(carol), 'invites', 'carol@example.com'));
    await assertFails(b.commit());
  });
  test('8. reviewer updates own staff doc to admin', async () => {
    await assertFails(updateDoc(doc(db(reviewer()), 'staff', 'rev'), { role: 'admin', updatedBy: 'rev', updatedAt: serverTimestamp() }));
  });
  test('9. reviewer updates another member staff doc to admin', async () => {
    await assertFails(updateDoc(doc(db(reviewer()), 'staff', 'rev2'), { role: 'admin', updatedBy: 'rev', updatedAt: serverTimestamp() }));
  });
  test('10. unverified owner-email user is NOT owner (cannot read users list)', async () => {
    await assertFails(getDoc(doc(db(unverified('x', OWNER_EMAIL)), 'users', 'victim')));
  });
  test('11. owner-email with trailing dot is NOT owner', async () => {
    await assertFails(getDoc(doc(db(verified('x', OWNER_EMAIL + '.')), 'users', 'victim')));
  });
  test('12. owner-email with +tag is NOT owner', async () => {
    await assertFails(getDoc(doc(db(verified('x', 'adityaraj.ceo+admin@gmail.com')), 'users', 'victim')));
  });
  test('13. gmail-dotted owner lookalike is NOT owner (distinct string)', async () => {
    await assertFails(getDoc(doc(db(verified('x', 'aditya.raj.ceo@gmail.com')), 'users', 'victim')));
  });
  test('14. unicode (Cyrillic a) owner lookalike is NOT owner', async () => {
    await assertFails(getDoc(doc(db(verified('x', 'аdityaraj.ceo@gmail.com')), 'users', 'victim')));
  });
  test('15. user sets users.role=admin on create (rejected outright)', async () => {
    const a = verified('newbie', 'newbie@example.com');
    await assertFails(setDoc(doc(db(a), 'users', 'newbie'),
      { name: 'N', email: 'newbie@example.com', role: 'admin', createdAt: serverTimestamp(), journeyStep: 1 }));
  });
});

// ============================================================================
describe('C. Protecting the owner / last admin', () => {
  test('16. non-owner admin demotes owner staff doc', async () => {
    await assertFails(updateDoc(doc(db(admin()), 'staff', 'owner-uid'), { role: 'reviewer', updatedBy: 'boss', updatedAt: serverTimestamp() }));
  });
  test('17. non-owner admin deletes owner staff doc', async () => {
    await assertFails(deleteDoc(doc(db(admin()), 'staff', 'owner-uid')));
  });
  test('18. non-owner admin creates a new staff doc carrying the owner email', async () => {
    await assertFails(setDoc(doc(db(admin()), 'staff', 'imposter'),
      { role: 'admin', canShortlist: true, email: OWNER_EMAIL, addedBy: 'boss', at: serverTimestamp() }));
  });
});

// ============================================================================
describe('D. Reading another person\'s data', () => {
  test('19. plain user reads another user profile', async () => {
    await assertFails(getDoc(doc(db(alice()), 'users', 'victim')));
  });
  test('20. reviewer reads a user profile (reviewers are not admins)', async () => {
    await assertFails(getDoc(doc(db(reviewer()), 'users', 'victim')));
  });
  test('21. plain user reads another user application (get)', async () => {
    await assertFails(getDoc(doc(db(alice()), 'applications', `${COHORT}_victim_participant`)));
  });
  test('22. plain user lists applications filtered to victim', async () => {
    const q = query(collection(db(alice()), 'applications'), where('userId', '==', 'victim'));
    await assertFails(getDocs(q));
  });
  test('23. plain user lists all applications (no own-filter)', async () => {
    await assertFails(getDocs(collection(db(alice()), 'applications')));
  });
  test('24. reviewer reads another reviewer review (nested get)', async () => {
    await assertFails(getDoc(doc(db(reviewer()), 'applications', `${COHORT}_victim_participant`, 'reviews', 'rev2')));
  });
  test('25. reviewer collection-group query for another reviewer reviews', async () => {
    const q = query(collectionGroup(db(reviewer()), 'reviews'), where('reviewerUid', '==', 'rev2'));
    await assertFails(getDocs(q));
  });
  test('26. reviewer collection-group query for ALL reviews (no own-filter)', async () => {
    await assertFails(getDocs(collectionGroup(db(reviewer()), 'reviews')));
  });
  test('27. plain user reads submissions (PII)', async () => {
    await assertFails(getDoc(doc(db(alice()), 'submissions', sid('SUB1'))));
  });
  test('28. plain user reads auditLog', async () => {
    await assertFails(getDoc(doc(db(alice()), 'auditLog', 'a1')));
  });
  test('29. reviewer reads mail', async () => {
    await assertFails(getDoc(doc(db(reviewer()), 'mail', 'm1')));
  });
  test('30. non-admin reads private/mail secret', async () => {
    await assertFails(getDoc(doc(db(admin()), 'private', 'mail')));  // even admin denied
  });
  test('31. reviewer reads settings/mailStatus', async () => {
    await assertFails(getDoc(doc(db(reviewer()), 'settings', 'mailStatus')));
  });
});

// ============================================================================
describe('E. Writing another person\'s data / forging state', () => {
  test('32. plain user writes to another user profile', async () => {
    await assertFails(updateDoc(doc(db(alice()), 'users', 'victim'), { name: 'hacked' }));
  });
  test('33. plain user edits another user application (forge status)', async () => {
    await assertFails(updateDoc(doc(db(alice()), 'applications', `${COHORT}_victim_participant`), { status: 'accepted' }));
  });
  test('34. applicant uses withdraw path to reach a non-withdraw status', async () => {
    // victim owns the app; try to self-promote to shortlisted via the applicant branch
    await assertFails(updateDoc(doc(db(victim()), 'applications', `${COHORT}_victim_participant`),
      { status: 'shortlisted', withdrawnAt: serverTimestamp() }));
  });
  test('35. applicant creates an application for another userId', async () => {
    const a = alice();
    await assertFails(setDoc(doc(db(a), 'applications', `${COHORT}_victim_participant2`),
      { userId: 'victim', cohortId: COHORT, email: 'alice@example.com', status: 'received',
        ageConfirmed: true, consentGiven: true, submittedAt: serverTimestamp() }));
  });
  test('36. non-admin creates a mail document (send email as the org)', async () => {
    await assertFails(setDoc(doc(db(reviewer()), 'mail', 'evil'),
      { to: 'target@example.com', message: { subject: 'hi', text: 'x' }, createdBy: 'rev', createdAt: serverTimestamp() }));
  });
  test('37. non-admin writes a settings doc', async () => {
    await assertFails(setDoc(doc(db(reviewer()), 'settings', 'notifications'), { confirmations: false }));
  });
  test('38. non-admin writes a certificate', async () => {
    await assertFails(setDoc(doc(db(alice()), 'certificates', 'TAS-2026-4F7K9Q'),
      { holderName: 'Alice', programme: 'X', cohort: 'C', completedOn: '2026-01-01', issuedAt: serverTimestamp() }));
  });
  test('39. non-admin writes an org', async () => {
    await assertFails(setDoc(doc(db(alice()), 'orgs', 'evil-org'),
      { name: 'Evil', slug: 'evil-org', type: 'community', city: 'X', website: '', description: '', focus: [], status: 'published', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });
  test('40. anon overwrites an existing submission (update is staff-only)', async () => {
    await assertFails(updateDoc(doc(db(anon()), 'submissions', sid('SUB1')), { status: 'done' }));
  });
  test('41. non-staff creates a submission note', async () => {
    await assertFails(setDoc(doc(db(alice()), 'submissions', sid('SUB1'), 'notes', 'n1'),
      { text: 'x', by: 'alice', at: serverTimestamp() }));
  });
  test('42. public submission create with someone else uid', async () => {
    await assertFails(setDoc(doc(db(alice()), 'submissions', sid('SUB2')),
      { type: 'contact', status: 'new', name: 'P', email: 'p@q.com', uid: 'victim',
        answers: { role: 'x', topic: 't', message: 'm' }, consents: { privacy: true, at: serverTimestamp() },
        createdAt: serverTimestamp() }));
  });
});

// ============================================================================
describe('F. Rule-logic gaps: audit binding, reviewer moves, timestamps', () => {
  const appRef = (ctx) => doc(db(ctx), 'applications', `${COHORT}_victim_participant`);

  test('43. reviewer moves application to shortlisted WITHOUT canShortlist', async () => {
    const r = reviewer();
    const b = writeBatch(db(r));
    b.set(doc(db(r), 'auditLog', 'e1'), { actor: 'rev', action: 'status', appId: `${COHORT}_victim_participant`, from: 'review', to: 'shortlisted', at: serverTimestamp() });
    b.update(appRef(r), { status: 'shortlisted', statusChangedAt: serverTimestamp(), statusChangedBy: 'rev', lastAuditId: 'e1' });
    await assertFails(b.commit());
  });
  test('44. reviewer writes a standalone forged status audit entry (no matching app update)', async () => {
    const r = reviewer();
    await assertFails(setDoc(doc(db(r), 'auditLog', 'e2'),
      { actor: 'rev', action: 'status', appId: `${COHORT}_victim_participant`, from: 'review', to: 'received', at: serverTimestamp() }));
  });
  test('45. reviewer forges an assign audit entry (assign is admin-only)', async () => {
    const r = reviewer();
    await assertFails(setDoc(doc(db(r), 'auditLog', 'e3'),
      { actor: 'rev', action: 'assign', appId: `${COHORT}_victim_participant`, to: ['rev'], at: serverTimestamp() }));
  });
  test('46. reviewer assigns themselves to an application (assignedTo, admin-only)', async () => {
    const r = reviewer();
    const b = writeBatch(db(r));
    b.set(doc(db(r), 'auditLog', 'e4'), { actor: 'rev', action: 'assign', appId: `${COHORT}_victim_participant`, to: ['rev'], at: serverTimestamp() });
    b.update(appRef(r), { assignedTo: ['rev'], lastAuditId: 'e4' });
    await assertFails(b.commit());
  });
  test('47. reviewer moves status but audit entry at != request.time (timestamp spoof)', async () => {
    const r = reviewer();
    const b = writeBatch(db(r));
    b.set(doc(db(r), 'auditLog', 'e5'), { actor: 'rev', action: 'status', appId: `${COHORT}_victim_participant`, from: 'review', to: 'received', at: Timestamp.fromMillis(Date.now() - DAY) });
    b.update(appRef(r), { status: 'received', statusChangedAt: serverTimestamp(), statusChangedBy: 'rev', lastAuditId: 'e5' });
    await assertFails(b.commit());
  });
  test('48. reviewer stamps lastEmailAt (admin-only field)', async () => {
    const r = reviewer();
    await assertFails(updateDoc(appRef(r), { lastEmailAt: serverTimestamp() }));
  });
  test('49. staff status change with NO audit entry at all', async () => {
    const r = reviewer();
    await assertFails(updateDoc(appRef(r), { status: 'received', statusChangedAt: serverTimestamp(), statusChangedBy: 'rev', lastAuditId: 'nope' }));
  });
  test('50. applicant spoofs submittedAt on create', async () => {
    const a = alice();
    await assertFails(setDoc(doc(db(a), 'applications', `${COHORT}_alice_participant`),
      { userId: 'alice', cohortId: COHORT, email: 'alice@example.com', status: 'received',
        ageConfirmed: true, consentGiven: true, submittedAt: Timestamp.fromMillis(Date.now() - DAY) }));
  });
  test('51. applicant creates application with status already accepted', async () => {
    const a = alice();
    await assertFails(setDoc(doc(db(a), 'applications', `${COHORT}_alice_participant`),
      { userId: 'alice', cohortId: COHORT, email: 'alice@example.com', status: 'accepted',
        ageConfirmed: true, consentGiven: true, submittedAt: serverTimestamp() }));
  });
  test('52. unverified user creates an application', async () => {
    const a = unverified('alice', 'alice@example.com');
    await assertFails(setDoc(doc(db(a), 'applications', `${COHORT}_alice_participant`),
      { userId: 'alice', cohortId: COHORT, email: 'alice@example.com', status: 'received',
        ageConfirmed: true, consentGiven: true, submittedAt: serverTimestamp() }));
  });
});
