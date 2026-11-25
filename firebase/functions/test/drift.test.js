// npm test   The shared Zod schemas in the functions (shared/, copied by tools/bundle-shared.mjs) and the drift checks
// (src/drift.js) that validateAnswers and onSubmissionCreated run after the rules accepted a document. No emulator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { S, FORM_PAGES, maxValues, maxDoc, requiredAnswers, applyValues, docValue } from '../../test/schema-samples.mjs';
import { checkSubmission, checkApplication, logDrift } from '../src/drift.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const NOW = new Date('2026-10-21T10:00:00Z');
const DEFAULT_FORM = JSON.parse(readFileSync(here('../../../web/src/astro/member/apply.main.html'), 'utf8').match(/const DEFAULT_FORM = (\{.*?\});\n/s)[1]);

test('the copy in firebase/functions/shared is exactly shared/ (bundle-shared.mjs --check)', () => {
  const r = spawnSync(process.execPath, [here('../../../tools/bundle-shared.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('every message is a code: the schemas hold no words', () => {
  const docs = [{}, { type: 'advising', answers: { x: 1 } }, ...FORM_PAGES.map((p) => ({ ...maxDoc(p, NOW), name: '', extra: 1 }))];
  for (const d of docs) for (const i of S.submissionDoc.safeParse(d).error.issues) assert.ok(S.ALL_CODES.includes(i.message), i.message);
  for (const { form } of FORM_PAGES) for (const i of form.formSchema.safeParse({}).error.issues) assert.ok(S.ALL_CODES.includes(i.message), i.message);
});

for (const p of FORM_PAGES) {
  test(`${p.name}: values at every limit pass the page schema, every step, and toDoc() passes the rules shape`, () => {
    const v = maxValues(p.form);
    const r = p.form.formSchema.safeParse(v);
    assert.ok(r.success, JSON.stringify(r.error?.issues));
    for (const s of p.form.steps) assert.ok(s.safeParse(v).success);
    const d = maxDoc(p, NOW);
    assert.deepEqual(checkSubmission(d), { ok: true, issues: [], more: 0 });
    assert.equal(d.type, p.form.type);
    for (const k of requiredAnswers(p)) assert.ok(k in d.answers, `${k} is sent`);
  });

  test(`${p.name}: the page refuses one character over, a missing answer and a word too many`, () => {
    const v = maxValues(p.form);
    const specs = S.ANSWERS[p.form.type];
    for (const k of p.form.stepKeys.flat()) {
      const spec = specs[k];
      if (!spec?.max || k === 'role') continue;
      const over = { ...v, [k]: spec.ui === 'multi' ? ['m'.repeat(spec.max + 1)] : docValue(spec, spec.max + 1) };
      const codes = p.form.formSchema.safeParse(over).error.issues.filter((x) => x.path[0] === k).map((x) => x.message);
      assert.ok(codes.includes(spec.kind === 'tel' ? 'tel' : 'too_long'), `${k} at ${spec.max + 1}: ${codes}`);
      if (spec.words) {
        const words = { ...v, [k]: Array(spec.words + 1).fill('w').join(' ') };
        assert.equal(p.form.formSchema.safeParse(words).error.issues[0].message, 'words_over', `${k} words`);
      }
    }
    for (const k of requiredAnswers(p)) {
      if (k === 'hub' || k === 'role') continue;
      const miss = { ...v };
      delete miss[k];
      assert.equal(p.form.formSchema.safeParse(miss).error.issues[0].message, specs[k].ui === 'check' ? 'must_tick' : 'required', `${k} missing`);
    }
  });
}

test('submissionDoc mirrors the rules: unknown keys, a wrong prefix, the hub list, the volunteer role rules', () => {
  const adv = maxDoc(FORM_PAGES[0], NOW);
  const codes = (d) => checkSubmission(d).issues.map((i) => `${i.path}:${i.code}`);
  assert.deepEqual(codes({ ...adv, extra: 1 }), [':unknown_key']);
  assert.deepEqual(codes({ ...adv, answers: { ...adv.answers, extra: 'x' } }), ['answers:unknown_key']);
  assert.deepEqual(codes({ ...adv, consents: { ...adv.consents, extra: true } }), ['consents:unknown_key']);
  assert.deepEqual(codes({ ...adv, ref: 'VOL-4K7Q' }), ['ref:pattern']);
  assert.deepEqual(codes({ ...adv, status: 'done' }), ['status:fixed']);
  assert.deepEqual(codes({ ...adv, type: 'newsletter' }), ['type:enum']);
  assert.deepEqual(codes({ ...adv, email: 'a@b' }), ['email:email']);
  const hub = maxDoc(FORM_PAGES.find((p) => p.name === 'hub-join'), NOW);
  assert.deepEqual(codes({ ...hub, answers: { ...hub.answers, hub: 'bengaluru' } }), ['answers.hub:enum']);
  const open = maxDoc(FORM_PAGES.find((p) => p.name === 'volunteer open'), NOW);
  assert.equal(open.answers.role, 'not-sure-yet');
  assert.deepEqual(codes({ ...open, page: '/hiring/graphic-designer' }), ['answers.role:enum']);
  const editor = maxDoc(FORM_PAGES.find((p) => p.name === 'volunteer video-editor'), NOW);
  const { formats, link, ...rest } = editor.answers;
  assert.deepEqual(codes({ ...editor, answers: rest }), ['answers.formats:role_required']);
  assert.deepEqual(codes({ ...editor, page: '/hiring/open', answers: rest }), ['answers.link:required']);
  assert.ok(formats && link);
});

test('checkSubmission reports paths and codes only, never a value someone typed', () => {
  const adv = maxDoc(FORM_PAGES[0], NOW);
  const secret = 'Priya Raghavan, +91 98765 43210';
  const r = checkSubmission({ ...adv, name: secret.repeat(10), answers: { ...adv.answers, basedIn: secret.repeat(10) } });
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(r).includes('Priya'));
  assert.deepEqual(r.issues, [{ path: 'name', code: 'too_long' }, { path: 'answers.basedIn', code: 'too_long' }]);
  const many = checkSubmission({ ...adv, answers: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 1])) });
  assert.ok(many.issues.length <= 20 && many.issues.length + many.more >= 6);
});

test('applications: the built-in form (from the built apply page) gives a document applicationDoc accepts', () => {
  const A = S.schemaFromForm(DEFAULT_FORM);
  assert.deepEqual(A.stepKeys.length, 5);
  const v = applyValues(A.form);
  const r = A.formSchema.safeParse(v);
  assert.ok(r.success, JSON.stringify(r.error?.issues));
  const d = A.toDoc(v, { uid: 'alice', email: 'alice@example.in', cohortId: 'cohort-2', now: NOW });
  assert.deepEqual(checkApplication(d), { ok: true, issues: [], more: 0 });
  assert.equal(d.linkedinUrl, 'https://linkedin.com/in/p');
  assert.equal(S.applicationId('cohort-2', 'alice', d.applyingAs), 'cohort-2_alice_participant');
  // the page refuses what apply.py refuses: too short, a bad link, the age box
  const issue = (o) => A.formSchema.safeParse({ ...v, ...o }).error.issues[0];
  assert.deepEqual([issue({ name: 'P' }).path[0], issue({ name: 'P' }).message], ['name', 'too_short']);
  assert.equal(issue({ linkedinUrl: 'not a link' }).message, 'url');
  assert.equal(issue({ ageConfirmed: false }).message, 'must_tick');
  assert.equal(issue({ applyingAs: 'Mentor' }).message, 'enum');
});

test('applications: a published form with q1 to q60, and the answer values the rules cannot check', () => {
  const types = S.PUBLISHED_FORM.questionTypes;
  const questions = Array.from({ length: 60 }, (_, i) => ({
    id: `q${i + 1}`, section: 's1', type: types[i % types.length], label: `Q${i + 1}`, required: i % 2 === 0,
    options: ['A', 'B'], maxChars: i % 7 === 0 ? 50 : null,
  }));
  const form = { version: 3, sections: [{ id: 's1', title: 'One' }], questions };
  assert.ok(S.publishedForm.safeParse({ ...form, publishedAt: NOW, publishedBy: 'admin' }).success);
  assert.equal(S.publishedForm.safeParse({ ...form, questions: [...questions, questions[0]] }).error.issues[0].message, 'too_many');
  const A = S.schemaFromForm(form);
  assert.equal(A.form.questions.length, 61, 'ageConfirmed is always added');
  const v = applyValues(A.form);
  assert.ok(A.formSchema.safeParse(v).success);
  const d = A.toDoc(v, { uid: 'u', email: 'u@example.in', cohortId: 'cohort-2', now: NOW });
  assert.equal(d.formVersion, 3);
  assert.equal(Object.keys(d.answers).length, 60);
  assert.ok(checkApplication(d).ok, JSON.stringify(checkApplication(d)));
  const bad = checkApplication({ ...d, answers: { ...d.answers, q1: 'x'.repeat(8001), q2: Array(21).fill('a') } });
  assert.deepEqual(bad.issues, [{ path: 'answers.q1', code: 'too_long' }, { path: 'answers.q2', code: 'too_many' }]);
  assert.deepEqual(checkApplication({ ...d, answers: { q61: 'x' } }).issues, [{ path: 'answers', code: 'unknown_key' }]);
});

test('profiles: sign up, the city step and the account dialog', () => {
  const doc = S.signUpDoc({ name: '  Priya  ' }, { email: 'p@example.in', now: NOW, termsVersion: '2026-10-20' });
  assert.ok(S.userCreateDoc.safeParse(doc).success);
  assert.equal(S.userCreateDoc.safeParse({ ...doc, role: 'admin' }).error.issues[0].message, 'unknown_key');
  assert.equal(S.userDoc.safeParse({ ...doc, termsVersion: undefined, termsAcceptedAt: NOW }).success, true);
  const { termsVersion, ...noVersion } = doc;
  assert.ok(termsVersion);
  assert.equal(S.userDoc.safeParse(noVersion).error.issues[0].message, 'required');
  assert.ok(S.userDoc.safeParse(S.profileDoc({ interests: ['technical', 'reading'], city: 'Agartala', hub: 'agartala' }, { displayName: 'P', email: 'p@example.in', now: NOW })).success);
  assert.equal(S.cityStep.safeParse({ city: 'A' }).error.issues[0].message, 'too_short');
  assert.equal(S.cityStep.safeParse({ city: 'A'.repeat(81) }).error.issues[0].message, 'too_long');
  const p1 = (password) => S.signUpStep1.safeParse({ name: 'Priya Raghavan', email: 'priya@example.in', password, terms: true });
  assert.ok(p1('a quiet river at dawn').success);
  assert.equal(p1('short').error.issues[0].message, 'too_short');
  assert.equal(p1('raghavan-at-dawn').error.issues[0].message, 'password_me');
  assert.equal(p1('mypassword123456').error.issues[0].message, 'password_common');
  assert.equal(S.optOutDoc(true, { exists: false, displayName: 'P', email: 'p@example.in', now: NOW }).journeyStep, 1);
});

test('logDrift: nothing when the document matches, one warning (paths and codes) when it does not', () => {
  const calls = [];
  const logger = { warn: (...a) => calls.push(a) };
  assert.equal(logDrift(logger, 'submission', 's1', { ok: true, issues: [], more: 0 }), false);
  assert.equal(calls.length, 0);
  assert.equal(logDrift(logger, 'submission', 's1', { ok: false, issues: [{ path: 'name', code: 'too_long' }], more: 0 }), true);
  assert.deepEqual(calls, [['schema drift', { what: 'submission', id: 's1', issues: [{ path: 'name', code: 'too_long' }], more: 0 }]]);
});

test('answers.js reads its limits from shared/schemas/limits.js', async () => {
  const a = await import('../src/answers.js');
  assert.equal(a.MAX_TEXT, S.ANSWERS_MAP.MAX_TEXT);
  assert.equal(a.MAX_ITEMS, S.ANSWERS_MAP.MAX_ITEMS);
  assert.equal(a.MAX_ITEM, S.ANSWERS_MAP.MAX_ITEM);
  assert.equal(a.ANSWER_ID.source, S.PATTERNS.ANSWER_ID);
});

// v2.10 (red team B4, B10): the shared schema refuses what the rules now refuse
test('B4 B10: applicationDoc takes only the two roles; customAnswers refuses more than MAX_TOTAL characters in all', () => {
  assert.deepEqual(S.APPLICATION.applyingAs, ['', 'Participant', 'Facilitator']);
  const base = { userId: 'u', cohortId: 'c2', email: 'a@example.in', ageConfirmed: true, consentGiven: true, status: 'received', submittedAt: new Date() };
  const stamped = (o) => S.applicationDoc.safeParse({ ...base, ...o });
  for (const role of ['Participant', 'Facilitator', '']) assert.ok(stamped({ applyingAs: role }).success || stamped({ applyingAs: role }).error.issues.every((i) => i.path[0] !== 'applyingAs'), role);
  for (const role of ['zz', 'Participantaa', 'participant ']) assert.ok(stamped({ applyingAs: role }).error.issues.some((i) => i.path[0] === 'applyingAs'), role);
  const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`q${i + 1}`, 'z'.repeat(4000)]));
  assert.equal(S.customAnswers.safeParse(ten).success, true);
  assert.equal(S.customAnswers.safeParse({ ...ten, q11: 'z' }).success, false);
  assert.equal(S.answersSize({ q1: 'ab', q2: ['c', 'de'] }), 5);
});
test('B1: the submission schema refuses an address with a comment or an invisible character', () => {
  for (const e of ['victim(3)@example.com', 'victim@ex\u00ADample.com', 'vic\u200Btim@example.com', '"v"@example.com', 'v%x@example.com', 'v!x@example.com'])
    assert.equal(new RegExp(S.PATTERNS.EMAIL_CHARS).test(e), false, e);
  for (const e of ['victim@example.com', "o'brien+tag@mail.example.co.in", 'a_b-c.d@x-y.io']) assert.equal(new RegExp(S.PATTERNS.EMAIL_CHARS).test(e), true, e);
  assert.equal(new RegExp(S.PATTERNS.SUBMISSION_ID).test('-00001'), false);
  assert.equal(new RegExp(S.PATTERNS.SUBMISSION_ID).test('GPFln3UTvO31Ocnpj4Bi'), true);
});
