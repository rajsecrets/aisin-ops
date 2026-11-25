// Check (b), test mode: no code in firebase/functions/src/cohort/ treats a missing testMode as off.
// The rule (jobs.js testModeOn, T04): a cohort with no testMode field is in test mode, so only an explicit false
// turns it off. Allowed: testModeOn(...), testMode !== false, testMode === false. Refused (each reads a missing
// value as off): testMode === true, !x.testMode, if (x.testMode), x.testMode ? a : b, x.testMode && ...,
// x.testMode || ..., x.testMode ?? false, Boolean(x.testMode), !!x.testMode and a default of testMode = false.
// A line that already starts from testModeOn() or "!== false" is skipped, and so is the truth value of a local
// testMode made that way (const testMode = testModeOn(cohort)).
import { files, lineAt, read, runIfMain, scanJs } from './lib.mjs';

export const name = 'test mode';
const DIR = 'firebase/functions/src/cohort';
const T = String.raw`[\w$.?\]\[]*\btestMode\b`;
const RULES = [
  [new RegExp(String.raw`${T}\s*==={0,1}=?\s*true\b`), 'testMode === true reads a missing testMode as off; use testModeOn(cohort) or testMode !== false'],
  [new RegExp(String.raw`!\s*${T}(?!\s*[!=]==?)`), 'a negated testMode is true when the field is missing; use testMode === false'],
  [new RegExp(String.raw`\bif\s*\(\s*${T}\s*\)`), 'if (testMode) is false when the field is missing; use testModeOn() or testMode !== false'],
  [new RegExp(String.raw`${T}\s*(\?(?![.?])|&&|\|\|)`), 'testMode used as a truth value (?, && or ||) is off when missing; use testMode !== false'],
  [new RegExp(String.raw`${T}\s*\?\?\s*false`), 'testMode ?? false turns a missing testMode off'],
  [new RegExp(String.raw`Boolean\([^)]*\btestMode\s*\)`), 'Boolean(testMode) is false when missing'],
  [new RegExp(String.raw`\btestMode\s*=(?!=)\s*false\b`), 'a default of testMode = false turns test mode off for every caller that leaves it out'],
];

export function run() {
  const errors = [];
  const list = files([DIR], ['.js', '.mjs']);
  for (const file of list) {
    const src = read(file);
    const { code } = scanJs(src);
    const lines = code.split('\n');
    // a local testMode made by testModeOn() or "!== false" is already default on, so its truth value is fine
    const safeLocal = /(?:const|let)\s+testMode\s*=\s*[^;\n]*(?:testModeOn\(|!==\s*false)/.test(code);
    lines.forEach((l, i) => {
      if (!/testMode\b/.test(l)) return;
      if (/testModeOn\(|testMode\s*!==\s*false/.test(l)) return; // the line starts from the default-on value
      for (const [re, msg] of RULES) {
        if (safeLocal && re !== RULES[0][0] && !/[.?]testMode\b|testMode\s*=(?!=)\s*false/.test(l)) continue;
        const m = re.exec(l);
        if (m) { errors.push({ file, line: i + 1, msg: `${msg}: ...${src.split('\n')[i].slice(Math.max(0, m.index - 30), m.index + m[0].length + 10).trim()}...` }); break; }
      }
    });
  }
  return { name, errors, warnings: [], notes: [`${list.length} files in ${DIR}`] };
}

void lineAt;
runIfMain(import.meta, run);
