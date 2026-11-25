// applications/{appId} and cohorts/{id}.form: the cohort application (apply.py, firebase-apply.js).
//
//   applicationDoc   the stored document on create, as firestore.rules appShapeOk and the create rule check it
//   customAnswers    the values of answers.q1 to q60, as validateAnswers (functions/src/answers.js) checks them:
//                    the rules check only the keys (their 1,000 expression budget), so this is the server's check
//   publishedForm    cohorts/{id}.form, as formOk checks it
//   schemaFromForm   step schemas, a form schema and toDoc() for any published form (or the page's built-in one)
//
// What only the rules can check: the id is {cohortId}_{uid}_{applyingAs slug} (applicationId() builds it), userId is
// the caller, email is the caller's verified email, the cohort is open, and the times equal the server time.

import { z } from 'zod';
import { ANSWERS_MAP, APPLICATION, PATTERNS, PUBLISHED_FORM } from './limits.js';
import { CODES as C } from './messages.js';
import {
  countWords,
  fixed,
  isPlainMap,
  isTrue,
  oneOf,
  optBool,
  optStr,
  re,
  reqStr,
  stamp,
  strict,
  typeError,
  uiCheck,
  uiText,
} from './primitives.js';

const ANSWER_ID = re(PATTERNS.ANSWER_ID);

// answersOk: a map of at most 60 keys, each one of q1 to q60, any values
export const answersKeys = z
  .custom(isPlainMap, { error: C.TYPE })
  .refine((a) => Object.keys(a).length <= ANSWERS_MAP.maxKeys, C.TOO_MANY)
  .refine((a) => Object.keys(a).every((k) => ANSWER_ID.test(k)), C.UNKNOWN_KEY);

const strings = Object.fromEntries(Object.entries(APPLICATION.strings).map(([k, max]) => [k, optStr(max)]));

export const applicationDoc = strict({
  ...strings,
  applyingAs: oneOf(APPLICATION.applyingAs).optional(), // v2.10 (red team B4): the rules' applyingRoles()
  email: reqStr(APPLICATION.strings.email), // the create rule: email == the caller's verified email
  userId: z.string({ error: typeError }).min(1, C.REQUIRED),
  cohortId: z.string({ error: typeError }).min(APPLICATION.cohortId.min, C.REQUIRED).max(APPLICATION.cohortId.max, C.TOO_LONG),
  partnerShareConsent: optBool(),
  updatesConsent: optBool(),
  ageConfirmed: isTrue(),
  consentGiven: isTrue(),
  consentTimestamp: stamp().optional(),
  status: fixed(APPLICATION.status),
  submittedAt: stamp(),
  // staff fields: on create only reviewedBy null and reviewNotes '' may be sent; reviewedAt never
  reviewedBy: z.null({ error: C.FIXED }).optional(),
  reviewNotes: z.literal('', { error: C.FIXED }).optional(),
  answers: answersKeys.optional(),
  formVersion: z.number({ error: typeError }).int(C.TYPE).min(APPLICATION.formVersion.min, C.TOO_SHORT).optional(),
});

// the id the rules require: {cohortId}_{uid}_{applyingAs, lower case, letters only, or 'participant'}
export const applyingSlug = (applyingAs) =>
  String(applyingAs || APPLICATION.defaultSlug)
    .toLowerCase()
    .replace(/[^a-z]/g, '');
export const applicationId = (cohortId, uid, applyingAs) => `${cohortId}_${uid}_${applyingSlug(applyingAs)}`;

// validateAnswers: each value a string of at most 8,000 characters, or a list of at most 20 strings of at most 200
const answerValue = z.union(
  [
    z.string().max(ANSWERS_MAP.MAX_TEXT, C.TOO_LONG),
    z.array(z.string({ error: C.TYPE }).max(ANSWERS_MAP.MAX_ITEM, C.TOO_LONG), { error: C.TYPE }).max(ANSWERS_MAP.MAX_ITEMS, C.TOO_MANY),
  ],
  { error: C.TYPE },
);
// v2.10 (red team B10): and all of them together at most ANSWERS_MAP.MAX_TOTAL characters
export const answersSize = (a) =>
  Object.values(a).reduce(
    (n, v) => n + (typeof v === 'string' ? v.length : Array.isArray(v) ? v.reduce((m, x) => m + String(x).length, 0) : 0),
    0,
  );
export const customAnswers = answersKeys
  .pipe(z.record(z.string(), answerValue))
  .refine((a) => answersSize(a) <= ANSWERS_MAP.MAX_TOTAL, C.TOO_LONG);

// formOk: { version >= 1, sections <= 30, questions <= 60, publishedAt, publishedBy }; entries are not checked there
export const publishedForm = strict({
  version: z.number({ error: typeError }).int(C.TYPE).min(PUBLISHED_FORM.version.min, C.TOO_SHORT),
  sections: z.array(z.unknown(), { error: typeError }).max(PUBLISHED_FORM.maxSections, C.TOO_MANY),
  questions: z.array(z.unknown(), { error: typeError }).max(PUBLISHED_FORM.maxQuestions, C.TOO_MANY),
  publishedAt: stamp().optional(),
  publishedBy: z.string({ error: typeError }).optional(),
});

// ---------- the page: any published form ----------

const SAFE_ID = re(PATTERNS.CUSTOM_QUESTION_ID);
const LINK = PATTERNS.APPLY_LINK;
// the questions saved as application fields; every other id must be q1 to q60 and goes under answers
const TEXT = [
  'name',
  'role_affiliation',
  'careerStage',
  'linkedinUrl',
  'location',
  'applyingAs',
  'trackInterest',
  'backgroundMatch',
  'whyNow',
  'priorWork',
  'proudOf',
  'referralSource',
  'nomineeName',
  'nomineeEmail',
];
const AGE = { id: 'ageConfirmed', type: 'checkbox', required: true, options: [] };

// apply.py useForm(): the same clean-up the page does before it draws a form
export function normaliseForm(raw, fallbackSections = []) {
  const f = raw && Array.isArray(raw.questions) && raw.questions.length ? raw : { sections: fallbackSections, questions: [] };
  const secs = (Array.isArray(f.sections) && f.sections.length ? f.sections : fallbackSections).map((s, i) => ({
    id: String(s?.id || `s${i}`),
    title: String(s?.title || `Step ${i + 1}`),
    description: String(s?.description || ''),
  }));
  if (!secs.length) secs.push({ id: 's0', title: 'Step 1', description: '' });
  const qs = f.questions
    .filter((q) => q && SAFE_ID.test(String(q.id || '')))
    .map((q) => ({
      id: String(q.id),
      section: secs.some((s) => s.id === q.section) ? String(q.section) : secs[0].id,
      type: PUBLISHED_FORM.questionTypes.includes(q.type) ? q.type : 'short',
      options: Array.isArray(q.options)
        ? q.options.map((o) => String(typeof o === 'string' ? o : o?.label || o?.value || '')).filter(Boolean)
        : [],
      required: q.required !== false,
      maxWords: +q.maxWords || null,
      maxChars: +q.maxChars || null,
      prefill: q.prefill || '',
    }));
  if (!qs.some((q) => q.id === 'ageConfirmed'))
    qs.push({ ...AGE, section: secs[secs.length - 1].id, maxWords: null, maxChars: null, prefill: '' });
  for (const q of qs) {
    if (q.id === 'ageConfirmed') {
      q.type = 'checkbox';
      q.required = true;
    }
    if (q.id === 'email') q.prefill = 'email';
  }
  return { version: Number.isInteger(f.version) ? f.version : 0, sections: secs, questions: qs };
}

// one question on the page (apply.py rule(), CORE, inputQ, longQ). maxWords is a soft limit there: it warns, never
// blocks, so it is not checked here. The email question is read only (from the account) and not checked.
export function questionSchema(q) {
  const req = q.required;
  const D = PUBLISHED_FORM.defaultMax;
  if (q.prefill === 'email') return z.any().optional();
  const min = APPLICATION.uiMin[q.id] || 0;
  if (q.id === 'linkedinUrl') return uiText({ max: q.maxChars || D.link, required: req, pattern: LINK, flags: 'i', patternCode: C.URL });
  switch (q.type) {
    case 'long':
      return uiText({ max: Math.min(q.maxChars || D.long, D.long), required: req, min });
    case 'email':
      return uiText({ max: q.maxChars || D.email, required: req, pattern: PATTERNS.LOOSE_EMAIL, patternCode: C.EMAIL });
    case 'link':
      return uiText({ max: q.maxChars || D.link, required: req, pattern: LINK, flags: 'i', patternCode: C.URL });
    case 'checkbox':
      return uiCheck(req);
    case 'multi': {
      let a = z.array(q.options.length ? z.enum(q.options, { error: C.ENUM }) : z.string(), { error: typeError });
      if (req) a = a.min(1, C.REQUIRED);
      return req ? a : a.optional();
    }
    case 'single':
    case 'select': {
      const one = q.options.length
        ? z.enum(q.options, { error: (i) => (i.input === undefined || i.input === '' ? C.REQUIRED : C.ENUM) })
        : uiText({ required: true });
      return req ? one : z.union([z.literal(''), one]).optional();
    }
    default:
      return uiText({ max: q.maxChars || D.short, required: req, min });
  }
}

const toLink = (v) => (!v || /^https?:\/\//i.test(v) ? v : `https://${v}`);
const yes = (q, v) => (q.type === 'checkbox' ? !!v : Array.isArray(v) ? v.length > 0 : !!v && (v === q.options[0] || /^yes/i.test(v)));
const isEmpty = (v) => (Array.isArray(v) ? !v.length : !v);

// schemaFromForm(cohort.form, defaultSections): { form, steps, stepKeys, formSchema, toDoc, softWords }
// toDoc(values, ctx) builds the document firebase-apply.js SUBMIT.submit() writes, from the page's values
// (apply.py collect()), with ctx { uid, email, cohortId, now }.
export function schemaFromForm(raw, fallbackSections = []) {
  const form = normaliseForm(raw, fallbackSections);
  const bySection = form.sections.map((s) => form.questions.filter((q) => q.section === s.id));
  const field = Object.fromEntries(form.questions.map((q) => [q.id, questionSchema(q)]));
  const steps = bySection.map((qs) => z.object(Object.fromEntries(qs.map((q) => [q.id, field[q.id]]))));
  const softWords = Object.fromEntries(
    form.questions.filter((q) => q.type === 'long').map((q) => [q.id, q.maxWords || PUBLISHED_FORM.defaultWords]),
  );

  function toDoc(values = {}, { uid, email = '', cohortId, now = new Date() } = {}) {
    const val = (id) => (typeof values[id] === 'string' ? values[id].trim() : values[id]);
    const out = { email, ageConfirmed: true };
    const answers = {};
    for (const q of form.questions) {
      const v = val(q.id);
      if (q.id === 'email' || q.id === 'ageConfirmed') continue;
      if (q.id === 'partnerShareConsent' || q.id === 'updatesConsent') {
        out[q.id] = yes(q, v);
        continue;
      }
      if (TEXT.includes(q.id)) {
        const s = Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v;
        out[q.id] = q.type === 'link' || q.id === 'linkedinUrl' ? toLink(s) : s;
        continue;
      }
      if (ANSWER_ID.test(q.id)) {
        if (isEmpty(v) && q.type !== 'checkbox') continue;
        answers[q.id] =
          q.type === 'multi'
            ? v.map((x) => x.slice(0, ANSWERS_MAP.MAX_ITEM))
            : q.type === 'checkbox'
              ? v
                ? 'Yes'
                : 'No'
              : q.type === 'link'
                ? toLink(v)
                : v;
      }
    }
    out.nomineeNameEmail = [out.nomineeName, out.nomineeEmail].filter(Boolean).join(', ');
    if (Object.keys(answers).length) out.answers = answers;
    if (form.version >= 1) out.formVersion = form.version;

    // firebase-apply.js submit(): known fields trimmed to their limits, ticks as booleans, custom answers capped
    const d = {};
    for (const [k, max] of Object.entries(APPLICATION.strings)) {
      if (k in out && k !== 'reviewNotes')
        d[k] = String(out[k] ?? '')
          .trim()
          .slice(0, max);
    }
    for (const k of APPLICATION.bools) if (k in out) d[k] = !!out[k];
    const extra = {};
    for (const [k, v] of Object.entries(out.answers || {})) {
      if (!ANSWER_ID.test(k)) continue;
      extra[k] = Array.isArray(v)
        ? v.slice(0, ANSWERS_MAP.MAX_ITEMS).map((x) => String(x).slice(0, ANSWERS_MAP.MAX_ITEM))
        : String(v ?? '')
            .trim()
            .slice(0, ANSWERS_MAP.MAX_TEXT);
    }
    if (Object.keys(extra).length) d.answers = extra;
    if (Number.isInteger(out.formVersion) && out.formVersion >= 1) d.formVersion = out.formVersion;
    Object.assign(d, {
      email: String(email || d.email || '').slice(0, APPLICATION.strings.email),
      ageConfirmed: true,
      userId: uid,
      cohortId,
      status: APPLICATION.status,
      submittedAt: now,
      consentGiven: true,
      consentTimestamp: now,
    });
    return d;
  }

  return {
    form,
    steps,
    stepKeys: bySection.map((qs) => qs.map((q) => q.id)),
    formSchema: z.object(field),
    toDoc,
    softWords,
    overSoftWords: (id, text) => countWords(text) > (softWords[id] || Number.POSITIVE_INFINITY),
  };
}
