// Test data made from shared/schemas/limits.js: page values and stored documents at the limits, for the drift tests
// (firebase/test/schemas.rules.test.mjs on the emulator, firebase/functions/test/drift.test.js without one).
// Imports the copy in firebase/functions/shared (tools/bundle-shared.mjs), so Zod resolves from firebase/functions.

import * as S from '../functions/shared/schemas/index.js';

export { S };

// a value of exactly n characters of the right kind for a stored answer
export function docValue(spec, n) {
  if (spec.kind === 'url') return `https://x.in/${'a'.repeat(Math.max(1, n - 13))}`;
  if (spec.kind === 'tel') return `+${'9'.repeat(n - 1)}`;
  return 'x'.repeat(n);
}

// an email address of exactly n characters that matches PATTERNS.EMAIL
export const emailOf = (n) => `${'e'.repeat(n - '@example.in'.length)}@example.in`;

// page values with every field of a public form at its limit (one word each, so word limits hold)
export function maxValues(form) {
  const type = form.type;
  const specs = S.ANSWERS[type];
  const v = { name: 'N'.repeat(S.SUBMISSION.name.max), email: emailOf(S.SUBMISSION.email.max), privacy: true };
  if (S.HAS_UPDATES.includes(type)) v.updates = true;
  for (const k of form.stepKeys.flat()) {
    if (k in v || ['name', 'email', 'privacy', 'updates'].includes(k)) continue;
    const spec = specs[k];
    if (type === 'volunteer' && k === 'role') v.role = form.slug === 'open' ? S.VOLUNTEER.openRole : form.slug;
    else if (spec.kind === 'hub') v.hub = S.JOIN_HUBS[0];
    else if (spec.ui === 'multi') v[k] = ['m'.repeat(spec.max)];
    else if (spec.ui === 'check') v[k] = true;
    else v[k] = docValue(spec, spec.max);
  }
  return v;
}

// every public form page: the seven forms.py forms, the six role pages and the open form
const PAGES = { advising: '/career-advising', project: '/projects-and-tools', org: '/add-organisation', contact: '/contact', 'hub-join': '/hubs/ais-nita', 'group-docs': '/run-a-group', 'uni-group': '/university-groups' };
export const FORM_PAGES = [
  ...Object.entries(S.FORMS)
    .filter(([t]) => t !== 'volunteer')
    .map(([type, form]) => ({ name: type, form, page: PAGES[type] })),
  ...Object.entries(S.volunteerForms).map(([slug, form]) => ({ name: `volunteer ${slug}`, form, page: form.page })),
];

// the stored document a page would write with every field at its limit
export function maxDoc({ form, page }, now) {
  return form.toDoc(maxValues(form), { now, page, ref: `${S.PREFIX[form.type]}-4K7Q` });
}

// the answers this page's document must carry (the rules' required set, with the volunteer role rules)
export function requiredAnswers({ form }) {
  const specs = S.ANSWERS[form.type];
  const req = Object.keys(specs).filter((k) => specs[k].required);
  if (form.type !== 'volunteer') return req;
  const open = form.slug === 'open';
  if (open || !S.VOLUNTEER.linkOptional.includes(form.slug)) req.push('link');
  if (!open) req.push(...S.VOLUNTEER.roleRequired[form.slug]);
  return [...new Set(req)];
}

// page values for the built-in apply form at the limits (DEFAULT_FORM from the built apply page)
export function applyValues(form) {
  const v = {};
  for (const q of form.questions) {
    if (q.prefill === 'email') continue;
    if (q.type === 'checkbox') v[q.id] = true;
    else if (q.type === 'multi') v[q.id] = q.options.slice(0, 1);
    else if (['single', 'select'].includes(q.type) && q.options.length) v[q.id] = q.options[0];
    else if (q.type === 'link') v[q.id] = 'linkedin.com/in/p';
    else if (q.type === 'email') v[q.id] = 'nominee@example.in';
    else v[q.id] = 'w'.repeat(40);
  }
  return v;
}
