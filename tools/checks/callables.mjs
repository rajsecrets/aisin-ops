// Check (a), callable names: every callable the browser asks for by name is exported by firebase/functions/index.js.
// Browser code: src/astro, src/static/app and the firebase/*.js browser modules. A call is
//   httpsCallable(fns, 'name')      a literal name
//   wrapper('name')                 wrapper: a function whose first parameter reaches httpsCallable (or another
//                                   wrapper) within 8 lines, found to a fixed point, plus call, callable and callFn
//   const CALLABLE = 'name'         a name kept in a constant in a file that calls httpsCallable
//   const CALLABLES = { k: 'name' } a name map (CALLABLES, NAMES, CALLS, FNS), every value a callable name
// Exports that may be undefined (cohortCallIf, a flag) are warnings: the name exists but may not be deployed.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { files, lineAt, read, ROOT, runIfMain, scanHtml, scanJs } from './lib.mjs';

export const name = 'callables';
const INDEX = 'firebase/functions/index.js';
const COMMON = ['call', 'callable', 'callFn'];

export function browserFiles() {
  const top = readdirSync(join(ROOT, 'firebase')).filter((f) => f.endsWith('.js')).map((f) => `firebase/${f}`);
  const rest = files(['web/src/astro', 'web/src/static/app'], ['.js', '.mjs', '.html', '.astro', '.ts'], { skip: /\.(test|mock)\.m?js$|\.mock\.|fakedb|\.seed\.js$/ });
  return [...top.filter((f) => !/config|\.example\./.test(f)), ...rest];
}

// Code of a file with comments removed (HTML: each script block, the rest blanked), same indexes as the source
export function codeOf(file) {
  const src = read(file);
  if (/\.(html|astro)$/.test(file)) {
    const out = src.replace(/[^\n]/g, ' ').split('');
    for (const s of scanHtml(src, { astro: file.endsWith('.astro') }).scripts) for (let k = 0; k < s.scan.code.length; k++) out[s.offset + k] = s.scan.code[k];
    return { src, code: out.join('') };
  }
  return { src, code: scanJs(src).code };
}

export function exportedCallables() {
  const { code } = codeOf(INDEX);
  const names = new Map();
  for (const m of code.matchAll(/export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*([^\n]*)/g)) names.set(m[1], /\?|cohortCallIf|undefined/.test(m[2]) ? 'maybe' : 'yes');
  for (const m of code.matchAll(/export\s+const\s*\{([^}]*)\}\s*=/g)) for (const n of m[1].split(',').map((s) => s.trim()).filter(Boolean)) names.set(n.split(':').pop().trim(), 'yes');
  return names;
}

const DEF = [
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)/,
  /(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(\s*([A-Za-z_$][\w$]*)/,
  /function\s+([A-Za-z_$][\w$]*)\s*\(\s*([A-Za-z_$][\w$]*)/,
  /(?:^|[\s{,])(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(\s*([A-Za-z_$][\w$]*)[^()]*\)\s*\{/,
];
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return']);
const reEsc = (s) => s.replace(/\$/g, '\\$');
// the line hands parameter p on as the name of target (httpsCallable's second argument, a wrapper's first)
const passes = (l, p, target) => (target === 'httpsCallable'
  ? new RegExp(`httpsCallable\\([^\\n]*,\\s*${reEsc(p)}\\b`).test(l)
  : new RegExp(`(?:^|[^\\w$.])${reEsc(target)}\\(\\s*${reEsc(p)}\\b`).test(l));

export function run() {
  const errors = [];
  const warnings = [];
  const exported = exportedCallables();
  const list = browserFiles();
  const codes = list.map((f) => ({ file: f, ...codeOf(f) }));
  const wrappers = new Set(COMMON);
  const linesOf = codes.map((c) => c.code.split('\n'));
  for (let changed = true; changed; ) {
    changed = false;
    for (const lines of linesOf) {
      lines.forEach((l, k) => {
        const m = DEF.map((re) => re.exec(l)).find(Boolean);
        if (!m || wrappers.has(m[1]) || m[1] === 'httpsCallable' || KEYWORDS.has(m[1])) return;
        for (let i = k; i < Math.min(lines.length, k + 8); i++) {
          if (['httpsCallable', ...wrappers].some((t) => t !== m[1] && passes(lines[i], m[2], t))) { wrappers.add(m[1]); changed = true; return; }
        }
      });
    }
  }
  const wrapRe = new RegExp(`(?:^|[^\\w$.])(?:[\\w$]+\\.)?(${[...wrappers].map(reEsc).join('|')})\\(\\s*(['"\`])([A-Za-z]\\w*)\\2`, 'g');
  const direct = /httpsCallable\(\s*[^,()]+(?:\([^()]*\))?\s*,\s*(['"`])([A-Za-z]\w*)\1/g;
  const constRe = /const\s+([A-Z][A-Z0-9_]*(?:CALL|FN|FUNCTION)[A-Z0-9_]*)\s*=\s*(['"`])([A-Za-z]\w*)\2/g;
  let calls = 0;
  for (const { file, src, code } of codes) {
    const seen = new Set();
    const check = (n, i) => {
      if (seen.has(`${n}@${i}`)) return;
      seen.add(`${n}@${i}`);
      calls++;
      const line = lineAt(src, i);
      if (!exported.has(n)) errors.push({ file, line, msg: `calls the callable '${n}', which firebase/functions/index.js does not export` });
      else if (exported.get(n) === 'maybe') warnings.push({ file, line, msg: `calls '${n}', which index.js exports only when a flag or module has it (may be undefined, not deployed)` });
    };
    for (const m of code.matchAll(direct)) check(m[2], m.index);
    for (const m of code.matchAll(wrapRe)) check(m[3], m.index);
    if (/httpsCallable/.test(code)) for (const m of code.matchAll(constRe)) check(m[3], m.index);
    for (const m of code.matchAll(/const\s+(?:CALLABLES|NAMES|CALLS|FNS)\s*=\s*(?:Object\.freeze\()?\{([^}]*)\}/g)) {
      const at = m.index + m[0].indexOf('{') + 1;
      for (const v of m[1].matchAll(/:\s*(['"])([A-Za-z]\w*)\1/g)) check(v[2], at + v.index);
    }
  }
  return { name, errors, warnings, notes: [`${calls} named calls in ${list.length} browser files, ${exported.size} exports in ${INDEX}; wrappers: ${[...wrappers].sort().join(', ')}`] };
}

runIfMain(import.meta, run);
