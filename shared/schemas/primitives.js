// The building blocks of every schema, made from limits.js. Two families:
//   doc*   the stored document, exactly as firestore.rules checks it (no trimming, no word counts)
//   ui*    what a page checks before it sends (trimmed values, word limits, the page's own patterns)
// Every message is a code from messages.js.

import { z } from 'zod';
import { PATTERNS } from './limits.js';
import { CODES as C } from './messages.js';

export const re = (source, flags) => new RegExp(source, flags);

// a missing key reads as required, anything else of the wrong kind as type
export const typeError = (iss) => (iss.input === undefined ? C.REQUIRED : C.TYPE);
const objectError = (iss) => (iss.code === 'unrecognized_keys' ? C.UNKNOWN_KEY : iss.input === undefined ? C.REQUIRED : C.TYPE);

// a map with only these keys (the rules' keys().hasOnly())
export const strict = (shape) => z.strictObject(shape, { error: objectError });

// a server time: a Firestore Timestamp (read back), a Date, or the serverTimestamp() sentinel (about to be written).
// The rules check == request.time, which only the server knows; here it is enough that it is a time or the sentinel.
export const isStamp = (v) =>
  v instanceof Date ||
  (v !== null && typeof v === 'object' && !Array.isArray(v) && (typeof v.toMillis === 'function' || typeof v.isEqual === 'function'));
export const stamp = () => z.custom(isStamp, { error: C.STAMP });

export const isPlainMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

// ---------- doc: the rules' own helpers ----------

// optStr(d, k, max): absent, or a string of at most max characters (empty allowed)
export const docStr = (max) => z.string({ error: typeError }).max(max, C.TOO_LONG);
export const optStr = (max) => docStr(max).optional();
// reqStr(d, k, max): present, a string of 1 to max characters
export const reqStr = (max) => docStr(max).min(1, C.REQUIRED);
// reqUrl and optUrl: a reqStr that matches urlRe(); optUrl is absent or such a link (an empty string fails)
export const reqUrl = (max) => reqStr(max).regex(re(PATTERNS.HTTPS_URL), C.URL);
export const optUrl = (max) => reqUrl(max).optional();
export const optBool = () => z.boolean({ error: typeError }).optional();
export const isTrue = () => z.literal(true, { error: C.MUST_TICK });
export const fixed = (v) => z.literal(v, { error: C.FIXED });
export const oneOf = (values) => z.enum(values, { error: C.ENUM });

// ---------- ui: what the pages check (values as the page reads them: text trimmed, ticks as arrays) ----------

// a bullet marker at a line start ("- ", "* ", "• ", src/static/bullets.js) is not a word, as on the pages
export const countWords = (s) =>
  (
    String(s ?? '')
      .replace(/^[ \t]*[-*\u2022](?=[ \t]|$)/gm, '')
      .trim()
      .match(/\S+/g) || []
  ).length;

// one text answer: required, the character limit (after trimming, as the pages measure), an optional word limit,
// an optional minimum, and an optional pattern with its code
export function uiText({ max, required = false, words = 0, min = 0, pattern = null, patternCode = C.PATTERN, flags } = {}) {
  let s = z.string({ error: typeError }).trim();
  if (required) s = s.min(1, C.REQUIRED);
  if (pattern) {
    const r = re(pattern, flags);
    s = s.refine((v) => v === '' || r.test(v), patternCode);
  }
  if (words) s = s.refine((v) => countWords(v) <= words, C.WORDS_OVER);
  if (min) s = s.refine((v) => v === '' || v.length >= min, C.TOO_SHORT);
  if (max) s = s.max(max, C.TOO_LONG);
  return required ? s : s.optional();
}

// a group of ticks (multi): an array of option values, sent as one line joined with ', ' that must fit max
export function uiMulti({ max, required = false } = {}) {
  let a = z.array(z.string({ error: typeError }), { error: typeError });
  if (required) a = a.min(1, C.REQUIRED);
  if (max) a = a.refine((v) => v.join(', ').length <= max, C.TOO_LONG);
  return required ? a : a.optional();
}

export const uiCheck = (required = false) => (required ? isTrue() : z.boolean({ error: typeError }).optional());

// the name and email every public form asks for
export const uiName = (max) => uiText({ max, required: true });
export const uiEmail = (max, pattern = PATTERNS.EMAIL) => uiText({ max, required: true, pattern, patternCode: C.EMAIL });

// trims, and drops empty answers (the pages send only what was filled in)
export const clean = (v) => (typeof v === 'string' ? v.trim() : v);
