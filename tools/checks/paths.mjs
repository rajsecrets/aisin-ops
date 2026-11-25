// Check (f), storage paths: every Firestore collection that browser or server code reads is one that some code
// writes. A reference is a collection name in doc()/collection()/collectionGroup() (doc(db, 'marks', id),
// db.doc(`marks/${id}`), db.collection('marks'), db.collection(test ? 'a' : 'b')) or a path template handed to a
// helper (readDoc(`windows/${id}`), paths: { window: (id) => `windows/${id}` }) whose first segment is a known
// collection (firestore.rules or a doc()/collection() call). A write is a reference on a line that calls set,
// update, create, add, setDoc, addDoc or updateDoc, or a name that such a line uses and that leads to a collection:
// a ref variable or helper (const ref = db.doc(...), ref.staff(uid)), followed through later declarations, or a
// constant or key holding the name (const STATS = 'cohortStats', COLLECTIONS.waitlists; exported UPPER_CASE
// constants count in every file). Writers: Cloud Functions (firebase/functions) and browser code through the rules.
// A subcollection nothing is seen to write, or a collection only the seed scripts (firebase/scripts) write, is a
// warning; a collection that nothing writes is an error.
// The check is a heuristic: an error is a lead to look at (a typo, or a writer it cannot follow), not a proof.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { browserFiles, codeOf } from './callables.mjs';
import { files, lineAt, read, ROOT, runIfMain } from './lib.mjs';

export const name = 'storage paths';
const NAME = '[a-z][A-Za-z0-9]*';
const Q = '[\'"`]';
const CALL = /\b(doc|collection|collectionGroup)\(\s*([^()]*)\)/g;
const TEMPLATE = new RegExp(`${Q}(${NAME})/(?:\\$\\{|[A-Za-z0-9_-]+${Q}|[A-Za-z0-9_-]+/)`, 'g');
const WRITE = /\.(?:set|update|create|add)\(|\b(?:setDoc|addDoc|updateDoc)\(/;
const CONST_RE = new RegExp(`(?:const\\s+([A-Za-z_$][\\w$]*)\\s*=|([A-Za-z_$][\\w$]*)\\s*:)\\s*${Q}(${NAME})${Q}`, 'g');
const DECL = [
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/,
  /([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?\([^)]*\)\s*=>/,
  /([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/,
  /([A-Za-z_$][\w$]*)\s*:\s*['"`]/,
];
const declOf = (l) => DECL.map((re) => re.exec(l)).find(Boolean)?.[1];
const idRe = (v) => new RegExp(`(?<![\\w$])${v.replace(/\$/g, '\\$')}(?![\\w$])`);

function refsOf(code) {
  const out = [];
  const lit = (s) => new RegExp(`^${Q}(${NAME})(?:/|${Q})`).exec(s)?.[1];
  for (const m of code.matchAll(CALL)) {
    const args = m[2].split(',').map((s) => s.trim());
    if (m[1] === 'collectionGroup') { const n = lit(args[args.length - 1] || ''); if (n) out.push({ i: m.index, n, group: true }); continue; }
    const first = lit(args[0] || '');
    if (!first && /\?/.test(args[0] || '')) {
      for (const q of (args[0] || '').matchAll(new RegExp(`${Q}(${NAME})${Q}`, 'g'))) out.push({ i: m.index, n: q[1] });
      continue;
    }
    // db.doc('a/b'), db.collection('a'): one argument, a path; doc(db, 'a', id, 'b'): the db first
    if (first) {
      const path = /^['"`]([^'"`]*)/.exec(args[0])[1].split('/');
      path.forEach((seg, k) => { if (k % 2 === 0 && new RegExp(`^${NAME}$`).test(seg)) out.push({ i: m.index, n: seg, sub: k > 0 }); });
      continue;
    }
    args.slice(1).forEach((a, k) => { const n = lit(a); if (n && k % 2 === 0) out.push({ i: m.index, n, sub: k > 0 }); });
  }
  for (const m of code.matchAll(TEMPLATE)) {
    const before = code.slice(Math.max(0, m.index - 40), m.index);
    if (/\b(?:doc|collection|collectionGroup)\(\s*$/.test(before)) continue; // counted above
    if (/(?:href|src|url|link|import|fetch)\s*[:=(]?\s*$|https?:\/\/|\/\s*$/i.test(before)) continue;
    out.push({ i: m.index, n: m[1], template: true });
  }
  return out;
}

export function sharedConsts(file) {
  return [...codeOf(file).code.matchAll(CONST_RE)].filter((m) => m[1] && /^[A-Z][A-Z0-9_]*$/.test(m[1])).map((m) => ({ v: m[1], n: m[3] }));
}

function scan(file, shared = []) {
  const { src, code } = codeOf(file);
  const lines = code.split('\n');
  const refs = refsOf(code).map((r) => ({ ...r, line: lineAt(src, r.i) }));
  const vars = new Map();
  const bind = (v, ns) => {
    if (!v) return false;
    if (!vars.has(v)) vars.set(v, new Set());
    const had = vars.get(v).size;
    for (const n of ns) vars.get(v).add(n);
    return vars.get(v).size > had;
  };
  for (const r of refs) bind(declOf(lines[r.line - 1]), [r.n]);
  // a key binds only when it names its collection (COLLECTIONS = { waitlists: 'waitlists' }, waitlistEvents:
  // 'waitlistEntries'), never a field that happens to hold a word (kind: 'attendance')
  for (const m of code.matchAll(CONST_RE)) if (m[1] || m[2] === m[3] || /(?:Collection|Coll|Col|Events|Path)$|^collection$/.test(m[2])) bind(m[1] || m[2], [m[3]]);
  for (const c of shared) if (idRe(c.v).test(code)) bind(c.v, [c.n]);
  // followed on: const ref = db.doc(P.answer(s, u)) makes ref an answers ref (to a fixed point, at most 4 rounds)
  for (let round = 0; round < 4; round++) {
    let grew = false;
    for (const l of lines) {
      const v = declOf(l);
      if (!v) continue;
      const rhs = l.slice(l.search(/[=:]/) + 1);
      for (const [w, ns] of vars) if (w !== v && idRe(w).test(rhs) && bind(v, ns)) grew = true;
    }
    if (!grew) break;
  }
  const writes = new Set();
  lines.forEach((l, k) => {
    if (!WRITE.test(l)) return;
    for (const r of refs) if (r.line === k + 1) writes.add(r.n);
    for (const [v, ns] of vars) if (idRe(v).test(l)) for (const n of ns) writes.add(n);
  });
  return { file, refs, writes };
}

export function run() {
  const errors = [];
  const warnings = [];
  const server = [...files(['firebase/functions/src'], ['.js', '.mjs']), 'firebase/functions/index.js'];
  const browser = browserFiles();
  const seeds = readdirSync(join(ROOT, 'firebase/scripts')).filter((f) => f.endsWith('.mjs')).map((f) => `firebase/scripts/${f}`);
  const shared = [...server, ...browser].flatMap(sharedConsts);
  const scanned = [...server, ...browser].map((f) => scan(f, shared));
  const seedScans = seeds.map((f) => scan(f, shared));
  const written = new Set(scanned.flatMap((s) => [...s.writes]));
  const seedOnly = new Set(seedScans.flatMap((s) => [...s.writes]).filter((n) => !written.has(n)));
  const known = new Set([...read('firebase/firestore.rules').matchAll(/match \/([A-Za-z0-9]+)\//g)].map((m) => m[1]));
  for (const s of scanned) for (const r of s.refs) if (!r.template) known.add(r.n);
  known.delete('databases');
  const reported = new Set();
  for (const s of scanned) {
    for (const r of s.refs) {
      if ((r.template && !known.has(r.n)) || written.has(r.n)) continue;
      const key = `${s.file}|${r.n}`;
      if (reported.has(key)) continue;
      reported.add(key);
      const kind = r.group ? 'collection group' : r.sub ? 'subcollection' : 'collection';
      if (r.sub) warnings.push({ file: s.file, line: r.line, msg: `reads ${kind} ${r.n}/, which no code is seen to write (subcollections are often written through a returned ref)` });
      else if (seedOnly.has(r.n)) warnings.push({ file: s.file, line: r.line, msg: `reads ${kind} ${r.n}/, which only the seed scripts write (firebase/scripts)` });
      else errors.push({ file: s.file, line: r.line, msg: `reads ${kind} ${r.n}/, which no function or browser code is seen to write (a typo, or a writer this check cannot follow)` });
    }
  }
  return { name, errors, warnings, notes: [`${scanned.length} files, ${written.size} names seen written`] };
}

runIfMain(import.meta, run);
