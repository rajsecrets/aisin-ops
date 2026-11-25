// submissions/{id}: the stored document, exactly as firestore.rules subCreateOk, subAnswersOk and volunteerOk check it
// on create. Strict everywhere: a key the rules do not allow fails with unknown_key.
//
// What only the rules can check, and these schemas leave out: createdAt and consents.at equal the server time
// (here: any time or the serverTimestamp() sentinel), uid equals the signed-in caller, and the document id
// (PATTERNS.SUBMISSION_ID, checked by submissionId() below, not by the document schema).

import { z } from 'zod';
import { ANSWERS, JOIN_HUBS, PATTERNS, PREFIX, SUBMISSION, SUBMISSION_TYPES, VOLUNTEER } from './limits.js';
import { CODES as C } from './messages.js';
import { fixed, isTrue, oneOf, optBool, optStr, optUrl, re, reqStr, reqUrl, stamp, strict, typeError } from './primitives.js';

// one answer's stored value, from its limits.js spec
export function answerDoc(spec) {
  switch (spec.kind) {
    case 'url':
      return spec.required ? reqUrl(spec.max) : optUrl(spec.max);
    case 'tel': {
      const s = reqStr(spec.max).regex(re(PATTERNS.TEL), C.TEL);
      return spec.required ? s : s.optional();
    }
    case 'bool':
      return spec.required ? z.boolean({ error: typeError }) : optBool();
    case 'true':
      return isTrue();
    case 'hub':
      return oneOf(JOIN_HUBS);
    default:
      return spec.required ? reqStr(spec.max) : optStr(spec.max);
  }
}

// answers per type: { advising: strict({...}), ... }
export const answersDoc = Object.fromEntries(
  Object.entries(ANSWERS).map(([type, fields]) => [
    type,
    strict(Object.fromEntries(Object.entries(fields).map(([k, spec]) => [k, answerDoc(spec)]))),
  ]),
);

const openPage = re(PATTERNS.HIRING_OPEN_PAGE);
const present = (a, k) => typeof a[k] === 'string' && a[k].length >= 1;

// volunteerOk: which page it came from decides the role's allowed values and its required answers
function volunteerCheck(d, ctx) {
  const a = d.answers;
  if (!a || typeof a !== 'object') return;
  const open = typeof d.page === 'string' && openPage.test(d.page);
  const r = typeof a.role === 'string' ? a.role : '';
  const known = VOLUNTEER.roles.includes(r);
  if (!(known || (open && r === VOLUNTEER.openRole))) ctx.addIssue({ code: 'custom', message: C.ENUM, path: ['answers', 'role'] });
  if ((open || !VOLUNTEER.linkOptional.includes(r)) && !present(a, 'link')) {
    ctx.addIssue({ code: 'custom', message: C.REQUIRED, path: ['answers', 'link'] });
  }
  if (!open && known) {
    for (const k of VOLUNTEER.roleRequired[r]) {
      if (!present(a, k)) ctx.addIssue({ code: 'custom', message: C.ROLE_REQUIRED, path: ['answers', k] });
    }
  }
}

// the envelope every type shares, with this type's answers and reference prefix
function docFor(type) {
  const shape = {
    type: z.literal(type),
    status: fixed(SUBMISSION.status),
    name: z.string({ error: typeError }).min(SUBMISSION.name.min, C.REQUIRED).max(SUBMISSION.name.max, C.TOO_LONG),
    email: z
      .string({ error: typeError })
      .max(SUBMISSION.email.max, C.TOO_LONG)
      .regex(re(PATTERNS.EMAIL), C.EMAIL)
      .regex(re(PATTERNS.EMAIL_CHARS), C.EMAIL), // v2.10 (red team B1): no comments, nothing invisible
    answers: answersDoc[type],
    consents: strict({ privacy: isTrue(), updates: optBool(), at: stamp() }),
    page: optStr(SUBMISSION.page.max),
    ref: z
      .string({ error: typeError })
      .regex(re(`^${PREFIX[type]}${PATTERNS.REF_TAIL}`), C.PATTERN)
      .optional(),
    uid: z.string({ error: typeError }).min(1, C.REQUIRED).optional(),
    createdAt: stamp(),
  };
  const s = strict(shape);
  return type === 'volunteer' ? s.superRefine(volunteerCheck) : s;
}

export const submissionDocs = Object.fromEntries(SUBMISSION_TYPES.map((t) => [t, docFor(t)]));

// submissionDoc: any one of the eight types, picked by its type field
export const submissionDoc = z.discriminatedUnion(
  'type',
  SUBMISSION_TYPES.map((t) => submissionDocs[t]),
  { error: (iss) => (iss.input === undefined ? C.REQUIRED : iss.code === 'invalid_union' ? C.ENUM : C.TYPE) },
);

export const submissionId = (id) => typeof id === 'string' && re(PATTERNS.SUBMISSION_ID).test(id);
