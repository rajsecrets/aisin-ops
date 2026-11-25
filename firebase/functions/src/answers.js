// Server-side check of applications/{appId}.answers (custom form answers, v4).
//
// firestore.rules (answersOk) can only check the keys: a map of at most 60 keys, each one of q1 to q60. Checking
// every value does not fit in the rules' 1,000 expression budget, so the per-value limits live here:
//   key    ^q([1-9]|[1-5][0-9]|60)$
//   value  a string of at most 8,000 characters, or a list of at most 20 strings of at most 200 characters each
//   total  [v2.10 Y3, red team B10] all values together at most MAX_TOTAL (40,000) characters: past that, values are cut
//          in key order (q1, q2 ... as stored), so one application can never carry the 480 KB the per-value limits allow
// These are the limits firebase-apply.js already trims to on the client, so a document from the real apply page
// always passes. Only a hand-made write can fail, and validateAnswers (index.js) then trims it to fit.
//
// Why trim and not a 'needs-review' status: 'needs-review' is not one of the statuses in firestore.rules, so
// staff could not move such an application on (adminMoves has no entry for it) and the applicant could not
// withdraw it (withdrawOk), and the admin page has no column for it. Trimming keeps the pipeline working, keeps
// every value the real form could have sent, and the auditLog entry records exactly what was cut.

// The numbers live once, in shared/schemas/limits.js (copied here by tools/bundle-shared.mjs).
import { ANSWERS_MAP, PATTERNS } from '../shared/schemas/limits.js';

export const ANSWER_ID = new RegExp(PATTERNS.ANSWER_ID);
export const { MAX_TEXT, MAX_ITEMS, MAX_ITEM, MAX_TOTAL } = ANSWERS_MAP;

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.getPrototypeOf(v) === Object.prototype;
const scalar = (v) => typeof v === 'number' || typeof v === 'boolean';

// Returns { ok, answers, problems }. ok is true when nothing had to change (answers is then the input as is).
// problems is a short list such as ['q2: 21 items, kept 20', 'q61: not an answer id, removed'].
export function checkAnswers(input) {
  if (input === undefined) return { ok: true, answers: undefined, problems: [] };
  if (!isMap(input)) return { ok: false, answers: {}, problems: ['answers: not a map, replaced with {}'] };

  const answers = {};
  const problems = [];
  for (const [k, v] of Object.entries(input)) {
    if (!ANSWER_ID.test(k)) { problems.push(`${k.slice(0, 40)}: not an answer id, removed`); continue; }

    if (typeof v === 'string') {
      if (v.length > MAX_TEXT) problems.push(`${k}: ${v.length} characters, cut to ${MAX_TEXT}`);
      answers[k] = v.slice(0, MAX_TEXT);
    } else if (Array.isArray(v)) {
      if (v.length > MAX_ITEMS) problems.push(`${k}: ${v.length} items, kept ${MAX_ITEMS}`);
      const items = [];
      v.slice(0, MAX_ITEMS).forEach((x, i) => {
        if (typeof x === 'string') {
          if (x.length > MAX_ITEM) problems.push(`${k}[${i}]: ${x.length} characters, cut to ${MAX_ITEM}`);
          items.push(x.slice(0, MAX_ITEM));
        } else if (scalar(x)) {
          problems.push(`${k}[${i}]: ${typeof x}, made a string`);
          items.push(String(x).slice(0, MAX_ITEM));
        } else {
          problems.push(`${k}[${i}]: ${x === null ? 'null' : typeof x}, removed`);
        }
      });
      answers[k] = items;
    } else if (scalar(v)) {
      problems.push(`${k}: ${typeof v}, made a string`);
      answers[k] = String(v).slice(0, MAX_TEXT);
    } else {
      problems.push(`${k}: ${v === null ? 'null' : typeof v}, replaced with ''`);
      answers[k] = '';
    }
  }
  // the total: whatever is left of MAX_TOTAL after the earlier answers (q1 before q2 ... q10 before q11)
  const ids = Object.keys(answers).sort((a, b) => +a.slice(1) - +b.slice(1));
  let left = MAX_TOTAL, total = 0;
  for (const k of ids) {
    const v = answers[k];
    total += typeof v === 'string' ? v.length : v.reduce((n, x) => n + x.length, 0);
    if (typeof v === 'string') { if (v.length > left) answers[k] = v.slice(0, left); left -= answers[k].length; }
    else { const keep = []; for (const x of v) { if (x.length > left) { if (left > 0) keep.push(x.slice(0, left)); left = 0; } else { keep.push(x); left -= x.length; } } answers[k] = keep; }
  }
  if (total > MAX_TOTAL) problems.push(`answers: ${total} characters in all, cut to ${MAX_TOTAL}`);
  return problems.length ? { ok: false, answers, problems } : { ok: true, answers: input, problems };
}

// The auditLog note is capped at 500 characters (auditShapeOk in firestore.rules), so long lists are summarised.
export function auditNote(problems) {
  const all = problems.join('; ');
  if (all.length <= 500) return all;
  let note = '';
  let i = 0;
  while (i < problems.length && (note ? note.length + 2 : 0) + problems[i].length <= 470) {
    note += (note ? '; ' : '') + problems[i++];
  }
  return `${note}; and ${problems.length - i} more`.slice(0, 500);
}

// Checks one application and, when something is out of limits, writes the trimmed answers and an auditLog
// entry in one batch. Safe to run twice (the function trigger is at least once): the second run finds it ok.
export async function fixApplicationAnswers(db, appId, FieldValue) {
  const ref = db.collection('applications').doc(appId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true, missing: true };
  const r = checkAnswers(snap.get('answers'));
  if (r.ok) return { ok: true };

  const logRef = db.collection('auditLog').doc();
  const batch = db.batch();
  batch.update(ref, { answers: r.answers });
  batch.set(logRef, {
    actor: 'system:validateAnswers', action: 'answers', appId,
    note: auditNote(r.problems), count: r.problems.length, at: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return { ok: false, fixed: true, problems: r.problems, auditId: logRef.id };
}
