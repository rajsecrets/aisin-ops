// One recipe for the public forms (forms.py and hiring.py): the step schemas a page checks on Continue and Send, the
// whole-form schema, and toDoc(), which turns the page's values into the submissions/{id} document the rules check.
//
// Values, as a page reads them: { name, email, privacy, updates, <answer key>: ... } where
//   text, url, tel, area, select, tiles, list, hidden   a string (the pages trim it)
//   multi                                              an array of the ticked option values
//   check                                              true or false
// The page shows the message code of the first issue on each field (messages.js), in its own words.

import { z } from 'zod';
import { ANSWERS, HAS_UPDATES, JOIN_HUBS, PATTERNS, SUBMISSION } from '../limits.js';
import { CODES as C } from '../messages.js';
import { oneOf, uiCheck, uiEmail, uiMulti, uiName, uiText } from '../primitives.js';

// the schema of one answer on the page, from its limits.js spec. required overrides the spec (volunteer roles).
export function uiAnswer(spec, required = spec.required) {
  switch (spec.ui) {
    case 'multi':
      return uiMulti({ max: spec.max, required });
    case 'check':
      return uiCheck(spec.kind === 'true');
    case 'url':
      return uiText({ max: spec.max, required, pattern: PATTERNS.HTTPS_URL, patternCode: C.URL });
    case 'tel':
      return uiText({ max: spec.max, required, pattern: PATTERNS.TEL, patternCode: C.TEL });
    default:
      if (spec.kind === 'hub') return oneOf(JOIN_HUBS);
      return uiText({ max: spec.max ?? spec.uiMax, required, words: spec.words });
  }
}

// the fields every public form shares
export const common = (type) => ({
  name: uiName(SUBMISSION.name.max),
  email: uiEmail(SUBMISSION.email.max),
  privacy: uiCheck(true),
  ...(HAS_UPDATES.includes(type) ? { updates: uiCheck(false) } : {}),
});

// values -> submissions/{id}, the shape firebase-forms.js FORMS.submit() writes (and forms.py, hiring.py collect()).
// ctx: { now: serverTimestamp() or a Date, ref, page, uid, hub }. Text is trimmed and empty answers are left out;
// a tick group becomes one line joined with ', '; a checkbox answer is sent as true or false. Nothing is cut: the
// step schemas refuse text over its limit, and so do the rules.
export function toSubmission(type, values = {}, { now = new Date(), ref, page, uid, hub } = {}) {
  const answers = {};
  for (const k of Object.keys(ANSWERS[type])) {
    let v = k === 'hub' && hub ? hub : values[k];
    if (Array.isArray(v)) v = v.join(', ');
    if (typeof v === 'boolean') answers[k] = v;
    else if (typeof v === 'string' && v.trim()) answers[k] = v.trim();
  }
  const d = {
    type,
    status: SUBMISSION.status,
    name: String(values.name ?? '').trim(),
    email: String(values.email ?? '').trim(),
    answers,
    consents: { privacy: values.privacy === true, updates: values.updates === true, at: now },
    createdAt: now,
  };
  if (typeof ref === 'string' && ref) d.ref = ref;
  if (typeof page === 'string' && page) d.page = page.slice(0, SUBMISSION.page.max);
  if (typeof uid === 'string' && uid) d.uid = uid;
  return d;
}

// steps: [[key, ...], ...] in page order; fields: { key: schema } for every key in the steps
export function makeForm(type, steps, fields) {
  const stepSchemas = steps.map((keys) => z.object(Object.fromEntries(keys.map((k) => [k, fields[k]]))));
  const formSchema = z.object(fields);
  return {
    type,
    steps: stepSchemas,
    stepKeys: steps,
    formSchema,
    toDoc: (values, ctx) => toSubmission(type, values, ctx),
  };
}

// a form whose answers all follow their limits.js spec
export function standardForm(type, steps) {
  const fields = { ...common(type) };
  for (const [k, spec] of Object.entries(ANSWERS[type])) fields[k] = uiAnswer(spec);
  const all = steps.flat();
  const missing = Object.keys(fields).filter((k) => !all.includes(k));
  if (missing.length) throw new Error(`${type}: no step for ${missing.join(', ')}`);
  return makeForm(type, steps, fields);
}
