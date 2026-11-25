// v2.10 red team fixes (mockups/redteam/firebase.md B1, B3, B4, B6, B7, B10, B14; abuse.md A1, A3; RT5), rules part.
// Each test replays the red team's proof (rules/attack.mjs, rules/inbox.mjs, rules/legit.mjs) and must now fail closed,
// while the real flows keep working. Emulator only (demo- project). Run from the repo root: npm run test:rules

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, orderBy, limit, writeBatch, serverTimestamp, Timestamp,
} from 'firebase/firestore';
import * as S from '../../shared/schemas/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

const DAY = 24 * 3600 * 1000;
const COHORT = 'cohort-2';
const OWNER = 'adityaraj.ceo@gmail.com';

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const form = (n) => ({ version: 1, sections: [{ id: 's1', title: 'All' }], questions: Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, label: `Q${i + 1}`, type: 'long' })), publishedAt: Timestamp.now(), publishedBy: 'boss' });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore(), now = Date.now();
    const open = { status: 'open', opensAt: Timestamp.fromMillis(now - DAY), closesAt: Timestamp.fromMillis(now + 30 * DAY) };
    await setDoc(doc(db, 'cohorts', COHORT), { name: 'Cohort 2', ...open, form: form(60) });
    await setDoc(doc(db, 'cohorts', 'cohort-small'), { name: 'Small form', ...open, form: form(3) });
    await setDoc(doc(db, 'cohorts', 'cohort-noform'), { name: 'Built-in form only', ...open });
    const st = (role, email, cs = false) => ({ role, canShortlist: cs, email, addedBy: 'own', at: Timestamp.now() });
    await setDoc(doc(db, 'staff', 'boss'), st('admin', 'boss@example.com', true));
    await setDoc(doc(db, 'staff', 'rev'), st('reviewer', 'rev@example.com', true));
    await setDoc(doc(db, 'submissions', 'GPFln3UTvO31Ocnpj4Bi'), { type: 'contact', status: 'new', name: 'S', email: 's@example.com', answers: { role: 'x', topic: 'y', message: 'z' }, consents: { privacy: true, at: Timestamp.now() }, createdAt: Timestamp.now() });
    await setDoc(doc(db, 'optouts', 'erin'), { optOut: true, at: Timestamp.now(), via: 'link' });
    await setDoc(doc(db, 'users', 'erin'), { name: 'Erin', email: 'erin@example.com', createdAt: Timestamp.now(), journeyStep: 1 });
  });
});

const as = (uid, email, verified = true, extra = {}) => env.authenticatedContext(uid, { email, email_verified: verified, ...extra }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const alice = () => as('alice', 'alice@example.com');
const rev = () => as('rev', 'rev@example.com');
const boss = () => as('boss', 'boss@example.com');
const owner = () => as('own', OWNER);
// what the red team scripts record: a write either succeeds or is refused (permission-denied, never an error that
// lets it through). B14: the emulator's message names the 1,000 expression limit on many denials, also on ui/v2.9 for a
// plain submission with no @ in its email, so that text is no signal; the budget is proven by the heaviest real writes
// passing (the B14 tests below). SHOWMSG=1 prints each refusal's message.
async function refusedCleanly(p, label) {
  try { await p; } catch (e) {
    assert.match(String(e?.code || e?.message), /permission-denied|PERMISSION_DENIED/i, label);
    if (process.env.SHOWMSG) console.log('MSG', label, String(e?.message).replace(/\s+/g, ' ').replace(/Unable to evaluate[^.]*reached/g, 'BUDGET').slice(0, 500));
    return;
  }
  assert.fail(`${label}: ALLOWED`);
}

const contact = (o = {}) => ({ type: 'contact', status: 'new', name: 'Real Person', email: 'x@example.com', answers: { role: 'x', topic: 'y', message: 'z' },
  consents: { privacy: true, at: serverTimestamp() }, createdAt: serverTimestamp(), ...o });
const app = (o = {}) => ({ name: 'Alice', email: 'alice@example.com', applyingAs: 'Participant', userId: 'alice', cohortId: COHORT, status: 'received',
  ageConfirmed: true, consentGiven: true, submittedAt: serverTimestamp(), consentTimestamp: serverTimestamp(), ...o });
const apply = (db, o = {}, slug = 'participant') => setDoc(doc(db, 'applications', `${o.cohortId || COHORT}_alice_${slug}`), app(o));
const answers = (n, v = 'a') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`q${i + 1}`, v]));

// ---------- B1: one mailbox written many ways ----------
describe('B1: submission emails reject RFC 5322 comments and invisible characters', () => {
  test('fns/addr.mjs variants of victim@example.com are refused', async () => {
    const bad = ['victim(1)@example.com', '(x)victim@example.com', 'victim@(c)example.com', 'victim@example.com(z)',
      'victim@ex­ample.com', 'vic​tim@example.com', 'victim@exam‍ple.com', 'victim⁠@example.com', 'victim@example.com﻿',
      '"victim"@example.com', 'victim@example.com:', 'victim\\@example.com', 'victim@[127.0.0.1].com', 'victim%x@example.com',
      'victim!x@example.com', 'vіctim@example.com', 'victim@example.com‮'];
    let n = 0;
    for (const e of bad) {
      await refusedCleanly(setDoc(doc(collection(anon(), 'submissions')), contact({ email: e })), JSON.stringify(e));
      assert.equal(S.submissionDoc.safeParse({ ...contact({ email: e }), consents: { privacy: true, at: new Date() }, createdAt: new Date() }).success, false, `Zod agrees: ${JSON.stringify(e)}`);
      n++;
    }
    assert.equal(n, bad.length);
  });
  test('real addresses still pass: plus tags, dots, apostrophes, hyphens, subdomains', async () => {
    for (const e of ['victim@example.com', 'first.last+tag@mail.example.co.in', "o'brien@example.ie", 'a-b_c@ex-ample.org', 'X@EXAMPLE.COM'])
      await assertSucceeds(setDoc(doc(collection(anon(), 'submissions')), contact({ email: e })));
  });
});

// ---------- B3 / A1: Inbox blinding ----------
describe('B3, A1: client-chosen ids and times cannot push real submissions out of the Inbox', () => {
  test('rules/inbox.mjs: ids that sort first are refused, the real one stays first by createdAt', async () => {
    const real = doc(collection(anon(), 'submissions'));
    await assertSucceeds(setDoc(real, contact()));
    for (let i = 0; i < 10; i++) await refusedCleanly(setDoc(doc(anon(), 'submissions', `-${String(i).padStart(5, '0')}`), contact({ name: 'junk' })), `-0000${i}`);
    for (const id of ['-0000000000000000000', '_AAAAAAAAAAAAAAAAAAA', 'A'.repeat(64), 'A'.repeat(19)])
      await refusedCleanly(setDoc(doc(anon(), 'submissions', id), contact()), id);
    // a 20-character id is still possible, but with createdAt == request.time and the Inbox ordered by createdAt it sorts by time
    const s = await getDocs(query(collection(rev(), 'submissions'), orderBy('createdAt', 'desc'), limit(1)));
    assert.equal(s.docs[0]?.id, real.id, 'the newest real submission is on top');
  });
  test('createdAt must be the server time: backdated or future times are refused', async () => {
    await refusedCleanly(setDoc(doc(collection(anon(), 'submissions')), contact({ createdAt: Timestamp.fromMillis(0) })), 'backdated');
    await refusedCleanly(setDoc(doc(collection(anon(), 'submissions')), contact({ createdAt: Timestamp.fromMillis(Date.now() + 365 * DAY) })), 'future');
    const { createdAt, ...noTime } = contact();
    await refusedCleanly(setDoc(doc(collection(anon(), 'submissions')), noTime), 'no createdAt');
  });
});

// ---------- B4 / A3 / RT5: one account, many applications ----------
describe('B4, A3, RT5: applyingAs is a real role; one application per person, cohort and role', () => {
  test('attack.mjs C01: a second application with applyingAs zz is refused, and so is any made-up role', async () => {
    await assertSucceeds(apply(alice()));
    for (const r of ['zz', 'ra', 'rb', 'Participantaa', 'admin', 'x'.repeat(50)])
      await refusedCleanly(apply(alice(), { applyingAs: r }, r.toLowerCase().replace(/[^a-z]/g, '')), `applyingAs ${r}`);
  });
  test('the two real roles: at most two applications per person and cohort', async () => {
    await assertSucceeds(apply(alice()));
    await assertSucceeds(apply(alice(), { applyingAs: 'Facilitator' }, 'facilitator'));
    // the same role again (same fixed id) and the default '' (also participant) are refused
    await refusedCleanly(apply(alice(), { whyNow: 'again' }), 'participant twice');
    await refusedCleanly(apply(alice(), { applyingAs: '' }), "applyingAs '' after Participant");
    await refusedCleanly(apply(alice(), { applyingAs: 'Facilitator' }, 'facilitator'), 'facilitator twice');
  });
  test('the applicant default (no applyingAs, or empty) still applies once as participant', async () => {
    const { applyingAs, ...rest } = app();
    await assertSucceeds(setDoc(doc(alice(), 'applications', `${COHORT}_alice_participant`), rest));
  });
  test('limits.js and the rules agree on the roles', () => {
    assert.deepEqual(S.APPLICATION.applyingAs, ['', 'Participant', 'Facilitator']);
  });
});

// ---------- B10: answers bounded by the published form ----------
describe('B10: custom answers are bounded by the cohort form', () => {
  test('no more answers than the form has questions', async () => {
    await assertSucceeds(apply(alice(), { cohortId: 'cohort-small', answers: answers(3) }));
  });
  test('attack.mjs C06/C08 shapes: more answers than questions, or answers without a form, are refused', async () => {
    await refusedCleanly(apply(alice(), { cohortId: 'cohort-small', answers: answers(4) }), '4 answers, 3 questions');
    await refusedCleanly(apply(alice(), { cohortId: 'cohort-noform', answers: answers(1) }), 'answers without a form');
    await refusedCleanly(apply(alice(), { answers: answers(61) }), '61 answers');
  });
  test('the Zod schema caps all answers together at ANSWERS_MAP.MAX_TOTAL (validateAnswers trims past it)', () => {
    const max = S.ANSWERS_MAP.MAX_TOTAL;
    assert.equal(S.customAnswers.safeParse({ q1: 'x'.repeat(4000), q2: ['a', 'b'] }).success, true);
    assert.equal(S.customAnswers.safeParse(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`q${i + 1}`, 'x'.repeat(Math.ceil(max / 10))]))).success, false);
    assert.equal(S.answersSize({ q1: 'abc', q2: ['de', 'f'] }), 6);
  });
});

// ---------- B6: optouts ----------
describe('B6: optouts/{uid} is for the functions only', () => {
  test('nobody in a browser reads or writes it: the person, an admin, the owner, a stranger', async () => {
    for (const [who, db] of [['erin', as('erin', 'erin@example.com')], ['boss', boss()], ['owner', owner()], ['alice', alice()], ['anon', anon()]]) {
      await assertFails(getDoc(doc(db, 'optouts', 'erin')), `${who} get`);
      await assertFails(getDocs(collection(db, 'optouts')), `${who} list`);
      await assertFails(setDoc(doc(db, 'optouts', 'erin'), { optOut: false, at: serverTimestamp(), via: 'link' }), `${who} set`);
      await assertFails(updateDoc(doc(db, 'optouts', 'erin'), { optOut: false }), `${who} update`);
      await assertFails(deleteDoc(doc(db, 'optouts', 'erin')), `${who} delete`);
    }
    await assertFails(setDoc(doc(alice(), 'optouts', 'alice'), { optOut: true }), 'own new doc');
  });
  test('erasure of the profile leaves the opt-out in place (fns/attack.mjs REM)', async () => {
    await assertSucceeds(deleteDoc(doc(as('erin', 'erin@example.com'), 'users', 'erin')));
    await env.withSecurityRulesDisabled(async (c) => assert.equal((await getDoc(doc(c.firestore(), 'optouts', 'erin'))).data().optOut, true));
  });
});

// ---------- B7: reviewer Inbox changes need their audit entry ----------
describe('B7: a reviewer changes a submission only with its audit entry', () => {
  const SUB = 'GPFln3UTvO31Ocnpj4Bi';
  test('attack.mjs S07 and S08: no entry, refused', async () => {
    await refusedCleanly(updateDoc(doc(rev(), 'submissions', SUB), { status: 'spam', updatedAt: serverTimestamp() }), 'S07');
    await refusedCleanly(updateDoc(doc(rev(), 'submissions', SUB), { assignee: 'anyone', updatedAt: serverTimestamp() }), 'S08');
  });
  test('legit.mjs V7: a padded note blaming someone else, refused; the real logged move passes', async () => {
    const db = rev(), b = writeBatch(db);
    b.update(doc(db, 'submissions', SUB), { status: 'spam', updatedAt: serverTimestamp() });
    b.set(doc(db, 'auditLog', 'v7'), { actor: 'rev', action: 'submission', subId: SUB, note: 'marked spam on instruction of the owner', from: 'new', to: 'spam', at: serverTimestamp() });
    await refusedCleanly(b.commit(), 'V7 without lastAuditId');
    const b2 = writeBatch(db), a = doc(collection(db, 'auditLog'));
    b2.update(doc(db, 'submissions', SUB), { status: 'spam', updatedAt: serverTimestamp(), lastAuditId: a.id });
    b2.set(a, { actor: 'rev', action: 'submission', subId: SUB, from: 'new', to: 'spam', at: serverTimestamp() });
    await assertSucceeds(b2.commit());
  });
});

// ---------- B14: the expression budget ----------
describe('B14: application updates stay inside the 1,000 expression budget', () => {
  const ID = `${COHORT}_alice_participant`;
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), 'applications', ID), { ...app({ answers: answers(60, 'x'.repeat(100)) }), submittedAt: Timestamp.now(), consentTimestamp: Timestamp.now() });
    });
  });
  const move = (db, uid, from, to) => {
    const b = writeBatch(db), a = doc(collection(db, 'auditLog'));
    b.set(a, { actor: uid, action: 'status', appId: ID, from, to, at: serverTimestamp() });
    b.update(doc(db, 'applications', ID), { status: to, statusChangedAt: serverTimestamp(), statusChangedBy: uid, lastAuditId: a.id });
    return b.commit();
  };
  test('the heaviest legit writes pass (60 answers): withdraw, reviewer move, admin move, admin assign', async () => {
    await assertSucceeds(move(rev(), 'rev', 'received', 'review'));
    await assertSucceeds(move(boss(), 'boss', 'review', 'shortlisted'));
    const b = boss(), batch = writeBatch(b), a = doc(collection(b, 'auditLog'));
    batch.set(a, { actor: 'boss', action: 'assign', appId: ID, to: ['rev'], at: serverTimestamp() });
    batch.update(doc(b, 'applications', ID), { assignedTo: ['rev'], lastAuditId: a.id });
    await assertSucceeds(batch.commit());
    await assertSucceeds(updateDoc(doc(alice(), 'applications', ID), { status: 'withdrawn', withdrawnAt: serverTimestamp() }));
  });
  test('attack.mjs S01 to S04, C14 to C16 on an application with 60 answers: still refused', async () => {
    await refusedCleanly(move(rev(), 'rev', 'received', 'accepted'), 'S01 reviewer decides');
    await refusedCleanly(updateDoc(doc(rev(), 'applications', ID), { status: 'review' }), 'S02 no audit');
    const db = rev(), b = writeBatch(db), a = doc(collection(db, 'auditLog'));
    b.set(a, { actor: 'rev', action: 'assign', appId: ID, to: ['rev'], at: serverTimestamp() });
    b.update(doc(db, 'applications', ID), { assignedTo: ['rev'], lastAuditId: a.id });
    await refusedCleanly(b.commit(), 'S03 reviewer assigns self');
    await refusedCleanly(updateDoc(doc(rev(), 'applications', ID), { whyNow: 'edited' }), 'S04 reviewer edits answers');
    await refusedCleanly(updateDoc(doc(alice(), 'applications', ID), { name: 'Changed' }), 'C14 applicant edits');
    await refusedCleanly(updateDoc(doc(alice(), 'applications', ID), { status: 'received', withdrawnAt: serverTimestamp() }), 'C15 reopen');
    await assertSucceeds(updateDoc(doc(alice(), 'applications', ID), { status: 'withdrawn', withdrawnAt: serverTimestamp() }));
    await refusedCleanly(setDoc(doc(alice(), 'applications', ID), app()), 'C16 re-apply after withdraw');
  });
});
