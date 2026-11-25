// Drift checks: the shared Zod schemas (shared/schemas, copied here by tools/bundle-shared.mjs) run once more on every
// new submission and application, after the rules have accepted it.
//
// The rules are the enforcement. These checks only look: a document the rules let in is never refused, changed or
// held back here. A failure means the rules and the schemas disagree (or a document came from an old page), so it is
// logged as 'schema drift' with the field paths and message codes, never the values (they are personal data).
// Loaded with import() from the two triggers in index.js, so Zod is only parsed where it is used.

import { applicationDoc, customAnswers, issuesOf, submissionDoc } from '../shared/schemas/index.js';

const MAX_ISSUES = 20;
const short = (r) => ({ ok: r.ok, issues: r.issues.slice(0, MAX_ISSUES), more: Math.max(0, r.issues.length - MAX_ISSUES) });

// submissions/{id} as created -> { ok, issues: [{ path, code }], more }
export const checkSubmission = (doc) => short(issuesOf(submissionDoc, doc));

// applications/{id} as created: the shape the rules check (applicationDoc), then the answer values the rules cannot
// check (customAnswers, the same limits answers.js trims to) -> { ok, issues, more }
export function checkApplication(doc) {
  const shape = issuesOf(applicationDoc, doc);
  const values = doc && doc.answers !== undefined ? issuesOf(customAnswers, doc.answers) : { ok: true, issues: [] };
  const all = [...shape.issues, ...values.issues.map((i) => ({ path: `answers.${i.path}`.replace(/\.$/, ''), code: i.code }))];
  // the keys check runs in both schemas: report each (path, code) once
  const issues = all.filter((i, n) => all.findIndex((j) => j.path === i.path && j.code === i.code) === n);
  return short({ ok: !issues.length, issues });
}

// what index.js logs: nothing when the document matches, a warning when it does not
export function logDrift(logger, what, id, r) {
  if (r.ok) return false;
  logger.warn('schema drift', { what, id, issues: r.issues, more: r.more });
  return true;
}
