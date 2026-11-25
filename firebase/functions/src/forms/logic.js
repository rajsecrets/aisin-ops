// AISIN Forms: the pure rules both sides run (ENGINEERING-DOCS-FORMS.md 2.2 and 5.2). No imports, no clock, no I/O,
// so node --test covers it and the browser imports this same file (web/src/astro/forms/*.client.js) for speed. The
// server (forms.js) is the one that decides.
//
//   LIMITS, TYPES, HAS_OPTS, ANSWER_ID, CLIENT_ID     the numbers and shapes (spec section 7)
//   cleanText(s, { oneLine })                         drop control and invisible characters, normalise line breaks, trim
//   checkSubmission(version, answers)                 { ok, answers, errors }: unknown ids dropped, required present,
//                                                     each value by type, words and characters counted here
//   checkDraft(draft, known)                          the publish blockers, [] when the draft may go live
//   formState(form, nowMs)                            'draft' | 'withdrawn' | 'notYet' | 'open' | 'closed'
//   summarise(version, rows)                          the results room: counts per choice, words per text question
//   toCsv(version, rows, { names })                   the export, every cell quoted and formula-safe (OWASP)
//   csvCell(v)                                        one cell
//
// Text is stored as typed (a person may write "<3") and escaped on every render.

export const LIMITS = Object.freeze({
  questions: 60,
  sections: 12,
  options: 50,
  option: 200,
  label: 300,
  help: 400,
  title: 120,
  purpose: 600,
  notice: 300,
  thanks: 600,
  short: 300,
  long: 5000,
  link: 300,
  email: 254,
  maxWords: 2000,
  submissionBytes: 100 * 1024,
  answersPerForm: 10000,
});

export const TYPES = Object.freeze({ short: 'Short answer', long: 'Long answer', single: 'One choice', multi: 'Several choices', select: 'Dropdown', link: 'Link', email: 'Email', checkbox: 'Checkbox' });
export const HAS_OPTS = (t) => t === 'single' || t === 'multi' || t === 'select';
export const ANSWER_ID = /^q([1-9]|[1-5][0-9]|60)$/;
// 128 bits or more from crypto.getRandomValues, base64url (security review F3)
export const CLIENT_ID = /^[A-Za-z0-9_-]{22,64}$/;
export const WHO = Object.freeze(['cohort', 'signedIn', 'open']);
export const KINDS = Object.freeze(['checkin', 'event', 'reflection', 'other']);
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const LINK = /^https:\/\/\S+\.\S+$/;

// C0 and C1 controls but tab and line feed, zero widths, bidi controls, word joiners, the BOM and the soft hyphen
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export function cleanText(s, { oneLine = false } = {}) {
  let t = String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n').replace(INVISIBLE, '').replace(/\t/g, ' ');
  if (oneLine) t = t.replace(/\n+/g, ' ');
  else t = t.replace(/\n{3,}/g, '\n\n');
  return t.trim();
}
export const wordCount = (s) => (String(s).trim() ? String(s).trim().split(/\s+/).length : 0);
const capOf = (q) => {
  const base = { short: LIMITS.short, long: LIMITS.long, link: LIMITS.link, email: LIMITS.email }[q.type] ?? LIMITS.option;
  return Number.isInteger(q.maxChars) && q.maxChars > 0 ? Math.min(q.maxChars, base) : base;
};

// One value against its question. Returns { value } or { error } (a code the pages put in words) or {} when empty.
function checkOne(q, raw) {
  const opts = Array.isArray(q.options) ? q.options : [];
  switch (q.type) {
    case 'checkbox':
      if (raw === true) return { value: true };
      if (raw === false || raw == null) return {};
      return { error: 'type' };
    case 'multi': {
      if (raw == null) return {};
      if (!Array.isArray(raw) || raw.length > LIMITS.options) return { error: 'type' };
      const picked = [...new Set(raw.map((x) => (typeof x === 'string' ? x : null)))];
      if (picked.some((x) => x === null || !opts.includes(x))) return { error: 'option' };
      return picked.length ? { value: opts.filter((o) => picked.includes(o)) } : {};
    }
    case 'single':
    case 'select':
      if (raw == null || raw === '') return {};
      if (typeof raw !== 'string' || !opts.includes(raw)) return { error: 'option' };
      return { value: raw };
    default: {
      if (raw == null) return {};
      if (typeof raw !== 'string') return { error: 'type' };
      const t = cleanText(raw, { oneLine: q.type !== 'long' });
      if (!t) return {};
      if (t.length > capOf(q)) return { error: 'tooLong' };
      if (q.type === 'long' && Number.isInteger(q.maxWords) && q.maxWords > 0 && wordCount(t) > q.maxWords) return { error: 'tooManyWords' };
      if (q.type === 'email' && !EMAIL.test(t)) return { error: 'email' };
      if (q.type === 'link' && !LINK.test(t)) return { error: 'link' };
      return { value: t };
    }
  }
}

/** answers: { q1: value, ... } against the exact version the person started on. Unknown ids are dropped. */
export function checkSubmission(version, answers) {
  const out = {};
  const errors = {};
  const src = answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {};
  for (const q of version?.questions || []) {
    const r = checkOne(q, Object.prototype.hasOwnProperty.call(src, q.id) ? src[q.id] : undefined);
    if (r.error) errors[q.id] = r.error;
    else if (r.value !== undefined) out[q.id] = r.value;
    else if (q.required) errors[q.id] = 'required';
  }
  return { ok: Object.keys(errors).length === 0, answers: out, errors };
}

/** The shape check before the full check: a flat map of at most 60 answer ids, each a string, a boolean or a short list of strings (F4). */
export function shapeOk(answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return false;
  const keys = Object.keys(answers);
  if (keys.length > LIMITS.questions) return false;
  return keys.every((k) => {
    const v = answers[k];
    if (!ANSWER_ID.test(k)) return false;
    if (typeof v === 'string' || typeof v === 'boolean' || v === null) return true;
    return Array.isArray(v) && v.length <= LIMITS.options && v.every((x) => typeof x === 'string' && x.length <= LIMITS.option);
  });
}

/** The draft the builder sends to formPublish: { title, purpose, sections, questions }. known: { id: type } from every earlier version. */
export function checkDraft(draft, known = {}) {
  const out = [];
  const d = draft || {};
  const secs = Array.isArray(d.sections) ? d.sections : [];
  const qs = Array.isArray(d.questions) ? d.questions : [];
  if (!String(d.title || '').trim()) out.push('The form needs a title.');
  if (String(d.title || '').length > LIMITS.title) out.push(`The title is over ${LIMITS.title} characters.`);
  if (String(d.purpose || '').length > LIMITS.purpose) out.push(`The line under the title is over ${LIMITS.purpose} characters.`);
  if (!secs.length || secs.length > LIMITS.sections) out.push(`A form has 1 to ${LIMITS.sections} parts.`);
  if (!qs.length) out.push('Add at least one question.');
  if (qs.length > LIMITS.questions) out.push(`A form has at most ${LIMITS.questions} questions.`);
  const secIds = new Set(secs.map((s) => String(s?.id || '')));
  if (secIds.size !== secs.length || secIds.has('')) out.push('Two parts share one id.');
  for (const s of secs) if (String(s?.title || '').length > LIMITS.title) out.push(`A part title is over ${LIMITS.title} characters.`);
  const seen = new Set();
  qs.forEach((q, i) => {
    const n = `Question ${i + 1}`;
    if (!q || !ANSWER_ID.test(String(q.id))) return out.push(`${n} has no answer id.`);
    if (seen.has(q.id)) out.push(`${n} repeats the answer id ${q.id}.`);
    seen.add(q.id);
    if (!TYPES[q.type]) out.push(`${n} has an unknown type.`);
    if (known[q.id] && known[q.id] !== q.type) out.push(`${n} changes the type of ${q.id}, which already has answers. Add a new question instead.`);
    if (!secIds.has(String(q.section))) out.push(`${n} is in no part.`);
    const label = String(q.label || '').trim();
    if (!label) out.push(`${n} has no words.`);
    if (label.length > LIMITS.label) out.push(`${n} is over ${LIMITS.label} characters.`);
    if (String(q.help || '').length > LIMITS.help) out.push(`${n} has help over ${LIMITS.help} characters.`);
    if (HAS_OPTS(q.type)) {
      const o = Array.isArray(q.options) ? q.options.map((x) => String(x).trim()) : [];
      if (!o.length || o.some((x) => !x)) out.push(`${n} has an empty option.`);
      if (o.length > LIMITS.options) out.push(`${n} has more than ${LIMITS.options} options.`);
      if (new Set(o).size !== o.length) out.push(`${n} repeats an option.`);
      if (o.some((x) => x.length > LIMITS.option)) out.push(`${n} has an option over ${LIMITS.option} characters.`);
    }
    if (q.maxWords != null && !(Number.isInteger(q.maxWords) && q.maxWords > 0 && q.maxWords <= LIMITS.maxWords)) out.push(`${n} has a word limit out of range.`);
    if (q.maxChars != null && !(Number.isInteger(q.maxChars) && q.maxChars > 0 && q.maxChars <= LIMITS.long)) out.push(`${n} has a character limit out of range.`);
  });
  return out;
}

/** The published shape of one question: only known fields, empty values dropped */
export function tidyQuestion(q) {
  const o = { id: String(q.id), section: String(q.section), type: q.type, label: cleanText(q.label, { oneLine: true }), required: q.required !== false };
  const help = cleanText(q.help || '');
  if (help) o.help = help;
  if (HAS_OPTS(q.type)) o.options = q.options.map((x) => cleanText(x, { oneLine: true }));
  if (q.type === 'long' && Number.isInteger(q.maxWords)) o.maxWords = q.maxWords;
  if (['short', 'long', 'link'].includes(q.type) && Number.isInteger(q.maxChars)) o.maxChars = q.maxChars;
  return o;
}

export const ms = (t) => (t == null ? null : typeof t === 'number' ? t : t instanceof Date ? t.getTime() : typeof t.toMillis === 'function' ? t.toMillis() : typeof t._seconds === 'number' ? t._seconds * 1000 : null);

export function formState(form, nowMs) {
  if (!form) return 'missing';
  if (form.trashed || form.state === 'Withdrawn') return 'withdrawn';
  if (!Number.isInteger(form.liveVersion)) return 'draft';
  const o = ms(form.opensAt);
  const c = ms(form.closesAt);
  if (o != null && nowMs < o) return 'notYet';
  if (c != null && nowMs >= c) return 'closed';
  return 'open';
}

/** answer id: one each and signed in -> by uid; otherwise by the device's clientId. Never by a typed email (F1). */
export const answerIdFor = (formId, { oneEach, uid, clientId }) => (oneEach && uid ? `${formId}_${uid}` : `${formId}_${clientId}`);

// ---------- results ----------
/** rows: [{ answers, createdAt, groupId? }]. Counts for choices, the written answers newest first (at most `words` each). */
export function summarise(version, rows, { words = 50 } = {}) {
  const sorted = [...rows].sort((a, b) => (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0));
  const questions = (version?.questions || []).map((q, i) => {
    const vals = sorted.map((r) => r.answers?.[q.id]).filter((v) => v !== undefined && v !== null && v !== '');
    const base = { id: q.id, n: i + 1, type: q.type, label: q.label, answered: vals.length };
    if (HAS_OPTS(q.type)) {
      const counts = Object.fromEntries((q.options || []).map((o) => [o, 0]));
      for (const v of vals) for (const o of Array.isArray(v) ? v : [v]) if (o in counts) counts[o] += 1;
      return { ...base, kind: 'choice', options: (q.options || []).map((o) => ({ label: o, count: counts[o] })) };
    }
    if (q.type === 'checkbox') return { ...base, kind: 'choice', options: [{ label: 'Ticked', count: vals.filter((v) => v === true).length }, { label: 'Not ticked', count: rows.length - vals.filter((v) => v === true).length }] };
    return { ...base, kind: 'words', words: vals.slice(0, words).map(String), more: Math.max(0, vals.length - words) };
  });
  return { total: rows.length, questions };
}

// ---------- CSV (security review X1: OWASP CSV injection) ----------
// A cell whose first character after leading spaces is one of these could start a formula in a spreadsheet:
// = + - @ tab, carriage return, line feed, and the full-width = + - @ (U+FF1D, U+FF0B, U+FF0D, U+FF20).
export const FORMULA_START = /^ *[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/;
export function csvCell(v) {
  let s = v == null ? '' : Array.isArray(v) ? v.join('; ') : v === true ? 'Yes' : v === false ? 'No' : String(v);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
/** rows: [{ answers, createdAt, name? }]. names: add a Name column (edit role only, decided by the server). */
export function toCsv(version, rows, { names = false } = {}) {
  const qs = version?.questions || [];
  const head = ['Sent at', ...(names ? ['Name'] : []), ...qs.map((q) => q.label)];
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    const t = ms(r.createdAt);
    lines.push([t == null ? '' : new Date(t).toISOString(), ...(names ? [r.name || ''] : []), ...qs.map((q) => r.answers?.[q.id])].map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
