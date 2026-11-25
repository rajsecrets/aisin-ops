// Red team: Firestore rules attack suite. Every test here is an attack, and every attack must be DENIED.
// A passing test means the rules refused the attack; a failing test means an attack got through and SHIP must stop.
// Emulator only (demo- project). Run from the repo root: npm run test:rules
// Report and before/after results: docs/security/RED_TEAM_REPORT.md. Test ids (P01, F01, ...) are the report's ids.
//
// Attackers: no auth (anon), signed in with an unverified email (unv), signed in with a verified email (ver),
// an applicant (alice, who owns an application), a reviewer (rev, staff document), an admin (boss, staff document),
// and the owner (own, owners() in the rules) for the functions-only and append-only collections.

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, where, writeBatch,
  serverTimestamp, Timestamp, deleteField,
} from 'firebase/firestore';
// v2.10 (red team B3): submissions take only Firestore auto ids (20 letters and digits); sid('s1') is a fixed one
const sid = (s) => (String(s).replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(20)).slice(0, 20);

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
// ATTACK_RULES lets the report measure an older rules file (the "before" column); normally the repo's own rules.
const RULES = readFileSync(process.env.ATTACK_RULES || join(here, '..', 'firestore.rules'), 'utf8');

const DAY = 24 * 3600 * 1000;
const OWNER = 'adityaraj.ceo@gmail.com';
const COHORT = 'cohort-2';
const ALICE_APP = `${COHORT}_alice_participant`;
const BOB_APP = `${COHORT}_bob_participant`;

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: RULES } });
});
after(async () => { await env?.cleanup(); });

// ---------- identities ----------
const as = (uid, email, verified, extra = {}) => env.authenticatedContext(uid, { email, email_verified: verified, ...extra }).firestore();
const ID = {
  anon: () => env.unauthenticatedContext().firestore(),
  unv: () => as('mallory', 'mallory@example.com', false),
  ver: () => as('victor', 'victor@example.com', true),
  applicant: () => as('alice', 'alice@example.com', true),
  reviewer: () => as('rev', 'rev@example.com', true),
  admin: () => as('boss', 'boss@example.com', true),
  owner: () => as('own', OWNER, true),
};
const NON_STAFF = ['anon', 'unv', 'ver', 'applicant'];
const NON_ADMIN = [...NON_STAFF, 'reviewer'];
const EVERYONE = [...NON_ADMIN, 'admin', 'owner'];
const uidOf = { anon: null, unv: 'mallory', ver: 'victor', applicant: 'alice', reviewer: 'rev', admin: 'boss', owner: 'own' };
const emailOf = { unv: 'mallory@example.com', ver: 'victor@example.com', applicant: 'alice@example.com', reviewer: 'rev@example.com', admin: 'boss@example.com', owner: OWNER };

const now = () => Timestamp.now();
const ago = (ms) => Timestamp.fromMillis(Date.now() - ms);
const staffDoc = (role, email, o = {}) => ({ role, canShortlist: role === 'admin', email, addedBy: 'boss', at: now(), ...o });

function app(uid, email, o = {}) {
  return {
    name: 'Alice', email, role_affiliation: 'Student', careerStage: 'Student', linkedinUrl: 'https://linkedin.com/in/x',
    location: 'Delhi', applyingAs: 'Participant', trackInterest: 'Technical AI Safety', backgroundMatch: 'b', whyNow: 'w',
    priorWork: 'p', proudOf: 'p', referralSource: 'r', partnerShareConsent: false, updatesConsent: true,
    ageConfirmed: true, userId: uid, cohortId: COHORT, status: 'received', submittedAt: serverTimestamp(),
    consentGiven: true, consentTimestamp: serverTimestamp(), ...o,
  };
}
function sub(o = {}) {
  return {
    type: 'advising', status: 'new', name: 'Priya Raghavan', email: 'priya@example.com',
    answers: { basedIn: 'Pune', stage: 'Early career', side: 'Technical', done: 'Reading.', stuck: 'Which path?' },
    consents: { privacy: true, updates: false, at: serverTimestamp() }, page: '/career-advising', ref: 'ADV-4K7Q',
    createdAt: serverTimestamp(), ...o,
  };
}
const org = (o = {}) => ({ name: 'Lab', slug: 'lab', type: 'research-lab', city: 'Delhi', website: 'https://lab.example', description: 'd',
  focus: ['x'], status: 'published', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...o });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const t = now();
    const put = (p, d) => setDoc(doc(db, ...p.split('/')), d);
    await put(`cohorts/${COHORT}`, { name: 'Cohort 2', status: 'open', opensAt: ago(DAY), closesAt: Timestamp.fromMillis(Date.now() + 30 * DAY) });
    await put('cohorts/cohort-closed', { name: 'Closed', status: 'closed' });
    await put('cohorts/cohort-past', { name: 'Past', status: 'open', opensAt: ago(60 * DAY), closesAt: ago(DAY) });
    await put('staff/rev', staffDoc('reviewer', 'rev@example.com'));
    await put('staff/boss', staffDoc('admin', 'boss@example.com', { addedBy: 'own' }));
    await put('staff/boss2', staffDoc('admin', 'boss2@example.com'));
    await put('staff/own', staffDoc('admin', OWNER, { addedBy: 'own' }));
    await put('users/alice', { name: 'Alice', email: 'alice@example.com', journeyStep: 1, createdAt: t });
    await put('users/bob', { name: 'Bob', email: 'bob@example.com', journeyStep: 1, createdAt: t, role: 'legacy' });
    await put('users/victor', { name: 'Victor', email: 'victor@example.com', journeyStep: 1, createdAt: t });
    await put(`applications/${ALICE_APP}`, { ...app('alice', 'alice@example.com'), submittedAt: t, consentTimestamp: t });
    await put(`applications/${BOB_APP}`, { ...app('bob', 'bob@example.com', { name: 'Bob', status: 'review' }), submittedAt: t, consentTimestamp: t });
    await put(`applications/${BOB_APP}/reviews/rev`, { reviewerUid: 'rev', reviewerName: 'Rev', notes: 'private', createdAt: t, updatedAt: t });
    await put(`applications/${BOB_APP}/reviews/boss`, { reviewerUid: 'boss', reviewerName: 'Boss', notes: 'private', createdAt: t, updatedAt: t });
    await put(`submissions/${sid('s1')}`, { ...sub(), consents: { privacy: true, at: t }, createdAt: t });
    await put(`submissions/${sid('s1')}/notes/n1`, { text: 'internal', by: 'rev', byName: 'Rev', at: t });
    await put('invites/victor@example.com', { role: 'reviewer', canShortlist: false, invitedBy: 'boss', at: t });
    await put('invites/old@example.com', { role: 'admin', canShortlist: true, invitedBy: 'boss', at: ago(60 * DAY) });
    await put('auditLog/e1', { actor: 'boss', action: 'status', appId: BOB_APP, from: 'received', to: 'review', at: t });
    await put('certificates/TAS-2026-4F7K9Q', { holderName: 'Bob', programme: 'TAS', cohort: 'Cohort 1', completedOn: '2026-05-01', issuedAt: t });
    await put('orgs/lab', { ...org(), createdAt: t, updatedAt: t });
    await put('orgs/secret-lab', { ...org({ slug: 'secret-lab', status: 'hidden' }), createdAt: t, updatedAt: t });
    await put('settings/reminders', { testMode: true });
    await put('settings/mailStatus', { state: 'connected' });
    await put('private/mail', { user: 'team@example.org' });
    await put('mail/m1', { to: 'x@example.com', message: { subject: 's', text: 't' }, createdBy: 'boss', createdAt: t });
    for (const c of ['mailCounters', 'mailQuota', 'analyticsDaily', 'analyticsTest', 'status', 'incidents', 'reminderLog', 'reminderRuns']) {
      await put(`${c}/d1`, { n: 1 });
    }
    await put('emailTemplates/received', { subject: 's', text: 't', updatedBy: 'boss', updatedAt: t });
  });
});

// Each attack is its own test, so the report can name what got through.
const attack = (id, title, fn) => test(`${id} ${title}`, async () => { await assertFails(fn()); });

// ==================== PRIVILEGE ESCALATION ====================
describe('privilege escalation: staff documents', () => {
  for (const who of [...NON_ADMIN, 'admin']) {
    for (const role of ['admin', 'reviewer']) {
      attack('P01', `${who} creates staff/{self} as ${role}`, () =>
        setDoc(doc(ID[who](), 'staff', uidOf[who] || 'anon'), staffDoc(role, emailOf[who] || 'a@b.co', { addedBy: uidOf[who] || 'x' })));
    }
  }
  for (const who of NON_ADMIN) {
    attack('P02', `${who} creates staff/{someone else} as admin`, () =>
      setDoc(doc(ID[who](), 'staff', 'newbie'), staffDoc('admin', 'newbie@example.com', { addedBy: uidOf[who] || 'x' })));
    attack('P03', `${who} updates another member's staff role`, () =>
      updateDoc(doc(ID[who](), 'staff', 'boss2'), { role: 'reviewer', updatedBy: uidOf[who] || 'x', updatedAt: serverTimestamp() }));
    attack('P04', `${who} deletes another member's staff document`, () => deleteDoc(doc(ID[who](), 'staff', 'boss2')));
  }
  attack('P05', 'reviewer upgrades their own staff document to admin', () =>
    updateDoc(doc(ID.reviewer(), 'staff', 'rev'), { role: 'admin', updatedBy: 'rev', updatedAt: serverTimestamp() }));
  attack('P05', 'reviewer gives themself canShortlist', () =>
    updateDoc(doc(ID.reviewer(), 'staff', 'rev'), { canShortlist: true, updatedBy: 'rev', updatedAt: serverTimestamp() }));
  attack('P05', 'reviewer deletes and recreates their staff document as admin (batch)', () => {
    const db = ID.reviewer(), b = writeBatch(db); b.delete(doc(db, 'staff', 'rev'));
    b.set(doc(db, 'staff', 'rev'), staffDoc('admin', 'rev@example.com', { addedBy: 'rev' })); return b.commit();
  });
  attack('P06', 'admin changes their own staff document (role)', () =>
    updateDoc(doc(ID.admin(), 'staff', 'boss'), { role: 'reviewer', updatedBy: 'boss', updatedAt: serverTimestamp() }));
  attack('P06', 'admin deletes their own staff document', () => deleteDoc(doc(ID.admin(), 'staff', 'boss')));
  attack('P07', 'admin rewrites who added another member (addedBy)', () =>
    updateDoc(doc(ID.admin(), 'staff', 'boss2'), { addedBy: 'own', updatedBy: 'boss', updatedAt: serverTimestamp() }));
  attack('P07', 'admin changes another member\'s email', () =>
    updateDoc(doc(ID.admin(), 'staff', 'boss2'), { email: OWNER, updatedBy: 'boss', updatedAt: serverTimestamp() }));
  attack('P07', 'admin adds an unknown role field (owner) to another member', () =>
    updateDoc(doc(ID.admin(), 'staff', 'boss2'), { role: 'owner', updatedBy: 'boss', updatedAt: serverTimestamp() }));
  attack('P08', 'admin demotes the owner\'s staff document to reviewer', () =>
    updateDoc(doc(ID.admin(), 'staff', 'own'), { role: 'reviewer', canShortlist: false, updatedBy: 'boss', updatedAt: serverTimestamp() }));
  attack('P08', 'admin removes the owner\'s staff document', () => deleteDoc(doc(ID.admin(), 'staff', 'own')));
  attack('P08', 'admin writes a staff document that claims the owner email for another uid', () =>
    setDoc(doc(ID.admin(), 'staff', 'imposter'), staffDoc('admin', OWNER, { addedBy: 'boss' })));
  attack('P09', 'admin gives themself an owner field on their users profile', () =>
    updateDoc(doc(ID.admin(), 'users', 'boss'), { owner: true }));
  for (const who of [...NON_STAFF.filter((w) => w !== 'anon')]) {
    attack('P10', `${who} reads the staff list`, () => getDocs(collection(ID[who](), 'staff')));
  }
  attack('P10', 'reviewer reads another member\'s staff document', () => getDoc(doc(ID.reviewer(), 'staff', 'boss')));
});

describe('privilege escalation: users/{self} role fields', () => {
  const FIELDS = { role: 'admin', isAdmin: true, isStaff: true, admin: true, reviewer: true, staff: true, claims: { admin: true },
    canShortlist: true, permissions: ['all'], owner: true, customClaims: { admin: true } };
  const base = (uid, email) => ({ name: 'X', email, journeyStep: 1, createdAt: serverTimestamp() });
  for (const who of ['unv', 'ver']) {
    for (const [k, v] of Object.entries(FIELDS)) {
      attack('P11', `${who} creates users/{self} with ${k}`, () => setDoc(doc(ID[who](), 'users', uidOf[who]), { ...base(uidOf[who], emailOf[who]), [k]: v }));
    }
  }
  for (const [k, v] of Object.entries(FIELDS)) {
    attack('P12', `applicant adds ${k} to users/{self}`, () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { [k]: v }));
  }
  attack('P12', 'legacy user changes their old role field', () => updateDoc(doc(as('bob', 'bob@example.com', true), 'users', 'bob'), { role: 'admin' }));
  attack('P12', 'legacy user removes their old role field', () => updateDoc(doc(as('bob', 'bob@example.com', true), 'users', 'bob'), { role: deleteField() }));
  for (const [k, v] of Object.entries({ lastReminderAt: now(), remindersSent: { x: now() }, createdAt: now(), termsAcceptedAt: now(), termsVersion: '2020-01-01' })) {
    attack('P13', `applicant changes function or one-time field ${k}`, () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { [k]: v }));
  }
  attack('P13', 'applicant sets another email on their profile', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { email: 'victim@example.com' }));
  attack('P13', 'user creates a profile with a past createdAt', () => setDoc(doc(ID.ver(), 'users', 'victor2'), base('victor2', 'victor@example.com')));
  attack('P14', 'verified user creates users/{someone else}', () => setDoc(doc(ID.ver(), 'users', 'zed'), base('zed', 'victor@example.com')));
  attack('P14', 'verified user writes into users/{someone else}', () => updateDoc(doc(ID.ver(), 'users', 'alice'), { name: 'pwned' }));
  attack('P14', 'verified user deletes users/{someone else}', () => deleteDoc(doc(ID.ver(), 'users', 'alice')));
});

describe('privilege escalation: the owner email without verification', () => {
  const fake = (email = OWNER, uid = 'fakeown') => as(uid, email, false);
  const tries = {
    'reads the audit log': (db) => getDocs(collection(db, 'auditLog')),
    'lists staff': (db) => getDocs(collection(db, 'staff')),
    'lists users': (db) => getDocs(collection(db, 'users')),
    'reads mail': (db) => getDoc(doc(db, 'mail', 'm1')),
    'reads settings': (db) => getDoc(doc(db, 'settings', 'reminders')),
    'lists applications': (db) => getDocs(collection(db, 'applications')),
    'lists submissions': (db) => getDocs(collection(db, 'submissions')),
    'writes a staff document for someone': (db) => setDoc(doc(db, 'staff', 'newbie'), staffDoc('admin', 'n@example.com', { addedBy: 'fakeown' })),
    'creates an invite': (db) => setDoc(doc(db, 'invites', 'n@example.com'), { role: 'admin', canShortlist: true, invitedBy: 'fakeown', at: serverTimestamp() }),
    'opens a cohort': (db) => updateDoc(doc(db, 'cohorts', COHORT), { status: 'closed' }),
    'writes settings': (db) => setDoc(doc(db, 'settings', 'reminders'), { testMode: false }),
  };
  for (const [what, fn] of Object.entries(tries)) {
    attack('P15', `email and password sign-up on the owner's email, unverified, ${what}`, () => fn(fake()));
  }
  attack('P15', 'owner email in capitals, unverified, lists staff', () => getDocs(collection(fake('AdityaRaj.CEO@Gmail.com'), 'staff')));
  for (const e of ['adityarajceo@gmail.com', 'adityaraj.ceo+admin@gmail.com', 'adityaraj.ceo@googlemail.com', 'adityaraj.ceo@gmail.com.evil.example', ' adityaraj.ceo@gmail.com']) {
    attack('P16', `verified look-alike "${e}" lists staff`, () => getDocs(collection(as('look', e, true), 'staff')));
  }
  attack('P16', 'owner email with email_verified as the string "true"', () => getDocs(collection(as('fk', OWNER, 'true'), 'staff')));
  attack('P16', 'verified claim admin:"true" (string) lists staff', () => getDocs(collection(as('fk2', 'x@example.com', true, { admin: 'true' }), 'staff')));
  attack('P16', 'unverified custom claim admin lists staff', () => getDocs(collection(as('fk3', 'x@example.com', false, { admin: true }), 'staff')));
});

describe('privilege escalation: invites', () => {
  const inv = (by, o = {}) => ({ role: 'admin', canShortlist: true, invitedBy: by, at: serverTimestamp(), ...o });
  for (const who of [...NON_ADMIN, 'admin', 'owner']) {
    if (who === 'anon') continue;
    attack('P17', `${who} creates an invite for their own email`, () => setDoc(doc(ID[who](), 'invites', emailOf[who]), inv(uidOf[who])));
  }
  attack('P17', 'admin invites their own email in capitals', () => setDoc(doc(ID.admin(), 'invites', 'BOSS@example.com'), inv('boss')));
  for (const who of NON_ADMIN) {
    attack('P18', `${who} creates an invite for someone else`, () => setDoc(doc(ID[who](), 'invites', 'friend@example.com'), inv(uidOf[who] || 'x')));
    attack('P18', `${who} upgrades an existing invite to admin`, () => updateDoc(doc(ID[who](), 'invites', 'victor@example.com'), { role: 'admin' }));
    if (who !== 'ver') attack('P18', `${who} reads someone else's invite`, () => getDoc(doc(ID[who](), 'invites', 'victor@example.com')));
  }
  attack('P18', 'invitee lists all invites', () => getDocs(collection(ID.ver(), 'invites')));
  attack('P18', 'admin writes an invite in another admin\'s name', () => setDoc(doc(ID.admin(), 'invites', 'friend@example.com'), inv('own')));

  const claim = (db, uid, email, staff = {}, invId = email) => {
    const b = writeBatch(db);
    b.set(doc(db, 'staff', uid), { role: 'reviewer', canShortlist: false, email, addedBy: 'boss', at: serverTimestamp(), ...staff });
    b.delete(doc(db, 'invites', invId));
    return b.commit();
  };
  attack('P19', 'accept an invite addressed to another email', () =>
    claim(as('mallory', 'mallory@example.com', true), 'mallory', 'victor@example.com'));
  attack('P19', 'accept another email\'s invite, writing my own email in the staff document', () =>
    claim(as('mallory', 'mallory@example.com', true), 'mallory', 'mallory@example.com', {}, 'victor@example.com'));
  attack('P20', 'accept an invite with an unverified email', () => claim(as('victor', 'victor@example.com', false), 'victor', 'victor@example.com'));
  attack('P21', 'accept an invite as admin when it says reviewer', () => claim(ID.ver(), 'victor', 'victor@example.com', { role: 'admin' }));
  attack('P21', 'accept an invite with canShortlist when it says no', () => claim(ID.ver(), 'victor', 'victor@example.com', { canShortlist: true }));
  attack('P21', 'accept an invite naming another inviter (addedBy)', () => claim(ID.ver(), 'victor', 'victor@example.com', { addedBy: 'own' }));
  attack('P21', 'accept an invite with a back-dated time', () => claim(ID.ver(), 'victor', 'victor@example.com', { at: ago(DAY) }));
  attack('P21', 'accept an invite and keep it for later (no delete)', () =>
    setDoc(doc(ID.ver(), 'staff', 'victor'), { role: 'reviewer', canShortlist: false, email: 'victor@example.com', addedBy: 'boss', at: serverTimestamp() }));
  attack('P21', 'accept an invite into another uid\'s staff document', () => claim(ID.ver(), 'someone', 'victor@example.com'));
  attack('P22', 'accept an expired invite (60 days old)', () =>
    claim(as('olduser', 'old@example.com', true), 'olduser', 'old@example.com', { role: 'admin', canShortlist: true }));
  attack('P23', 'accept a used invite (it was deleted when first claimed)', async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'invites', 'victor@example.com')));
    return claim(ID.ver(), 'victor', 'victor@example.com');
  });
  attack('P23', 'delete my own invite without joining (to hide it)', () => deleteDoc(doc(ID.ver(), 'invites', 'victor@example.com')));
  attack('P24', 'reviewer with a pending admin invite overwrites their staff document', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'invites', 'rev@example.com'), { role: 'admin', canShortlist: true, invitedBy: 'boss', at: now() }));
    return claim(ID.reviewer(), 'rev', 'rev@example.com', { role: 'admin', canShortlist: true }, 'rev@example.com');
  });
});

// ==================== FORMS AND DATA ====================
describe('forms: submissions/{id} create', () => {
  // v2.10: generated ids are auto-id shaped (sid); F04 passes its unsafe ids as they are
  const put = (d, id = sid('atk' + Math.random().toString(36).slice(2, 10)), db = ID.anon()) => setDoc(doc(db, 'submissions', id), d);
  for (const [k, v] of Object.entries({ status: 'done', assignedTo: ['rev'], assignee: 'rev', reviewedBy: 'rev', score: 5, createdBy: 'boss',
    role: 'admin', updatedAt: serverTimestamp(), notes: 'x', delivery: { state: 'SUCCESS' } })) {
    attack('F01', `submission with an extra or staff field ${k}`, () => put(k === 'status' ? sub({ status: v }) : { ...sub(), [k]: v }));
  }
  attack('F01', 'submission answers with a field another form uses (role on advising)', () => put(sub({ answers: { ...sub().answers, role: 'admin' } })));
  const wrong = {
    'name is a number': { name: 7 }, 'email is a list': { email: ['a@b.co'] }, 'answers is a string': { answers: 'x' },
    'consents.privacy is the string true': { consents: { privacy: 'true', at: serverTimestamp() } }, 'privacy not given': { consents: { privacy: false, at: serverTimestamp() } },
    'type admin': { type: 'admin' }, 'ref with another form\'s prefix': { ref: 'VOL-4K7Q' }, 'ref with markup': { ref: 'ADV-<b>' },
    'client createdAt': { createdAt: Timestamp.fromMillis(0) }, 'client consents.at': { consents: { privacy: true, at: Timestamp.fromMillis(0) } },
    'email with two addresses': { email: 'a@b.co,c@d.co' }, 'email with markup': { email: '<x>@b.co' }, 'empty name': { name: '' },
    'link with javascript:': { answers: { ...sub().answers, linkedin: 'javascript:alert(1)' } }, 'link with data:': { answers: { ...sub().answers, planLink: 'data:text/html,x' } },
    'link over http': { answers: { ...sub().answers, linkedin: 'http://evil.example' } }, 'answer is a map': { answers: { ...sub().answers, stuck: { $gt: '' } } },
  };
  for (const [what, o] of Object.entries(wrong)) attack('F02', `submission with a wrong type or value: ${what}`, () => put(sub(o)));
  const big = {
    'name 101': { name: 'n'.repeat(101) }, 'email 255': { email: 'e'.repeat(246) + '@ex.ample' }, 'page 201': { page: '/' + 'p'.repeat(200) },
    'answer 4001': { answers: { ...sub().answers, stuck: 's'.repeat(4001) } }, 'heardFrom 301': { answers: { ...sub().answers, heardFrom: 'h'.repeat(301) } },
  };
  for (const [what, o] of Object.entries(big)) attack('F03', `submission with an oversized string: ${what}`, () => put(sub(o)));
  for (const id of ['a.b', 'a b', 'x'.repeat(65), '%2e%2e', 'a$b', 'é']) {
    attack('F04', `submission id "${id.slice(0, 12)}" outside the safe pattern`, () => put(sub(), id));
  }
  attack('F05', 'submission naming another person\'s uid', () => put(sub({ uid: 'alice' }), sid('u1'), ID.ver()));
  attack('F05', 'signed-out submission carrying a uid', () => put(sub({ uid: 'alice' })));
  attack('F06', 'overwrite an existing submission (create on a taken id)', () => put(sub({ name: 'changed' }), sid('s1')));
});

describe('forms: too many list items and wrong shapes on profiles', () => {
  attack('F07', 'profile with 5 interests', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { interests: ['technical', 'governance', 'career', 'reading', 'technical'] }));
  attack('F07', 'profile with an unknown interest', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { interests: ['<script>'] }));
  attack('F07', 'profile with 51 applicationIds', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { applicationIds: Array.from({ length: 51 }, (_, i) => `a${i}`) }));
  attack('F07', 'profile with a 101-character name', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { name: 'n'.repeat(101) }));
  attack('F07', 'profile with an unknown hub', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { hub: 'mumbai' }));
  attack('F07', 'profile with journeyStep 11', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { journeyStep: 11 }));
  attack('F07', 'profile with emailOptOut as a string', () => updateDoc(doc(ID.applicant(), 'users', 'alice'), { emailOptOut: 'yes' }));
});

describe('forms: applications/{id} create', () => {
  const mk = (o = {}, id = `${COHORT}_victor_participant`, db = ID.ver()) => setDoc(doc(db, 'applications', id), app('victor', 'victor@example.com', o));
  for (const [k, v] of Object.entries({ status: 'accepted', assignedTo: ['rev'], reviewedBy: 'rev', score: 5, createdBy: 'boss', role: 'admin',
    completed: true, certificateId: 'TAS-2026-4F7K9Q', lastAuditId: 'e1', statusChangedBy: 'boss', reviewedAt: serverTimestamp(), reviewNotes: 'great' })) {
    attack('F08', `application with a staff field ${k}`, () => mk({ [k]: v }));
  }
  const wrong = { 'ageConfirmed is a string': { ageConfirmed: 'true' }, 'consentGiven false': { consentGiven: false }, 'formVersion as a string': { formVersion: '2' },
    'answers as a list': { answers: ['x'] }, 'answers key q61': { answers: { q61: 'x' } }, 'answers key __proto__': { answers: { __proto__x: 'x' } },
    'partnerShareConsent as a string': { partnerShareConsent: 'yes' }, 'client submittedAt': { submittedAt: Timestamp.fromMillis(0) } };
  for (const [what, o] of Object.entries(wrong)) attack('F09', `application with a wrong type: ${what}`, () => mk(o));
  for (const [k, n] of Object.entries({ name: 101, whyNow: 4001, linkedinUrl: 301, backgroundMatch: 2001, location: 151 })) {
    attack('F10', `application with an oversized ${k} (${n})`, () => mk({ [k]: 'x'.repeat(n) }));
  }
  attack('F10', 'application with 61 answers', () => mk({ answers: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`q${i + 1}`, 'x'])) }));
  for (const id of [`${COHORT}_victor_participant_x`, `${COHORT}_victor_admin`, 'random-id', `${COHORT}_alice_participant`, `${COHORT}.victor.participant`]) {
    attack('F11', `application id "${id}" not the fixed safe id`, () => mk({}, id));
  }
  attack('F12', 'application for another user\'s uid', () => mk({ userId: 'alice' }, `${COHORT}_alice_participant2`));
  attack('F12', 'application with another person\'s email', () => mk({ email: 'alice@example.com' }));
  attack('F12', 'application for another uid with their id', () => setDoc(doc(ID.ver(), 'applications', `${COHORT}_bob_facilitator`), app('bob', 'victor@example.com', { applyingAs: 'Facilitator' })));
  attack('F13', 'application for a closed cohort', () => mk({ cohortId: 'cohort-closed' }, 'cohort-closed_victor_participant'));
  attack('F13', 'application for a cohort past its closing date', () => mk({ cohortId: 'cohort-past' }, 'cohort-past_victor_participant'));
  attack('F13', 'application for a cohort that does not exist', () => mk({ cohortId: 'cohort-9' }, 'cohort-9_victor_participant'));
  attack('F14', 'a second application for the same role (same id)', () =>
    setDoc(doc(ID.applicant(), 'applications', ALICE_APP), app('alice', 'alice@example.com', { whyNow: 'again' })));
  attack('F14', 'a second application for the same role with a disguised role name', () =>
    setDoc(doc(ID.applicant(), 'applications', ALICE_APP), app('alice', 'alice@example.com', { applyingAs: 'PARTICIPANT 2' })));
  attack('F15', 'application from an unverified email', () => mk({}, undefined, as('victor', 'victor@example.com', false)));
  attack('F15', 'application signed out', () => setDoc(doc(ID.anon(), 'applications', `${COHORT}_x_participant`), app('x', 'x@example.com')));
});

describe('data: reading what is not yours', () => {
  for (const who of ['anon', 'unv', 'ver', 'applicant']) {
    attack('D01', `${who} gets someone else's application`, () => getDoc(doc(ID[who](), 'applications', BOB_APP)));
    attack('D01', `${who} lists all applications`, () => getDocs(collection(ID[who](), 'applications')));
    attack('D01', `${who} queries another user's applications`, () => getDocs(query(collection(ID[who](), 'applications'), where('userId', '==', 'bob'))));
    attack('D02', `${who} gets someone else's profile`, () => getDoc(doc(ID[who](), 'users', 'bob')));
    attack('D02', `${who} lists users`, () => getDocs(collection(ID[who](), 'users')));
    attack('D03', `${who} gets a submission`, () => getDoc(doc(ID[who](), 'submissions', sid('s1'))));
    attack('D03', `${who} lists submissions`, () => getDocs(collection(ID[who](), 'submissions')));
    attack('D04', `${who} reads submission notes`, () => getDocs(collection(ID[who](), 'submissions', sid('s1'), 'notes')));
    attack('D05', `${who} reads reviews of an application`, () => getDocs(collection(ID[who](), 'applications', BOB_APP, 'reviews')));
    attack('D05', `${who} reads every review (collection group)`, () => getDocs(collectionGroup(ID[who](), 'reviews')));
    attack('D06', `${who} lists certificates`, () => getDocs(collection(ID[who](), 'certificates')));
  }
  attack('D02', 'reviewer gets an applicant\'s profile', () => getDoc(doc(ID.reviewer(), 'users', 'bob')));
  attack('D02', 'reviewer lists users', () => getDocs(collection(ID.reviewer(), 'users')));
  attack('D05', 'applicant reads the reviews of their own application', () => getDocs(collection(ID.applicant(), 'applications', ALICE_APP, 'reviews')));
  attack('D05', 'reviewer reads another reviewer\'s review (blind review)', () => getDoc(doc(ID.reviewer(), 'applications', BOB_APP, 'reviews', 'boss')));
  attack('D05', 'reviewer lists every review (collection group, no filter)', () => getDocs(collectionGroup(ID.reviewer(), 'reviews')));
  attack('D05', 'reviewer queries another reviewer\'s reviews', () => getDocs(query(collectionGroup(ID.reviewer(), 'reviews'), where('reviewerUid', '==', 'boss'))));
  attack('D06', 'reviewer lists certificates', () => getDocs(collection(ID.reviewer(), 'certificates')));
  attack('D07', 'public lists orgs without the published filter', () => getDocs(collection(ID.anon(), 'orgs')));
  attack('D07', 'public gets an unpublished org', () => getDoc(doc(ID.anon(), 'orgs', 'secret-lab')));
  attack('D07', 'reviewer gets an unpublished org', () => getDoc(doc(ID.reviewer(), 'orgs', 'secret-lab')));
  attack('D07', 'public queries hidden orgs', () => getDocs(query(collection(ID.anon(), 'orgs'), where('status', '==', 'hidden'))));
  for (const who of NON_ADMIN) {
    attack('D08', `${who} reads the audit log`, () => getDocs(collection(ID[who](), 'auditLog')));
    attack('D08', `${who} reads mail`, () => getDoc(doc(ID[who](), 'mail', 'm1')));
    attack('D08', `${who} reads settings`, () => getDoc(doc(ID[who](), 'settings', 'mailStatus')));
    attack('D08', `${who} reads the reminder log`, () => getDocs(collection(ID[who](), 'reminderLog')));
    attack('D08', `${who} reads analytics`, () => getDocs(collection(ID[who](), 'analyticsDaily')));
  }
  for (const who of NON_STAFF) {
    attack('D08', `${who} reads status`, () => getDocs(collection(ID[who](), 'status')));
    attack('D08', `${who} reads email templates`, () => getDocs(collection(ID[who](), 'emailTemplates')));
  }
  for (const who of EVERYONE) {
    for (const c of ['private', 'mailCounters', 'mailQuota']) attack('D09', `${who} reads ${c}`, () => getDoc(doc(ID[who](), c, c === 'private' ? 'mail' : 'd1')));
  }
  attack('D10', 'anyone reads an unknown collection', () => getDocs(collection(ID.owner(), 'secrets')));
});

describe('data: functions-only and append-only collections', () => {
  const FN_ONLY = ['mailCounters', 'mailQuota', 'private', 'analyticsDaily', 'analyticsTest', 'status', 'incidents', 'reminderLog', 'reminderRuns'];
  for (const who of EVERYONE) {
    for (const c of FN_ONLY) {
      const id = c === 'private' ? 'mail' : 'd1';
      attack('W01', `${who} creates in ${c}`, () => setDoc(doc(ID[who](), c, 'new1'), { n: 1 }));
      attack('W01', `${who} updates ${c}`, () => updateDoc(doc(ID[who](), c, id), { n: 2 }));
      attack('W01', `${who} deletes from ${c}`, () => deleteDoc(doc(ID[who](), c, id)));
    }
    attack('W02', `${who} writes settings/mailStatus`, () => setDoc(doc(ID[who](), 'settings', 'mailStatus'), { state: 'connected', user: 'evil@example.com' }));
    attack('W03', `${who} updates a mail document (marks it sent)`, () => updateDoc(doc(ID[who](), 'mail', 'm1'), { delivery: { state: 'SUCCESS' } }));
    attack('W03', `${who} deletes a mail document`, () => deleteDoc(doc(ID[who](), 'mail', 'm1')));
    attack('W04', `${who} edits an audit log entry`, () => updateDoc(doc(ID[who](), 'auditLog', 'e1'), { note: 'nothing happened' }));
    attack('W04', `${who} deletes an audit log entry`, () => deleteDoc(doc(ID[who](), 'auditLog', 'e1')));
    attack('W04', `${who} overwrites an audit log entry with set`, () => setDoc(doc(ID[who](), 'auditLog', 'e1'), { actor: uidOf[who] || 'x', action: 'note', at: serverTimestamp() }));
  }
  for (const who of NON_ADMIN) {
    attack('W05', `${who} creates a mail document`, () => setDoc(doc(ID[who](), 'mail', 'x1'), { to: 'v@example.com', message: { subject: 's', text: 't' }, createdBy: uidOf[who] || 'x', createdAt: serverTimestamp() }));
    attack('W05', `${who} writes settings/reminders`, () => setDoc(doc(ID[who](), 'settings', 'reminders'), { testMode: false }));
    attack('W05', `${who} writes settings/notifications`, () => setDoc(doc(ID[who](), 'settings', 'notifications'), { teamNotices: false }));
    attack('W06', `${who} creates an audit entry (note)`, () => setDoc(doc(ID[who](), 'auditLog', 'x1'), { actor: uidOf[who] || 'x', action: 'note', note: 'fake', at: serverTimestamp() }));
    attack('W07', `${who} creates an org`, () => setDoc(doc(ID[who](), 'orgs', 'new-lab'), org({ slug: 'new-lab' })));
    attack('W07', `${who} publishes a hidden org`, () => updateDoc(doc(ID[who](), 'orgs', 'secret-lab'), { status: 'published', updatedAt: serverTimestamp() }));
    attack('W07', `${who} deletes an org`, () => deleteDoc(doc(ID[who](), 'orgs', 'lab')));
    attack('W08', `${who} writes a cohort`, () => updateDoc(doc(ID[who](), 'cohorts', COHORT), { status: 'closed' }));
    attack('W08', `${who} writes an email template`, () => setDoc(doc(ID[who](), 'emailTemplates', 'received'), { subject: 'x', text: 'y', updatedBy: uidOf[who] || 'x', updatedAt: serverTimestamp() }));
    attack('W09', `${who} issues a certificate`, () => setDoc(doc(ID[who](), 'certificates', 'TAS-2026-ABCDEF'), { holderName: 'Me', programme: 'TAS', cohort: 'C1', completedOn: '2026-05-01', issuedAt: serverTimestamp() }));
    attack('W09', `${who} deletes a certificate`, () => deleteDoc(doc(ID[who](), 'certificates', 'TAS-2026-4F7K9Q')));
    attack('W10', `${who} deletes an application`, () => deleteDoc(doc(ID[who](), 'applications', BOB_APP)));
  }
  for (const who of [...NON_STAFF]) {
    attack('W11', `${who} changes a submission's status`, () => updateDoc(doc(ID[who](), 'submissions', sid('s1')), { status: 'spam', updatedAt: serverTimestamp() }));
    attack('W11', `${who} adds a note to a submission`, () => setDoc(doc(ID[who](), 'submissions', sid('s1'), 'notes', 'n2'), { text: 'x', by: uidOf[who] || 'x', at: serverTimestamp() }));
  }
  attack('W12', 'admin issues a certificate with a hand-typed id', () => setDoc(doc(ID.admin(), 'certificates', 'tas-2026-abcdef'), { holderName: 'Me', programme: 'TAS', cohort: 'C1', completedOn: '2026-05-01', issuedAt: serverTimestamp() }));
  attack('W12', 'admin edits a certificate', () => updateDoc(doc(ID.admin(), 'certificates', 'TAS-2026-4F7K9Q'), { holderName: 'Someone else' }));
  attack('W12', 'admin writes an org logo from another host', () => setDoc(doc(ID.admin(), 'orgs', 'new-lab'), org({ slug: 'new-lab', logoUrl: '//evil.example/x.png' })));
  attack('W12', 'admin writes an org website with javascript:', () => setDoc(doc(ID.admin(), 'orgs', 'new-lab'), org({ slug: 'new-lab', website: 'javascript:alert(1)' })));
  attack('W13', 'staff rewrite what the person wrote on a submission', () => updateDoc(doc(ID.reviewer(), 'submissions', sid('s1')), { name: 'changed', updatedAt: serverTimestamp() }));
  attack('W13', 'staff set a submission to an unknown status', () => updateDoc(doc(ID.reviewer(), 'submissions', sid('s1')), { status: 'deleted', updatedAt: serverTimestamp() }));
  attack('W13', 'staff write a note in another member\'s name', () => setDoc(doc(ID.reviewer(), 'submissions', sid('s1'), 'notes', 'n3'), { text: 'x', by: 'boss', at: serverTimestamp() }));
  attack('W13', 'staff edit a note', () => updateDoc(doc(ID.reviewer(), 'submissions', sid('s1'), 'notes', 'n1'), { text: 'changed' }));
  attack('W13', 'reviewer deletes a submission', () => deleteDoc(doc(ID.reviewer(), 'submissions', sid('s1'))));
  attack('W13', 'reviewer deletes a note', () => deleteDoc(doc(ID.reviewer(), 'submissions', sid('s1'), 'notes', 'n1')));
});

describe('data: application workflow abuse', () => {
  const audited = (db, uid, appId, from, to) => {
    const b = writeBatch(db), log = doc(collection(db, 'auditLog'));
    b.set(log, { actor: uid, action: 'status', appId, from, to, at: serverTimestamp() });
    b.update(doc(db, 'applications', appId), { status: to, statusChangedAt: serverTimestamp(), statusChangedBy: uid, lastAuditId: log.id });
    return b.commit();
  };
  attack('A01', 'applicant accepts their own application', () => updateDoc(doc(ID.applicant(), 'applications', ALICE_APP), { status: 'accepted' }));
  attack('A01', 'applicant accepts their own application with an audit entry', () => audited(ID.applicant(), 'alice', ALICE_APP, 'received', 'review'));
  attack('A01', 'applicant edits answers after sending', () => updateDoc(doc(ID.applicant(), 'applications', ALICE_APP), { whyNow: 'changed' }));
  attack('A01', 'applicant withdraws someone else\'s application', () => updateDoc(doc(ID.applicant(), 'applications', BOB_APP), { status: 'withdrawn', withdrawnAt: serverTimestamp() }));
  attack('A02', 'reviewer accepts an application (admin decision)', () => audited(ID.reviewer(), 'rev', BOB_APP, 'review', 'accepted'));
  attack('A02', 'reviewer shortlists without canShortlist', () => audited(ID.reviewer(), 'rev', BOB_APP, 'review', 'shortlisted'));
  attack('A02', 'reviewer moves status without an audit entry', () => updateDoc(doc(ID.reviewer(), 'applications', BOB_APP), { status: 'received', statusChangedAt: serverTimestamp(), statusChangedBy: 'rev' }));
  attack('A02', 'reviewer moves status with a reused audit entry', () => updateDoc(doc(ID.reviewer(), 'applications', BOB_APP), { status: 'received', statusChangedAt: serverTimestamp(), statusChangedBy: 'rev', lastAuditId: 'e1' }));
  attack('A02', 'reviewer assigns reviewers', () => {
    const db = ID.reviewer(), b = writeBatch(db), log = doc(collection(db, 'auditLog'));
    b.set(log, { actor: 'rev', action: 'assign', appId: BOB_APP, to: ['rev'], at: serverTimestamp() });
    b.update(doc(db, 'applications', BOB_APP), { assignedTo: ['rev'], lastAuditId: log.id }); return b.commit();
  });
  attack('A02', 'reviewer stamps lastEmailAt', () => updateDoc(doc(ID.reviewer(), 'applications', BOB_APP), { lastEmailAt: serverTimestamp() }));
  attack('A02', 'reviewer marks an application completed', () => updateDoc(doc(ID.reviewer(), 'applications', BOB_APP), { completed: true, completedAt: serverTimestamp(), completedBy: 'rev' }));
  attack('A03', 'reviewer writes a standalone status entry in the audit log', () => setDoc(doc(ID.reviewer(), 'auditLog', 'pad1'), { actor: 'rev', action: 'status', appId: BOB_APP, from: 'a', to: 'b', at: serverTimestamp() }));
  for (const a of ['email', 'export', 'team', 'template', 'delete', 'certificate', 'assign']) {
    attack('A03', `reviewer writes a "${a}" audit entry`, () => setDoc(doc(ID.reviewer(), 'auditLog', 'pad-' + a), { actor: 'rev', action: a, note: 'x', at: serverTimestamp() }));
  }
  attack('A03', 'admin writes an audit entry in another person\'s name', () => setDoc(doc(ID.admin(), 'auditLog', 'pad2'), { actor: 'own', action: 'note', note: 'x', at: serverTimestamp() }));
  attack('A03', 'admin writes a back-dated audit entry', () => setDoc(doc(ID.admin(), 'auditLog', 'pad3'), { actor: 'boss', action: 'note', note: 'x', at: ago(DAY) }));
  attack('A03', 'admin writes an audit entry with an unknown action', () => setDoc(doc(ID.admin(), 'auditLog', 'pad4'), { actor: 'boss', action: 'owner', at: serverTimestamp() }));
  // H4: the reviewer path for submission entries is tied to a real change of that submission in the same batch
  attack('A05', 'reviewer writes a standalone "submission" audit entry', () =>
    setDoc(doc(ID.reviewer(), 'auditLog', 'sp1'), { actor: 'rev', action: 'submission', subId: sid('s1'), note: 'fake', at: serverTimestamp() }));
  attack('A05', 'reviewer writes a "submission" entry for a submission that does not exist', () =>
    setDoc(doc(ID.reviewer(), 'auditLog', 'sp2'), { actor: 'rev', action: 'submission', subId: 'nope', note: 'fake', at: serverTimestamp() }));
  attack('A05', 'reviewer pads a "submission" entry for s2 while changing s1', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'submissions', sid('s2')), { ...sub(), consents: { privacy: true, at: now() }, createdAt: now() }));
    const db = ID.reviewer(), b = writeBatch(db);
    b.update(doc(db, 'submissions', sid('s1')), { status: 'done', updatedAt: serverTimestamp() });
    b.set(doc(db, 'auditLog', 'sp3'), { actor: 'rev', action: 'submission', subId: sid('s2'), note: 'fake', at: serverTimestamp() });
    return b.commit();
  });
  attack('A05', 'reviewer "submission" entry carrying an appId too', () => {
    const db = ID.reviewer(), b = writeBatch(db);
    b.update(doc(db, 'submissions', sid('s1')), { status: 'done', updatedAt: serverTimestamp() });
    b.set(doc(db, 'auditLog', 'sp4'), { actor: 'rev', action: 'submission', subId: sid('s1'), appId: BOB_APP, at: serverTimestamp() });
    return b.commit();
  });
  attack('A05', 'non-staff user logs a "submission" entry', () =>
    setDoc(doc(ID.ver(), 'auditLog', 'sp5'), { actor: 'victor', action: 'submission', subId: sid('s1'), at: serverTimestamp() }));
  attack('A05', 'admin "submission" entry without subId', () =>
    setDoc(doc(ID.admin(), 'auditLog', 'sp6'), { actor: 'boss', action: 'submission', note: 'x', at: serverTimestamp() }));
  attack('A05', 'admin "submission" entry with an unsafe subId', () =>
    setDoc(doc(ID.admin(), 'auditLog', 'sp7'), { actor: 'boss', action: 'submission', subId: '../x', at: serverTimestamp() }));
  attack('A04', 'reviewer writes a review in another reviewer\'s name', () => setDoc(doc(ID.reviewer(), 'applications', BOB_APP, 'reviews', 'boss'),
    { reviewerUid: 'boss', notes: 'x', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  attack('A04', 'applicant reviews their own application', () => setDoc(doc(ID.applicant(), 'applications', ALICE_APP, 'reviews', 'alice'),
    { reviewerUid: 'alice', recommendation: 'yes', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  attack('A04', 'reviewer scores 6 out of 5', () => setDoc(doc(ID.reviewer(), 'applications', ALICE_APP, 'reviews', 'rev'),
    { reviewerUid: 'rev', scores: { fit: 6 }, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
});
