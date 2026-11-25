// Check (c), actor checks: every team callable of the cohort system goes through the one team rule (RULES-ATTACK C1,
// LOGIC 4.2): an operator's powers count only with 2-step in this sign-in and before the cohort's accessEndsAt
// (team.js livePowers, used by wire.js teamActorOf).
//   1. A module that keeps a default actor (actorFor = ..., deps.actorFor || ..., typeof deps.actorFor === 'function')
//      must be handed actorFor by wire.js, so the default never runs in production.
//   2. Any function in src/cohort (team.js and wire.js aside) that reads staff/{uid} and turns it into powers must
//      apply livePowers, or both the 2-step test (twoStep) and the cohort window (cohortOpen or accessEndsAt).
//      A function that reads staff/ only to store it is followed up to two enclosing functions.
//   3. Every cohort callable index.js exports through cohortCall is registered in wire.js (add('name'...) or a loop
//      over a list that names it), so none skips the wiring.
// Warning: an own operator check that never looks at email_verified (wire.js teamActorOf refuses unverified emails).
import { files, lineAt, read, runIfMain, scanJs } from './lib.mjs';

export const name = 'actor checks';
const DIR = 'firebase/functions/src/cohort';
const WIRE = `${DIR}/wire.js`;
const SKIP = new Set([WIRE, `${DIR}/team.js`]);
// Not a caller check (reviewed): what each one does instead
const ALLOW = [
  { file: `${DIR}/decisions.js`, has: 'b.by.uid', why: 'run-time re-check that the batch author still holds decide and approve (LOGIC 4.4 rule 5)' },
];

const POWERS = /powersIn\(|\.powers\b|livePowers\(|\bpowers\s*[:=]/;
const GATED = (body) => /livePowers\(/.test(body) || (/twoStep/i.test(body) && /cohortOpen\(|accessEndsAt/.test(body));

// [open, close] of the function bodies enclosing index i, innermost first (blank = strings and comments blanked)
function enclosing(blank, i) {
  const out = [];
  const stack = [];
  for (let k = 0; k < blank.length; k++) {
    const c = blank[k];
    if (c === '{') stack.push(k);
    else if (c === '}') {
      const o = stack.pop();
      if (o !== undefined && o < i && k > i && isFunctionBody(blank, o)) out.push([o, k]);
    }
  }
  return out.sort((a, b) => (b[0] - a[0]));
}
function isFunctionBody(blank, o) {
  let k = o - 1;
  while (k >= 0 && /\s/.test(blank[k])) k--;
  if (blank[k] === '>' && blank[k - 1] === '=') return true;
  if (blank[k] !== ')') return false;
  let depth = 0;
  for (; k >= 0; k--) {
    if (blank[k] === ')') depth++;
    else if (blank[k] === '(') { depth--; if (depth === 0) break; }
  }
  const before = blank.slice(Math.max(0, k - 30), k).match(/([A-Za-z_$][\w$]*)\s*$/);
  return !before || !['if', 'for', 'while', 'switch', 'catch', 'with'].includes(before[1]);
}

export function run() {
  const errors = [];
  const warnings = [];
  const notes = [];
  const wire = read(WIRE);
  const wireCode = scanJs(wire).code;
  const list = files([DIR], ['.js']);

  // 1. defaults must be overridden by wire.js
  const importsOf = new Map();
  for (const m of wireCode.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\/([\w.-]+\.js)'/g)) {
    importsOf.set(`${DIR}/${m[2]}`, m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean));
  }
  const defOf = (id) => {
    const m = new RegExp(`(?:const|let)\\s+${id.replace(/\$/g, '\\$')}\\s*=\\s*(?:\\(\\)\\s*=>\\s*)?\\(?\\{`).exec(wireCode);
    if (!m) return '';
    let d = 0;
    const s = m.index + m[0].length - 1;
    for (let k = s; k < wireCode.length; k++) {
      if (wireCode[k] === '{') d++;
      else if (wireCode[k] === '}' && --d === 0) return wireCode.slice(s, k + 1);
    }
    return '';
  };
  for (const file of list) {
    if (SKIP.has(file)) continue;
    const src = read(file);
    const { code } = scanJs(src);
    const def = /actorFor\s*=\s*[^=]|deps\.actorFor\s*\|\||typeof\s+deps\.actorFor\s*===\s*'function'|\bactorFor\s*=\s*\(?\s*(?:d|db|deps|auth)\b/.exec(code);
    if (!def) continue;
    const names = importsOf.get(file) || [];
    if (!names.length) { notes.push(`${file} keeps a default actor and is not imported by wire.js`); continue; }
    let passed = false;
    let calledAt = null;
    for (const n of names) {
      for (const c of wireCode.matchAll(new RegExp(`\\b${n.replace(/\$/g, '\\$')}\\(`, 'g'))) {
        calledAt ??= c.index;
        let d = 0;
        let k = c.index + c[0].length - 1;
        const s = k;
        for (; k < wireCode.length; k++) { if (wireCode[k] === '(') d++; else if (wireCode[k] === ')' && --d === 0) break; }
        const arg = wireCode.slice(s, k + 1);
        if (/actorFor/.test(arg) || [...arg.matchAll(/[A-Za-z_$][\w$]*/g)].some((id) => /actorFor/.test(defOf(id[0])))) passed = true;
      }
    }
    if (passed) continue;
    const shared = /resolveActor\(|livePowers\(/.test(code.slice(def.index, def.index + 400));
    const at = calledAt != null ? ` (line ${lineAt(wire, calledAt)})` : '';
    (shared ? warnings : errors).push({ file, line: lineAt(src, def.index), msg: shared
      ? `wire.js${at} does not hand it actorFor: its default (attendance.js resolveActor, the team.js rule) runs in production instead of wire.js teamActorOf (isAdminCaller, email_verified)`
      : `keeps its own default actor and wire.js${at} does not hand it actorFor, so that default team check runs in production` });
  }

  // 2. own operator checks must apply 2-step and accessEndsAt
  for (const file of list) {
    if (SKIP.has(file)) continue;
    const src = read(file);
    const { code, blank } = scanJs(src);
    for (const m of code.matchAll(/staff\/\$\{|doc\(\s*['"`]staff['"`]|\bref\.staff\(|collection\(\s*['"`]staff['"`]/g)) {
      const allow = ALLOW.find((a) => a.file === file && code.slice(m.index - 60, m.index + 60).includes(a.has));
      if (allow) { notes.push(`${file}:${lineAt(src, m.index)} allowed: ${allow.why}`); continue; }
      const bodies = enclosing(blank, m.index).slice(0, 3);
      const body = bodies.map(([o, c]) => code.slice(o, c + 1)).find((b) => POWERS.test(b));
      if (!body) continue;
      if (!/role/.test(body) && !POWERS.test(body)) continue;
      if (!GATED(body)) errors.push({ file, line: lineAt(src, m.index), msg: 'reads staff/{uid} and gives powers without livePowers (or twoStep plus cohortOpen/accessEndsAt): an operator keeps powers without 2-step or after accessEndsAt' });
      else if (!/email_verified/.test(body) && !/email_verified/.test(code)) warnings.push({ file, line: lineAt(src, m.index), msg: 'own operator check that never looks at email_verified (wire.js teamActorOf refuses an unverified email)' });
    }
  }

  // 3. every cohortCall name is registered in wire.js
  const loop = [];
  const index = read('firebase/functions/index.js');
  for (const m of scanJs(index).code.matchAll(/cohortCall(?:If)?\(\s*'(\w+)'\s*\)/g)) {
    const n = m[1];
    const named = new RegExp(`add\\(\\s*'${n}'|'${n}'`).test(wireCode);
    if (!named && !/Object\.keys\(/.test(wireCode)) errors.push({ file: 'firebase/functions/index.js', line: lineAt(index, m.index), msg: `cohortCall('${n}') is not registered in wire.js` });
    else if (!named) loop.push(n);
  }
  if (loop.length) notes.push(`${loop.length} cohort callables come from a module's own callables list (an Object.keys loop in wire.js); cohortCall throws at load if one is missing`);
  return { name, errors, warnings, notes };
}

runIfMain(import.meta, run);
