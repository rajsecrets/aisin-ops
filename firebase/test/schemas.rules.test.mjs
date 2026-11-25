// Zod against the rules, on the emulator (demo- project only). From the repo root: npm run test:rules
//
// For every form type (the seven forms.py forms, the six volunteer role pages and the open form, the cohort
// application, the sign-up profile and the published cohort form) the shared schema and firestore.rules must give
// the same answer for: every field at its limit, each limit plus one, each required key missing, an unknown key.
// Every case is generated from shared/schemas/limits.js, so a new key or a changed limit is covered by itself.
// The static test test/rules-limits.test.mjs (npm test) already proves the numbers equal; this proves the meaning.

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { S, FORM_PAGES, maxDoc, requiredAnswers, docValue, emailOf, applyValues } from './schema-samples.mjs';
// v2.10 (red team B3): submissions take only Firestore auto ids (20 letters and digits); sid('s1') is a fixed one
const sid = (s) => (String(s).replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(20)).slice(0, 20);

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');
const DEFAULT_FORM = JSON.parse(readFileSync(join(here, '..', '..', 'web', 'src', 'astro', 'member', 'apply.main.html'), 'utf8').match(/const DEFAULT_FORM = (\{.*?\});\n/s)[1]);
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: RULES } });
  await env.clearFirestore();
});
after(async () => { await env?.cleanup(); });

const copy = (o) => (Array.isArray(o) ? o.map(copy) : o && typeof o === 'object' && Object.getPrototypeOf(o) === Object.prototype
  ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, copy(v)])) : o);
const without = (o, path) => { const c = copy(o); const ks = path.split('.'); const last = ks.pop(); delete ks.reduce((x, k) => x[k], c)[last]; return c; };
const withValue = (o, path, v) => { const c = copy(o); const ks = path.split('.'); const last = ks.pop(); ks.reduce((x, k) => x[k], c)[last] = v; return c; };

// true when the rules allow the write, false when they deny it
async function rulesAllow(p) {
  try { await p; return true; } catch (e) {
    if (e?.code === 'permission-denied' || /PERMISSION_DENIED/i.test(String(e?.message))) return false;
    throw e;
  }
}
let counted = 0;
// one case: Zod and the rules agree, and both give the expected answer
async function agree(label, schema, data, write, expected) {
  const zod = schema.safeParse(data);
  const rules = await rulesAllow(write(data));
  counted++;
  assert.equal(zod.success, rules, `${label}: Zod says ${zod.success}, the rules say ${rules}${zod.success ? '' : ` (${zod.error.issues.map((i) => `${i.path.join('.')}:${i.message}`).join(', ')})`}`);
  assert.equal(rules, expected, `${label}: expected ${expected ? 'allowed' : 'denied'}`);
}

// ---------- submissions ----------

describe('submissions: Zod (submissionDoc) and the rules agree at the edges', () => {
  let n = 0;
  const put = (d) => setDoc(doc(env.unauthenticatedContext().firestore(), 'submissions', sid(`z${n++}`)), d);
  for (const p of FORM_PAGES) {
    test(p.name, async () => {
      const base = maxDoc(p, serverTimestamp());
      const t = p.form.type;
      const specs = S.ANSWERS[t];
      const at = (label, d, want) => agree(`${p.name}: ${label}`, S.submissionDoc, d, put, want);

      await at('every field at its limit', base, true);
      await at(`name at ${S.SUBMISSION.name.max + 1}`, withValue(base, 'name', 'N'.repeat(S.SUBMISSION.name.max + 1)), false);
      await at(`email at ${S.SUBMISSION.email.max + 1}`, withValue(base, 'email', emailOf(S.SUBMISSION.email.max + 1)), false);
      if (t !== 'volunteer') {
        await at(`page at ${S.SUBMISSION.page.max}`, withValue(base, 'page', `/${'p'.repeat(S.SUBMISSION.page.max - 1)}`), true);
        await at(`page at ${S.SUBMISSION.page.max + 1}`, withValue(base, 'page', `/${'p'.repeat(S.SUBMISSION.page.max)}`), false);
      }
      for (const k of Object.keys(base.answers)) {
        const spec = specs[k];
        if (!spec.max) continue;
        await at(`answers.${k} at ${spec.max + 1}`, withValue(base, `answers.${k}`, docValue(spec, spec.max + 1)), false);
      }
      const required = requiredAnswers(p);
      for (const k of required) await at(`answers.${k} missing`, without(base, `answers.${k}`), false);
      for (const k of Object.keys(base.answers).filter((k) => !required.includes(k))) await at(`answers.${k} left out (optional)`, without(base, `answers.${k}`), true);
      for (const k of S.SUBMISSION.required) await at(`${k} missing`, without(base, k), false);
      for (const k of ['ref', 'page']) if (k in base && t !== 'volunteer') await at(`${k} left out (optional)`, without(base, k), true);
      await at('consents.at missing', without(base, 'consents.at'), false);
      await at('an unknown key at the top', withValue(base, 'extra', 'x'), false);
      await at('an unknown answer', withValue(base, 'answers.extra', 'x'), false);
      await at('an unknown consent', withValue(base, 'consents.extra', true), false);
    });
  }
  test('hub list, link rule and references', async () => {
    const hub = maxDoc(FORM_PAGES.find((p) => p.name === 'hub-join'), serverTimestamp());
    for (const h of S.JOIN_HUBS) await agree(`hub ${h}`, S.submissionDoc, withValue(hub, 'answers.hub', h), put, true);
    await agree('hub agartala (users.hub only)', S.submissionDoc, withValue(hub, 'answers.hub', 'agartala'), put, false);
    const adv = maxDoc(FORM_PAGES[0], serverTimestamp());
    await agree('a link without https', S.submissionDoc, withValue(adv, 'answers.linkedin', 'http://x.in/a'), put, false);
    await agree('a reference of another type', S.submissionDoc, withValue(adv, 'ref', 'VOL-4K7Q'), put, false);
    await agree('status done on create', S.submissionDoc, withValue(adv, 'status', 'done'), put, false);
    await agree('privacy not ticked', S.submissionDoc, withValue(adv, 'consents.privacy', false), put, false);
    const open = maxDoc(FORM_PAGES.find((p) => p.name === 'volunteer open'), serverTimestamp());
    await agree('open role on a role page', S.submissionDoc, withValue(open, 'page', '/hiring/graphic-designer'), put, false);
    for (const r of S.VOLUNTEER.roles) await agree(`open form with role ${r}`, S.submissionDoc, withValue(open, 'answers.role', r), put, true);
  });
});

// ---------- applications ----------

describe('applications: Zod (applicationDoc) and the rules agree at the edges', () => {
  const EMAIL = emailOf(S.APPLICATION.strings.email);
  let n = 0;
  before(async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'cohorts', 'cohort-2'), { status: 'open', name: 'Cohort 2',
      // v2.10 Y13 (red team B10): the rules allow no more custom answers than the published form has questions
      form: { version: 1, sections: [], questions: Array.from({ length: 60 }, (_, i) => ({ id: `q${i + 1}` })) } }));
  });
  // each case its own applicant, so each is a fresh create of {cohortId}_{uid}_{slug}
  const put = (d) => {
    const uid = `u${n++}`;
    const data = { ...d, ...('userId' in d ? { userId: uid } : {}) };
    const db = env.authenticatedContext(uid, { email: EMAIL, email_verified: true }).firestore();
    return setDoc(doc(db, 'applications', S.applicationId(d.cohortId ?? 'cohort-2', uid, d.applyingAs)), data);
  };
  const A = S.schemaFromForm(DEFAULT_FORM);
  const base = A.toDoc(applyValues(A.form), { uid: 'u', email: EMAIL, cohortId: 'cohort-2', now: serverTimestamp() });
  // applyingAs keeps the form's value: since v2.10 (red team B4) it is one of S.APPLICATION.applyingAs, not any text
  for (const [k, max] of Object.entries(S.APPLICATION.strings)) if (!['email', 'reviewNotes', 'applyingAs'].includes(k)) base[k] = 'x'.repeat(max);
  const at = (label, d, want) => agree(`application: ${label}`, S.applicationDoc, d, put, want);

  test('every field at its limit, one over, each required key missing, unknown keys', async () => {
    await at('every field at its limit', base, true);
    for (const [k, max] of Object.entries(S.APPLICATION.strings)) {
      if (k === 'reviewNotes') continue;
      await at(`${k} at ${max + 1}`, withValue(base, k, k === 'email' ? emailOf(max + 1) : 'x'.repeat(max + 1)), false);
    }
    for (const k of S.APPLICATION.requiredOnCreate) await at(`${k} missing`, without(base, k), false);
    for (const k of ['role_affiliation', 'nomineeName', 'partnerShareConsent', 'consentTimestamp']) await at(`${k} left out (optional)`, without(base, k), true);
    await at('an unknown key', withValue(base, 'extra', 'x'), false);
    await at('answers q1 to q60', withValue(base, 'answers', Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`q${i + 1}`, 'a']))), true);
    await at('answers q61', withValue(base, 'answers', { q61: 'a' }), false);
    await at('answers with a field name', withValue(base, 'answers', { whyNow: 'a' }), false);
    // v2.10 Y13 (red team B4, RT5): applyingAs is one of the roles, or left out
    for (const r of S.APPLICATION.applyingAs) await at(`applyingAs '${r}'`, withValue(base, 'applyingAs', r), true);
    await at('applyingAs left out', without(base, 'applyingAs'), true);
    for (const r of ['zz', 'participant', 'PARTICIPANT 2', 'Participant ']) await at(`applyingAs '${r}'`, withValue(base, 'applyingAs', r), false);
    await at('formVersion 0', withValue(base, 'formVersion', 0), false);
    await at('formVersion 1', withValue(base, 'formVersion', 1), true);
    await at('reviewedBy null, reviewNotes empty', { ...copy(base), reviewedBy: null, reviewNotes: '' }, true);
    await at('reviewNotes written by the applicant', withValue(base, 'reviewNotes', 'x'), false);
    await at('reviewedAt on create', withValue(base, 'reviewedAt', serverTimestamp()), false);
    await at('status review on create', withValue(base, 'status', 'review'), false);
    await at('ageConfirmed false', withValue(base, 'ageConfirmed', false), false);
    await at(`cohortId at ${S.APPLICATION.cohortId.max + 1}`, withValue(base, 'cohortId', 'c'.repeat(S.APPLICATION.cohortId.max + 1)), false);
  });
});

// ---------- users ----------

describe('users: Zod (userCreateDoc) and the rules agree at the edges', () => {
  const EMAIL = emailOf(S.USER.email.max);
  let n = 0;
  const put = (d) => {
    const uid = `p${n++}`;
    return setDoc(doc(env.authenticatedContext(uid, { email: EMAIL, email_verified: true }).firestore(), 'users', uid), d);
  };
  const base = {
    ...S.signUpDoc({ name: 'N'.repeat(S.USER.name.max) }, { email: EMAIL, now: serverTimestamp(), termsVersion: '2026-10-20' }),
    interests: [...S.USER.interests.values],
    city: 'c'.repeat(S.USER.city.max),
    hub: S.USER.hubs[0],
    applicationIds: Array.from({ length: S.USER.applicationIds.max }, (_, i) => `a${i}`),
    emailOptOut: false,
    emailOptOutAt: serverTimestamp(),
  };
  const at = (label, d, want) => agree(`user: ${label}`, S.userCreateDoc, d, put, want);

  test('every field at its limit, one over, each required key missing, unknown keys', async () => {
    await at('every field at its limit', base, true);
    await at(`name at ${S.USER.name.max + 1}`, withValue(base, 'name', 'N'.repeat(S.USER.name.max + 1)), false);
    await at(`email at ${S.USER.email.max + 1}`, withValue(base, 'email', emailOf(S.USER.email.max + 1)), false);
    await at(`city at ${S.USER.city.max + 1}`, withValue(base, 'city', 'c'.repeat(S.USER.city.max + 1)), false);
    await at(`city at ${S.USER.city.min - 1}`, withValue(base, 'city', 'c'.repeat(S.USER.city.min - 1)), false);
    await at(`city at ${S.USER.city.min}`, withValue(base, 'city', 'c'.repeat(S.USER.city.min)), true);
    await at(`${S.USER.interests.max + 1} interests`, withValue(base, 'interests', [...S.USER.interests.values, 'technical']), false);
    await at('an interest not on the list', withValue(base, 'interests', ['cooking']), false);
    await at(`${S.USER.applicationIds.max + 1} applicationIds`, withValue(base, 'applicationIds', [...base.applicationIds, 'x']), false);
    for (const h of [...S.USER.hubs, '']) await at(`hub '${h}'`, withValue(base, 'hub', h), true);
    await at('hub nita (the join form value)', withValue(base, 'hub', 'nita'), false);
    for (const k of ['createdAt', 'journeyStep']) await at(`${k} missing`, without(base, k), false);
    await at('termsVersion without termsAcceptedAt', without(base, 'termsAcceptedAt'), false);
    await at('termsAcceptedAt without termsVersion', without(base, 'termsVersion'), false);
    await at('no terms at all', without(without(base, 'termsVersion'), 'termsAcceptedAt'), true);
    await at('termsVersion not a date', withValue(base, 'termsVersion', 'v2'), false);
    for (const k of ['name', 'email', 'interests', 'city', 'hub', 'applicationIds', 'updatedAt']) await at(`${k} left out (optional)`, without(base, k), true);
    await at('journeyStep 2 on create', withValue(base, 'journeyStep', 2), false);
    await at('an unknown key', withValue(base, 'extra', 'x'), false);
    await at('role on create', withValue(base, 'role', 'admin'), false);
    await at('lastReminderAt from a browser', withValue(base, 'lastReminderAt', serverTimestamp()), false);
  });
});

// ---------- the published cohort form ----------

describe('cohorts.form: Zod (publishedForm) and the rules agree at the edges', () => {
  const OWNER = { email: 'adityaraj.ceo@gmail.com', email_verified: true };
  let n = 0;
  const put = (form) => setDoc(doc(env.authenticatedContext('owner', OWNER).firestore(), 'cohorts', `f${n++}`), { status: 'Planning', form });
  const sections = (k) => Array.from({ length: k }, (_, i) => ({ id: `s${i}`, title: `S${i}`, description: '' }));
  const questions = (k) => Array.from({ length: k }, (_, i) => ({ id: `q${i + 1}`, section: 's0', type: 'short', label: 'Q', required: true }));
  const base = { version: 1, sections: sections(S.PUBLISHED_FORM.maxSections), questions: questions(S.PUBLISHED_FORM.maxQuestions), publishedAt: serverTimestamp(), publishedBy: 'owner' };
  const at = (label, d, want) => agree(`form: ${label}`, S.publishedForm, d, put, want);

  test('every list at its limit, one over, each required key missing, unknown keys', async () => {
    await at('30 sections and 60 questions', base, true);
    await at(`${S.PUBLISHED_FORM.maxSections + 1} sections`, withValue(base, 'sections', sections(S.PUBLISHED_FORM.maxSections + 1)), false);
    await at(`${S.PUBLISHED_FORM.maxQuestions + 1} questions`, withValue(base, 'questions', questions(S.PUBLISHED_FORM.maxQuestions + 1)), false);
    for (const k of ['version', 'sections', 'questions']) await at(`${k} missing`, without(base, k), false);
    for (const k of ['publishedAt', 'publishedBy']) await at(`${k} left out (optional)`, without(base, k), true);
    await at('version 0', withValue(base, 'version', 0), false);
    await at('an unknown key', withValue(base, 'extra', 'x'), false);
  });
});

test('the cases ran', () => {
  assert.ok(counted > 300, `${counted} cases`);
  console.log(`schemas.rules: ${counted} cases, Zod and the rules agree on every one`);
});
