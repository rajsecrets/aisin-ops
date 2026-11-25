// users/{uid}: sign up (auth.py, firebase-auth.js signUp and saveProfile) and account settings (account.py,
// firebase-account.js saveProfile and setEmailOptOut).
//
//   userDoc          the stored document, as firestore.rules userShapeOk and termsOk check it (create and update)
//   userCreateDoc    userDoc plus what the create rule adds: createdAt, journeyStep 1, no role, no reminder fields
//   signUpStep1      name, email, password, terms (the password's leaked-password check stays an async call outside Zod)
//   interestsStep    step 2: what brings you here
//   cityStep         step 3: the city (2 to 80 characters) and its hub
//   accountEdit      the account page's edit dialog
//   toDoc helpers    signUpDoc, profileDoc, optOutDoc: what the pages write
//
// What only the rules can check: the document is the caller's own, email equals the token's email, the times equal
// the server time, and an update never changes role, createdAt or the terms fields (USER.frozen).

import { z } from 'zod';
import { PASSWORD, PATTERNS, USER } from './limits.js';
import { CODES as C } from './messages.js';
import { isPlainMap, isTrue, optBool, optStr, re, stamp, strict, typeError, uiEmail, uiName, uiText } from './primitives.js';

const hubOrNone = z.union([z.literal(''), z.enum(USER.hubs)], { error: C.ENUM });
const interests = z.array(z.enum(USER.interests.values, { error: C.ENUM }), { error: typeError }).max(USER.interests.max, C.TOO_MANY);

const shape = {
  name: optStr(USER.name.max),
  email: optStr(USER.email.max),
  interests: interests.optional(),
  city: z.string({ error: typeError }).min(USER.city.min, C.TOO_SHORT).max(USER.city.max, C.TOO_LONG).optional(),
  hub: hubOrNone.optional(),
  journeyStep: z
    .number({ error: typeError })
    .int(C.TYPE)
    .min(USER.journeyStep.min, C.TOO_SHORT)
    .max(USER.journeyStep.max, C.TOO_LONG)
    .optional(),
  createdAt: stamp().optional(),
  updatedAt: stamp().optional(),
  applicationIds: z.array(z.unknown(), { error: typeError }).max(USER.applicationIds.max, C.TOO_MANY).optional(),
  role: z.unknown().optional(), // allowed on old documents only; no page writes it
  termsAcceptedAt: z.unknown().optional(),
  termsVersion: z.string({ error: typeError }).regex(re(PATTERNS.TERMS_VERSION), C.PATTERN).optional(),
  emailOptOut: optBool(),
  emailOptOutAt: stamp().optional(),
  lastReminderAt: stamp().optional(),
  remindersSent: z.custom(isPlainMap, { error: C.TYPE }).optional(),
  // v2.9 the started marker (limits.js USER.applyStarted): only an update sets it, so userCreateDoc refuses it
  applyStarted: strict({
    cohort: z.string({ error: typeError }).regex(re(USER.applyStarted.cohort), C.PATTERN),
    at: stamp(),
    step: z
      .number({ error: typeError })
      .int(C.TYPE)
      .min(USER.applyStarted.step.min, C.TOO_SHORT)
      .max(USER.applyStarted.step.max, C.TOO_LONG),
    updatedAt: stamp(),
  }).optional(),
};

// termsOk: termsAcceptedAt and termsVersion come together or not at all
const termsTogether = (d, ctx) => {
  if ('termsAcceptedAt' in d !== 'termsVersion' in d) {
    ctx.addIssue({ code: 'custom', message: C.REQUIRED, path: ['termsAcceptedAt' in d ? 'termsVersion' : 'termsAcceptedAt'] });
  }
};

export const userDoc = strict(shape).superRefine(termsTogether);

export const userCreateDoc = strict({
  ...shape,
  createdAt: stamp(),
  journeyStep: z.literal(USER.journeyStep.onCreate, { error: C.FIXED }),
  termsAcceptedAt: stamp().optional(),
})
  .superRefine(termsTogether)
  .superRefine((d, ctx) => {
    for (const k of ['role', 'applyStarted', ...USER.serverOnly]) {
      if (k in d) ctx.addIssue({ code: 'custom', message: C.UNKNOWN_KEY, path: [k] });
    }
  });

// ---------- the pages ----------

// auth.py COMMON: common passwords and keyboard runs (limits.js PASSWORD.common; a static test keeps it equal to the page's)
export const COMMON_PASSWORDS = PASSWORD.common;

// auth.py pwCheck(): { len, common, me }
export function passwordCheck(pw, name = '', email = '') {
  const low = String(pw).toLowerCase();
  const parts = [...String(name).trim().toLowerCase().split(/\s+/), String(email).trim().toLowerCase().split('@')[0]].filter(
    (x) => x && x.length >= PASSWORD.nameParts,
  );
  const len = pw.length >= PASSWORD.min && pw.length <= PASSWORD.max;
  const pattern = /^(.)\1+$/.test(pw) || (/0123|1234|2345|3456|4567|5678|6789|abcd|bcde|qwer|asdf/i.test(pw) && pw.length < 16);
  const common = !COMMON_PASSWORDS.some((c) => low.replace(/[^a-z0-9]/g, '').includes(c)) && !pattern;
  const me = !parts.some((x) => low.includes(x));
  return { len, common, me };
}

export const signUpStep1 = z
  .object({
    name: uiName(USER.name.max),
    email: uiEmail(USER.email.max),
    password: z.string({ error: typeError }).min(1, C.REQUIRED).min(PASSWORD.min, C.TOO_SHORT).max(PASSWORD.max, C.TOO_LONG),
    terms: isTrue(),
  })
  .superRefine((v, ctx) => {
    if (typeof v.password !== 'string' || !v.password) return;
    const r = passwordCheck(v.password, v.name, v.email);
    if (r.len && !r.me) ctx.addIssue({ code: 'custom', message: C.PASSWORD_ME, path: ['password'] });
    else if (r.len && !r.common) ctx.addIssue({ code: 'custom', message: C.PASSWORD_COMMON, path: ['password'] });
  });

export const interestsStep = z.object({ interests: interests.optional() });

// the city as the picker gives it: what the person chose, 2 to 80 characters, and its hub ('' when none)
export const cityStep = z.object({
  city: z.string({ error: typeError }).min(1, C.REQUIRED).min(USER.city.min, C.TOO_SHORT).max(USER.city.max, C.TOO_LONG),
  hub: hubOrNone.optional(),
});

export const accountEdit = z.object({
  name: uiName(USER.name.max),
  email: uiText({ required: true, pattern: PATTERNS.LOOSE_EMAIL, patternCode: C.EMAIL }),
  interests: interests.optional(),
  city: z.string({ error: typeError }).optional(),
  hub: hubOrNone.optional(),
});

export const signUpSteps = [signUpStep1, interestsStep, cityStep];

// firebase-auth.js signUp(): the first write, made only when the terms box was ticked
export function signUpDoc({ name = '' } = {}, { email = '', now = new Date(), termsVersion } = {}) {
  return {
    name: String(name).trim().slice(0, USER.name.max),
    email,
    journeyStep: USER.journeyStep.onCreate,
    createdAt: now,
    updatedAt: now,
    termsAcceptedAt: now,
    termsVersion,
  };
}

// firebase-auth.js saveProfile() (sign-up steps 2 and 3, and the account edit dialog after updateProfile)
export function profileDoc(
  { interests: picked = [], city = '', hub = '' } = {},
  { displayName = '', email = '', exists = true, now = new Date(), termsPending = false, termsVersion } = {},
) {
  const d = {
    name: String(displayName || '').slice(0, USER.name.max),
    email,
    interests: [...new Set(picked)].slice(0, USER.interests.max),
    city: String(city).slice(0, USER.city.max),
    hub: USER.hubs.includes(hub) ? hub : '',
    updatedAt: now,
  };
  if (!exists) {
    Object.assign(d, { createdAt: now, journeyStep: USER.journeyStep.onCreate });
    if (termsPending) Object.assign(d, { termsAcceptedAt: now, termsVersion });
  }
  return d;
}

// firebase-account.js setEmailOptOut(): the reminder switch
export function optOutDoc(off, { displayName = '', email = '', exists = true, now = new Date() } = {}) {
  const d = { emailOptOut: !!off, emailOptOutAt: now, updatedAt: now };
  if (!exists)
    Object.assign(d, {
      name: String(displayName || '').slice(0, USER.name.max),
      email,
      createdAt: now,
      journeyStep: USER.journeyStep.onCreate,
    });
  return d;
}
