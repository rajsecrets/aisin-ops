// Projects: the Verdict read (owner, 24 Nov 2026, the Decisions peek view 4). Four words, keys 1 to 4; the other reads
// stay hidden until you give yours; two reads two or more steps apart need a third read.
//
// MERGE: a local copy of the Decisions scoring part (decisions.view.js VERDICTS, readersOf, isSplit, verdictScore,
// hasRead), which had not landed as a shared part when Projects was built (25 Nov 2026). The keys and the shape are the
// same (reads: { [uid]: { verdict, note, at } }), so when ui/verdict.js exists this file becomes one import line.
// Pure: no DOM, no clock.

export const VERDICTS = Object.freeze([
  ['strong_no', 'Strong no'],
  ['no', 'No'],
  ['yes', 'Yes'],
  ['strong_yes', 'Strong yes'],
]);
export const verdictWord = (v) => VERDICTS.find((x) => x[0] === v)?.[1] || '';
export const verdictRank = (v) => VERDICTS.findIndex((x) => x[0] === v);

/** The people who gave a read, in the order they gave it. */
export const readersOf = (p) =>
  Object.keys(p?.reads || {})
    .filter((u) => verdictRank(p.reads[u]?.verdict) >= 0)
    .sort((a, b) => String(p.reads[a]?.at || '').localeCompare(String(p.reads[b]?.at || '')));

/** True once this person gave their own read. */
export const hasRead = (p, me) => !!me?.uid && verdictRank(p?.reads?.[me.uid]?.verdict) >= 0;

/** May this person see the other reads: an admin, or someone who already gave their own. */
export const seesReads = (p, me) => me?.role === 'admin' || hasRead(p, me);

/** Two reads two or more steps apart: a third read is needed. */
export function isSplit(p) {
  const r = readersOf(p).map((u) => verdictRank(p.reads[u].verdict));
  return r.length >= 2 && Math.max(...r) - Math.min(...r) >= 2;
}

/** Mean rank (0 to 3) of the reads this person may see, for sorting; null with none. */
export function verdictScore(p, me) {
  if (!seesReads(p, me)) return null;
  const r = readersOf(p).map((u) => verdictRank(p.reads[u].verdict));
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
}

/** Both reads are Yes or Strong yes (the first of the four promotion checks). */
export function twoStrong(p) {
  const r = readersOf(p).map((u) => verdictRank(p.reads[u].verdict));
  return r.length >= 2 && r.every((x) => x >= 2);
}

/** The verdict for a key press 1 to 4, or ''. */
export const verdictForKey = (k) => VERDICTS[Number(k) - 1]?.[0] || '';
