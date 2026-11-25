// shared/schemas: one Zod schema per form, written once, used by the Cloud Functions (a copy in
// firebase/functions/shared/, made by tools/bundle-shared.mjs) and, later, by the pages. Plain ESM, no build step.
//
//   limits.js      every number, list and pattern (pure data; the rules drift tests read it)
//   messages.js    the message codes (the only text here; the pages hold the words)
//   primitives.js  the building blocks
//   submission.js  submissionDoc (submissions/{id}, strict, = the rules)
//   application.js applicationDoc, customAnswers, publishedForm, schemaFromForm()
//   profile.js     userDoc, userCreateDoc, the sign-up steps and the account edit dialog
//   forms/*.js     the public forms: steps, formSchema and toDoc() per form
//   cohort-limits.js, cohort.js   the cohort system v2 (2.11): cohort config, members, groups, sessions, requests,
//                  events and the operator grant (firebase/test/cohort-limits.test.mjs checks the rules both ways)

export {
  answersSize,
  applicationDoc,
  applicationId,
  applyingSlug,
  customAnswers,
  normaliseForm,
  publishedForm,
  schemaFromForm,
} from './application.js';
export {
  availabilityDoc,
  checkInDoc,
  cohortConfig,
  cohortSystem,
  eventDoc,
  groupDoc,
  memberDoc,
  memberId,
  memberSelfUpdate,
  operatorDoc,
  powersDoc,
  powersIn,
  requestDoc,
  sessionDoc,
  settingsDoc,
  trackDoc,
} from './cohort.js';
export * from './cohort-limits.js';
export { advising } from './forms/advising.js';
export { toSubmission } from './forms/build.js';
export { contact } from './forms/contact.js';
export { groupDocs } from './forms/group-docs.js';
export { hubJoin } from './forms/hub-join.js';
export { org } from './forms/org.js';
export { project } from './forms/project.js';
export { uniGroup } from './forms/uni-group.js';
export { volunteerForm, volunteerForms } from './forms/volunteer.js';
export { ROLE_QUESTIONS } from './forms/volunteer-roles.js';
export * from './limits.js';
export { ALL_CODES, CODES } from './messages.js';
export {
  accountEdit,
  COMMON_PASSWORDS,
  cityStep,
  interestsStep,
  optOutDoc,
  passwordCheck,
  profileDoc,
  signUpDoc,
  signUpStep1,
  signUpSteps,
  userCreateDoc,
  userDoc,
} from './profile.js';
export { answersDoc, submissionDoc, submissionDocs, submissionId } from './submission.js';

import { advising } from './forms/advising.js';
import { contact } from './forms/contact.js';
import { groupDocs } from './forms/group-docs.js';
import { hubJoin } from './forms/hub-join.js';
import { org } from './forms/org.js';
import { project } from './forms/project.js';
import { uniGroup } from './forms/uni-group.js';
import { volunteerForms } from './forms/volunteer.js';

// the public forms by submission type (volunteer: the open form; volunteerForms has every role page)
export const FORMS = {
  advising,
  project,
  org,
  contact,
  'hub-join': hubJoin,
  'group-docs': groupDocs,
  'uni-group': uniGroup,
  volunteer: volunteerForms.open,
};

// for the functions: { ok, issues: [{ path, code }] }, never the values (they are personal data)
export function issuesOf(schema, value) {
  const r = schema.safeParse(value);
  return r.success
    ? { ok: true, issues: [] }
    : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.message })) };
}
