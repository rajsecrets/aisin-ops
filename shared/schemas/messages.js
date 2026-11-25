// Message codes: the only text the schemas carry. Every Zod issue's message is one of these codes; the page maps
// (field, code) to its own sentence, in English or Hindi, from its own strings. So Zod never holds a word of copy,
// and the Hindi parity check covers every message a person can see.
//
//   const r = schema.safeParse(values);
//   if (!r.success) for (const i of r.error.issues) show(i.path.join('.'), i.message);   // i.message is a code below

export const CODES = {
  REQUIRED: 'required', // missing, empty, or only spaces
  TYPE: 'type', // the wrong kind of value (a number where text belongs)
  TOO_LONG: 'too_long', // over the character limit (limits.js max)
  TOO_SHORT: 'too_short', // under the page's minimum (limits.js min, uiMin)
  WORDS_OVER: 'words_over', // over the page's word limit (limits.js words)
  EMAIL: 'email', // not an email address (PATTERNS.EMAIL or LOOSE_EMAIL)
  URL: 'url', // not a full https link (PATTERNS.HTTPS_URL, or APPLY_LINK on the apply page)
  TEL: 'tel', // not a phone number (PATTERNS.TEL)
  PATTERN: 'pattern', // any other pattern (ids, references, terms version)
  ENUM: 'enum', // not one of the allowed values (hubs, roles, interests)
  MUST_TICK: 'must_tick', // a box that must be ticked (privacy, listOk, ageConfirmed)
  UNKNOWN_KEY: 'unknown_key', // a key the rules do not allow
  TOO_MANY: 'too_many', // a list or map over its size
  FIXED: 'fixed', // a value the rules fix (status 'new', journeyStep 1)
  STAMP: 'stamp', // not a server time
  ROLE_REQUIRED: 'role_required', // an answer the chosen volunteer role requires
  PASSWORD_COMMON: 'password_common', // a common or patterned password (sign up)
  PASSWORD_ME: 'password_me', // the password holds part of the name or email (sign up)
};

export const ALL_CODES = Object.values(CODES);
