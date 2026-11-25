// Shared helpers for the cohort checks in tools/checks/ (zero dependencies, Node built-ins only).
//   files(dirs, exts)   repo-relative paths under dirs with one of exts (no node_modules, dist, tests)
//   scanJs(src)         { code, blank, strings }: code = comments blanked, blank = comments and string contents
//                       blanked (same length, newlines kept, so indexes and line numbers stay), strings = every string
//                       literal and template chunk { start, end, text, beforeExpr }
//   scanHtml(src)       { scripts: [{ offset, scan }], texts: [{ start, text }] } text nodes and visible attributes
//   lineAt(src, i)      1-based line of index i
//   report(name, run)   prints errors (fail) and warnings (no fail) as file:line, exits 1 on errors when run alone
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.stryker-tmp', 'reports', 'testkit']);

export const rel = (p) => relative(ROOT, p).split(sep).join('/');
export const read = (p) => readFileSync(join(ROOT, p), 'utf8');

export function files(dirs, exts, { skip = /\.test\.m?js$/ } = {}) {
  const out = [];
  const walk = (abs) => {
    let st;
    try { st = statSync(abs); } catch { return; }
    if (st.isFile()) {
      const r = rel(abs);
      if (exts.some((e) => r.endsWith(e)) && !(skip && skip.test(r))) out.push(r);
      return;
    }
    for (const name of readdirSync(abs).sort()) if (!SKIP_DIRS.has(name)) walk(join(abs, name));
  };
  for (const d of dirs) walk(join(ROOT, d));
  return out;
}

export function lineAt(src, i) {
  let n = 1;
  for (let k = 0; k < i && k < src.length; k++) if (src.charCodeAt(k) === 10) n++;
  return n;
}

const REGEX_AFTER = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', '']);
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'of', 'in', 'delete', 'void', 'throw', 'else', 'yield', 'await']);

export function scanJs(src) {
  const n = src.length;
  const code = src.split('');
  const blank = src.split('');
  const strings = [];
  const blankRange = (a, b, arr) => { for (let k = a; k < b; k++) if (arr[k] !== '\n') arr[k] = ' '; };
  const stack = [];
  let depth = 0;
  let prev = '';
  let prevWord = '';
  let i = 0;

  const template = (j) => {
    const s = j;
    while (j < n) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '`') { strings.push({ start: s, end: j, text: src.slice(s, j), beforeExpr: false, tpl: true }); blankRange(s, j, blank); return j + 1; }
      if (src[j] === '$' && src[j + 1] === '{') {
        strings.push({ start: s, end: j, text: src.slice(s, j), beforeExpr: true, tpl: true });
        blankRange(s, j, blank);
        stack.push(depth);
        return j + 2;
      }
      j++;
    }
    strings.push({ start: s, end: n, text: src.slice(s, n), beforeExpr: false, tpl: true });
    blankRange(s, n, blank);
    return n;
  };

  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      blankRange(i, j, code); blankRange(i, j, blank); i = j; continue;
    }
    if (c === '/' && d === '*') {
      let j = src.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      blankRange(i, j, code); blankRange(i, j, blank); i = j; continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      strings.push({ start: i + 1, end: j, text: src.slice(i + 1, j), beforeExpr: false, tpl: false });
      blankRange(i + 1, j, blank);
      i = j + 1; prev = 'a'; prevWord = ''; continue;
    }
    if (c === '`') { i = template(i + 1); prev = 'a'; prevWord = ''; continue; }
    if (c === '}' && stack.length && stack[stack.length - 1] === depth) { stack.pop(); i = template(i + 1); prev = 'a'; continue; }
    if (c === '/' && (REGEX_AFTER.has(prev) || REGEX_WORDS.has(prevWord))) {
      let j = i + 1;
      let cls = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') cls = true;
        else if (src[j] === ']') cls = false;
        else if (src[j] === '/' && !cls) break;
        j++;
      }
      blankRange(i + 1, j, blank);
      i = j + 1;
      while (i < n && /[a-z]/i.test(src[i])) i++;
      prev = 'a'; prevWord = ''; continue;
    }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    if (/[A-Za-z0-9_$]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
      prevWord = src.slice(i, j); prev = 'a'; i = j; continue;
    }
    if (!/\s/.test(c)) { prev = c; prevWord = ''; }
    i++;
  }
  return { code: code.join(''), blank: blank.join(''), strings };
}

const VISIBLE_ATTR = /\b(aria-label|aria-description|title|placeholder|alt|label|content|value|data-confirm|data-label)\s*=\s*("([^"]*)"|'([^']*)')/g;

// Script blocks (and an .astro frontmatter) as JS; the rest as text nodes and visible attribute values.
export function scanHtml(src, { astro = false } = {}) {
  const scripts = [];
  let rest = src;
  const cut = (a, b) => { rest = rest.slice(0, a) + rest.slice(a, b).replace(/[^\n]/g, ' ') + rest.slice(b); };
  if (astro) {
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src);
    if (m) { scripts.push({ offset: 4, scan: scanJs(m[1]) }); cut(0, m[0].length); }
  }
  for (const m of src.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const offset = m.index + m[0].indexOf('>') + 1;
    scripts.push({ offset, scan: scanJs(m[1]) });
    cut(m.index, m.index + m[0].length);
  }
  for (const m of rest.matchAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi)) cut(m.index, m.index + m[0].length);
  for (const m of rest.matchAll(/<!--[\s\S]*?-->/g)) cut(m.index, m.index + m[0].length);
  const texts = [];
  for (const m of rest.matchAll(/>([^<]+)</g)) if (m[1].trim()) texts.push({ start: m.index + 1, text: m[1] });
  for (const m of rest.matchAll(/<[a-zA-Z][^>]*>/g)) {
    for (const a of m[0].matchAll(VISIBLE_ATTR)) texts.push({ start: m.index + a.index, text: a[3] ?? a[4] ?? '' });
  }
  return { scripts, texts };
}

// One check's result printer. errors fail the run; warnings are shown and never fail.
export function print(result) {
  const { name, errors, warnings = [], notes = [] } = result;
  const head = errors.length ? 'FAIL' : 'ok  ';
  console.log(`${head} ${name}: ${errors.length} error(s), ${warnings.length} warning(s)`);
  for (const e of errors) console.log(`  error   ${e.file}:${e.line}  ${e.msg}`);
  for (const w of warnings) console.log(`  warning ${w.file}:${w.line}  ${w.msg}`);
  for (const n of notes) console.log(`  note    ${n}`);
  return errors.length === 0;
}

// Runs a check when its file is the entry point (node tools/checks/x.mjs)
export function runIfMain(meta, run) {
  if (process.argv[1] && meta.url === pathToFileURL(process.argv[1]).href) {
    const ok = print(run());
    process.exitCode = ok ? 0 : 1;
  }
}
