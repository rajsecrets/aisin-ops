// "Show this question when ..." (mockups/m10-forms): plain data, never evaluated. The builder writes the rules, the
// answer page reads them to show and hide questions as answers change. Only the four fixed operators below exist, and a
// rule can only point at an earlier question of the same form; anything else is dropped by cleanRules.
//
//   cleanRules(raw, questions)          -> { [questionId]: { join: 'all' | 'any', rules: [{ q, op, value }] } } or null
//   shownIds(questions, rules, answers) -> Set of question ids to show, in order; a hidden question counts as unanswered
//   visibleVersion(version, rules, answers) -> the same version with only the shown questions
//   keptAnswers(version, rules, answers)    -> only the answers of shown questions (what is sent)

export const OPS = { is: 'is', not: 'is not', has: 'contains', any: 'is any of' };

export function cleanRules(raw, questions) {
  if (raw === null) return null;
  if (raw == null || typeof raw !== 'object') return {};
  const ids = new Set((questions || []).map((q) => q.id));
  const out = {};
  for (const qid of Object.keys(raw)) {
    const set = raw[qid];
    if (!ids.has(qid) || !set || !Array.isArray(set.rules)) continue;
    const rules = set.rules
      .filter((r) => r && ids.has(r.q) && Object.hasOwn(OPS, r.op))
      .slice(0, 10)
      .map((r) => ({ q: r.q, op: r.op, value: typeof r.value === 'string' ? r.value.slice(0, 200) : '' }));
    out[qid] = { join: set.join === 'any' ? 'any' : 'all', rules };
  }
  return out;
}

const norm = (v) => String(v ?? '').trim().toLowerCase();
const listOf = (a) => (Array.isArray(a) ? a : a === undefined || a === null || a === '' || a === false ? [] : [a]).map(norm);

/** one rule against the answers; an unanswered (or hidden) question never "is" anything */
export function ruleMatches(rule, answers) {
  if (!rule || !Object.hasOwn(OPS, rule.op)) return false;
  const got = listOf(answers?.[rule.q]);
  const want = norm(rule.value);
  if (rule.op === 'is') return got.includes(want);
  if (rule.op === 'not') return !got.includes(want);
  if (rule.op === 'has') return want !== '' && got.some((g) => g.includes(want));
  // any: the value is a list written "a, b, c"
  const any = String(rule.value ?? '').split(',').map(norm).filter(Boolean);
  return got.some((g) => any.includes(g));
}

export function shownIds(questions, rules, answers) {
  const shown = new Set();
  const seen = {};
  for (const q of questions || []) {
    const set = rules && Object.hasOwn(rules, q.id) ? rules[q.id] : null;
    let ok = true;
    if (set && set.rules.length) {
      // only answers of questions already shown count, so a chain of rules hides together
      const res = set.rules.map((r) => ruleMatches(r, seen));
      ok = set.join === 'any' ? res.some(Boolean) : res.every(Boolean);
    }
    if (ok) {
      shown.add(q.id);
      if (answers && Object.hasOwn(answers, q.id)) seen[q.id] = answers[q.id];
    }
  }
  return shown;
}

export function visibleVersion(version, rules, answers) {
  if (!version || !rules) return version;
  const ids = shownIds(version.questions, rules, answers);
  return { ...version, questions: version.questions.filter((q) => ids.has(q.id)) };
}

export function keptAnswers(version, rules, answers) {
  if (!rules) return answers;
  const ids = shownIds(version?.questions, rules, answers);
  const out = {};
  for (const k of Object.keys(answers || {})) if (ids.has(k)) out[k] = answers[k];
  return out;
}
