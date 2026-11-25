// Firestore rules tests for applications (custom answers, v4) and cohort forms.
// Emulator only. Never point this at the real project. Run from the firebase/ folder:
//   npx firebase-tools emulators:exec --only firestore --project demo-aisin "npm --prefix test test"
// The demo- project id keeps the emulator fully offline.
// Per-value limits the rules cannot enforce (see answersOk) are enforced by the validateAnswers function and
// tested in firebase/functions/test. probe.mjs measures how many answers fit in the rules' expression budget.

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-')
  ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

const COHORT = 'cohort-2';
const UID = 'alice';
const EMAIL = 'alice@example.com';
const ADMIN = 'boss';
const DAY = 24 * 3600 * 1000;
const SIXTY = { version: 1, sections: [{ id: 's1', title: 'All' }], questions: Array.from({ length: 60 }, (_, i) => ({ id: `q${i + 1}`, label: `Q${i + 1}`, type: 'long' })), publishedAt: Timestamp.now(), publishedBy: 'boss' };

let env;

before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});

after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Date.now();
    // v2.10 Y13 (red team B10): custom answers need a published form with at least that many questions; 60 here
    await setDoc(doc(db, 'cohorts', COHORT), {
      name: 'Cohort 2', status: 'open',
      opensAt: Timestamp.fromMillis(now - DAY), closesAt: Timestamp.fromMillis(now + 30 * DAY),
      form: SIXTY,
    });
    await setDoc(doc(db, 'cohorts', 'cohort-closed'), {
      name: 'Closed', status: 'closed',
      opensAt: Timestamp.fromMillis(now - 30 * DAY), closesAt: Timestamp.fromMillis(now + 30 * DAY),
    });
    await setDoc(doc(db, 'cohorts', 'cohort-past'), {
      name: 'Past', status: 'open',
      opensAt: Timestamp.fromMillis(now - 60 * DAY), closesAt: Timestamp.fromMillis(now - DAY),
    });
  });
});

// ---------- helpers ----------
const applicant = (opts = {}) => env.authenticatedContext(opts.uid || UID, {
  email: opts.email || EMAIL, email_verified: opts.verified ?? true,
}).firestore();

// The fields firebase-apply.js submit() writes for the built-in form.
function baseApp(extra = {}, cohortId = COHORT) {
  return {
    name: 'Alice', email: EMAIL, role_affiliation: 'Student', careerStage: 'Student',
    linkedinUrl: 'https://linkedin.com/in/alice', location: 'Delhi', applyingAs: 'Participant',
    trackInterest: 'Technical AI Safety', backgroundMatch: 'Some background', whyNow: 'Because',
    priorWork: 'Things', proudOf: 'Stuff', referralSource: 'Friend',
    partnerShareConsent: false, updatesConsent: true,
    ageConfirmed: true, userId: UID, cohortId, status: 'received',
    submittedAt: serverTimestamp(), consentGiven: true, consentTimestamp: serverTimestamp(),
    ...extra,
  };
}
const appId = (cohortId = COHORT, uid = UID, slug = 'participant') => `${cohortId}_${uid}_${slug}`;
const create = (db, data, id = appId(data.cohortId)) => setDoc(doc(db, 'applications', id), data);

const adminDb = () => env.authenticatedContext(ADMIN, { email: 'boss@example.com', email_verified: true, admin: true }).firestore();
const form = (extra = {}) => ({
  version: 2,
  sections: [{ id: 's1', title: 'About you' }],
  questions: [{ id: 'q1', label: 'Why AI safety?', type: 'long' }, { id: 'q2', label: 'Topics', type: 'multi' }],
  publishedAt: serverTimestamp(),
  publishedBy: ADMIN,
  ...extra,
});

// ---------- applications: create ----------
describe('applications create', () => {
  test('default fields: allowed', async () => {
    await assertSucceeds(create(applicant(), baseApp()));
  });

  test('answers {q1 text, q2 list} with formVersion 2: allowed', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: { q1: 'text', q2: ['a', 'b'] }, formVersion: 2 })));
  });

  test('edge sizes allowed: 8000-char string, 20 items of 200 chars, q60', async () => {
    const items = Array.from({ length: 20 }, () => 'x'.repeat(200));
    await assertSucceeds(create(applicant(), baseApp({ answers: { q1: 'y'.repeat(8000), q2: items, q60: '' } })));
  });

  test('answers key q61: refused', async () => {
    await assertFails(create(applicant(), baseApp({ answers: { q61: 'x' } })));
  });

  test('answers key whyNow: refused', async () => {
    await assertFails(create(applicant(), baseApp({ answers: { whyNow: 'x' } })));
  });

  // Per-value limits (string <= 8000, list <= 20 of <= 200) do not fit in the rules' expression budget, so the rules
  // let these through and the validateAnswers function trims them right after the write. The trimming itself is
  // tested in firebase/functions/test/validate.emulator.test.js.
  test('list item of 201 chars: allowed by the rules, trimmed by validateAnswers', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: { q2: ['a', 'z'.repeat(201)] } })));
  });

  test('list of 21 items: allowed by the rules, trimmed by validateAnswers', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: { q2: Array.from({ length: 21 }, (_, i) => `o${i}`) } })));
  });

  test('8001-char string: allowed by the rules, trimmed by validateAnswers', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: { q1: 'y'.repeat(8001) } })));
  });

  test('number value: allowed by the rules, trimmed by validateAnswers', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: { q1: 5 } })));
  });

  test('list holding a number: allowed by the rules, trimmed by validateAnswers', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: { q2: ['a', 5] } })));
  });

  test('answers not a map: refused', async () => {
    await assertFails(create(applicant(), baseApp({ answers: 'q1' })));
  });

  test('formVersion 0 or not an int: refused', async () => {
    await assertFails(create(applicant(), baseApp({ formVersion: 0 })));
    await assertFails(create(applicant(), baseApp({ formVersion: '2' })));
  });

  test('wrong doc id (other uid, other slug, random): refused', async () => {
    await assertFails(create(applicant(), baseApp(), appId(COHORT, 'bob')));
    await assertFails(create(applicant(), baseApp(), appId(COHORT, UID, 'facilitator')));
    await assertFails(create(applicant(), baseApp(), 'randomId123'));
  });

  test('facilitator slug matches its own id: allowed', async () => {
    await assertSucceeds(create(applicant(), baseApp({ applyingAs: 'Facilitator' }), appId(COHORT, UID, 'facilitator')));
  });

  test('wrong email: refused', async () => {
    await assertFails(create(applicant(), baseApp({ email: 'someone@else.com' })));
  });

  test('unverified email: refused', async () => {
    await assertFails(create(applicant({ verified: false }), baseApp()));
  });

  test('closed cohort (status closed): refused', async () => {
    await assertFails(create(applicant(), baseApp({}, 'cohort-closed')));
  });

  test('cohort past closesAt: refused', async () => {
    await assertFails(create(applicant(), baseApp({}, 'cohort-past')));
  });

  test('missing cohort: refused', async () => {
    await assertFails(create(applicant(), baseApp({}, 'cohort-none')));
  });

  // the applications switch (plan sections 6 and 10): both status words and both names of the window
  const putCohort = (id, d) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'cohorts', id), { name: id, ...d }));
  const at = (ms) => Timestamp.fromMillis(Date.now() + ms);
  test('new word and new names, inside the window: allowed', async () => {
    await putCohort('cohort-new', { status: 'Applications open', openAt: at(-DAY), closeAt: at(DAY), firstWeekStart: at(9 * DAY) });
    await assertSucceeds(create(applicant(), baseApp({}, 'cohort-new')));
  });
  test('old word with new names, and new word with old names: allowed', async () => {
    await putCohort('cohort-mix1', { status: 'open', openAt: at(-DAY), closeAt: at(DAY) });
    await putCohort('cohort-mix2', { status: 'Applications open', opensAt: at(-DAY), closesAt: at(DAY) });
    await assertSucceeds(create(applicant(), baseApp({}, 'cohort-mix1')));
    await assertSucceeds(create(applicant(), baseApp({}, 'cohort-mix2')));
  });
  test('before openAt, after closeAt, Planning and Reviewing: refused', async () => {
    await putCohort('cohort-soon', { status: 'Applications open', openAt: at(DAY), closeAt: at(9 * DAY) });
    await putCohort('cohort-shut', { status: 'Applications open', openAt: at(-9 * DAY), closeAt: at(-1000) });
    await putCohort('cohort-plan', { status: 'Planning', openAt: at(-DAY), closeAt: at(DAY) });
    await putCohort('cohort-review', { status: 'Reviewing', openAt: at(-DAY), closeAt: at(DAY) });
    for (const id of ['cohort-soon', 'cohort-shut', 'cohort-plan', 'cohort-review']) await assertFails(create(applicant(), baseApp({}, id)));
  });
  test('the new name wins over the old one: a past closeAt is not reopened by a later closesAt', async () => {
    await putCohort('cohort-both', { status: 'Applications open', openAt: at(-9 * DAY), closeAt: at(-1000), opensAt: at(-9 * DAY), closesAt: at(9 * DAY) });
    await assertFails(create(applicant(), baseApp({}, 'cohort-both')));
  });
});

// ---------- cohorts: form publishing ----------
describe('cohort form publishing', () => {
  test('admin publishes a form with publishedAt and publishedBy: allowed', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'cohorts', COHORT), { form: form() }));
  });

  test('admin by staff document (no claim): allowed', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'staff', 'carol'), { role: 'admin', canShortlist: true, email: 'carol@example.com', addedBy: ADMIN, at: Timestamp.now() });
    });
    const db = env.authenticatedContext('carol', { email: 'carol@example.com', email_verified: true }).firestore();
    await assertSucceeds(updateDoc(doc(db, 'cohorts', COHORT), { form: form({ publishedBy: 'carol' }) }));
  });

  test('admin with unverified email: refused', async () => {
    const db = env.authenticatedContext(ADMIN, { email: 'boss@example.com', email_verified: false, admin: true }).firestore();
    await assertFails(updateDoc(doc(db, 'cohorts', COHORT), { form: form() }));
  });

  test('applicant (non-admin): refused', async () => {
    await assertFails(updateDoc(doc(applicant(), 'cohorts', COHORT), { form: form({ publishedBy: UID }) }));
  });

  test('reviewer (non-admin staff): refused', async () => {
    const db = env.authenticatedContext('rev', { email: 'rev@example.com', email_verified: true, reviewer: true }).firestore();
    await assertFails(updateDoc(doc(db, 'cohorts', COHORT), { form: form({ publishedBy: 'rev' }) }));
  });

  test('form with an extra key: refused', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'cohorts', COHORT), { form: form({ extra: true }) }));
  });

  test('form with publishedBy not the admin: refused', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'cohorts', COHORT), { form: form({ publishedBy: 'someone-else' }) }));
  });

  test('form with a client-chosen publishedAt: refused', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'cohorts', COHORT), { form: form({ publishedAt: Timestamp.fromMillis(0) }) }));
  });

  test('form without publishedAt/publishedBy (older admin page): allowed', async () => {
    const f = form(); delete f.publishedAt; delete f.publishedBy;
    await assertSucceeds(updateDoc(doc(adminDb(), 'cohorts', COHORT), { form: f }));
  });
});

describe('cohort updates after a form is published', () => {
  test('admin changes only the name later: allowed (old publishedAt is kept as is); the status is server only', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'cohorts', COHORT), { form: { ...form(), publishedAt: Timestamp.fromMillis(Date.now() - DAY) } });
    });
    await assertSucceeds(updateDoc(doc(adminDb(), 'cohorts', COHORT), { name: 'Cohort 2', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(adminDb(), 'cohorts', COHORT), { status: 'closed', updatedAt: serverTimestamp() }));
  });
});

describe('answers at the limits (expression budget)', () => {
  const all = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) =>
    [`q${i + 1}`, i % 2 ? Array.from({ length: 20 }, () => 'w'.repeat(200)) : 'v'.repeat(8000)]));

  test('all 60 answers, half long text, half full lists: allowed', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: all(60), formVersion: 3 })));
  });

  test('59 good answers plus q61: refused', async () => {
    const a = all(59); a.q61 = 'x';
    await assertFails(create(applicant(), baseApp({ answers: a })));
  });

  test('bad value at the last position (q60 a number): allowed by the rules, trimmed by validateAnswers', async () => {
    const a = all(59); a.q60 = 7;
    await assertSucceeds(create(applicant(), baseApp({ answers: a })));
  });

  test('q0 and q07 are not ids: refused', async () => {
    await assertFails(create(applicant(), baseApp({ answers: { q0: 'x' } })));
    await assertFails(create(applicant(), baseApp({ answers: { q07: 'x' } })));
  });

  test('empty answers map: allowed', async () => {
    await assertSucceeds(create(applicant(), baseApp({ answers: {} })));
  });
});

describe('applications update with answers', () => {
  test('applicant withdraws an application that has 60 answers: allowed', async () => {
    const answers = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`q${i + 1}`, i % 2 ? ['a', 'b'] : 'text']));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'applications', appId()), { ...baseApp({ answers, formVersion: 2 }), submittedAt: Timestamp.now(), consentTimestamp: Timestamp.now() });
    });
    await assertSucceeds(updateDoc(doc(applicant(), 'applications', appId()), { status: 'withdrawn', withdrawnAt: serverTimestamp() }));
  });

  test('applicant edits their answers after submitting: refused', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'applications', appId()), { ...baseApp({ answers: { q1: 'a' } }), submittedAt: Timestamp.now(), consentTimestamp: Timestamp.now() });
    });
    await assertFails(updateDoc(doc(applicant(), 'applications', appId()), { 'answers.q1': 'changed' }));
  });
});

describe('owner email is admin without claims or a staff document', () => {
  const owner = (verified = true, email = 'adityaraj.ceo@gmail.com') => env.authenticatedContext('owner1', { email, email_verified: verified }).firestore();
  test('verified owner renames a cohort and publishes a form: allowed (opening is the server action now)', async () => {
    await assertSucceeds(updateDoc(doc(owner(), 'cohorts', COHORT), { name: 'Cohort 2' }));
    await assertSucceeds(updateDoc(doc(owner(), 'cohorts', COHORT), { form: form({ publishedBy: 'owner1' }) }));
  });
  test('owner email in capitals: still the owner', async () => {
    await assertSucceeds(updateDoc(doc(owner(true, 'AdityaRaj.CEO@gmail.com'), 'cohorts', COHORT), { name: 'Cohort 2' }));
  });
  test('owner email not verified: refused', async () => {
    await assertFails(updateDoc(doc(owner(false), 'cohorts', COHORT), { name: 'Cohort 2' }));
  });
  test('a look-alike email: refused', async () => {
    await assertFails(updateDoc(doc(owner(true, 'adityaraj.ceo@gmail.com.evil.com'), 'cohorts', COHORT), { name: 'Cohort 2' }));
    await assertFails(updateDoc(doc(owner(true, 'xadityaraj.ceo@gmail.com'), 'cohorts', COHORT), { name: 'Cohort 2' }));
  });
});
