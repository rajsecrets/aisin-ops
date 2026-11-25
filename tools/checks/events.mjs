// Check (g), event and job shapes in firebase/functions/src/cohort (TOOLS-AUDIT).
//   Events: a call of events.js writeEvent itself (imported from './events.js') passes a third argument with db or
//   collection ({ db }); deps-bound writeEvent (wire.js binds { db }, C08) needs none. Every event input written as an
//   object literal (writeEvent, ev, rawWriteEvent) names a cohortId (or spreads one in).
//   Jobs: no job name has a dot (T04 refuses them; wire.js jobName turns old dotted names into camel case, C06):
//   register('x'), runner.cron('x'), job: 'x', and name: 'x' inside an enqueue/schedule call. wire.js on('a.b') goes
//   through jobName and is fine.
import { files, lineAt, read, runIfMain, scanJs } from './lib.mjs';

export const name = 'event and job shapes';
const DIR = 'firebase/functions/src/cohort';

// the top-level arguments of the call whose "(" is at open, as [start, end] ranges (blank: strings blanked)
function argsAt(blank, open) {
  const out = [];
  let depth = 0;
  let start = open + 1;
  for (let k = open; k < blank.length; k++) {
    const c = blank[k];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') {
      depth--;
      if (depth === 0) { out.push([start, k]); return out; }
    } else if (c === ',' && depth === 1) { out.push([start, k]); start = k + 1; }
  }
  return out;
}

export function run() {
  const errors = [];
  const list = files([DIR], ['.js']);
  let events = 0;
  for (const file of list) {
    const src = read(file);
    const { code, blank } = scanJs(src);
    const raw = /import\s*\{[^}]*\bwriteEvent\b(?!\s+as)[^}]*\}\s*from\s*'\.\/events\.js'/.test(code);
    const rawAlias = /import\s*\{[^}]*\bwriteEvent\s+as\s+([\w$]+)[^}]*\}\s*from\s*'\.\/events\.js'/.exec(code)?.[1];
    for (const m of blank.matchAll(/(?<![\w$.])(writeEvent|rawWriteEvent|ev)\s*\(/g)) {
      if (/function\s*$|async\s*$/.test(blank.slice(Math.max(0, m.index - 15), m.index))) continue;
      const before = blank.slice(Math.max(0, m.index - 12), m.index);
      if (/(?:const|let|function)\s+$/.test(before)) continue;
      const open = m.index + m[0].length - 1;
      const args = argsAt(blank, open).map(([a, b]) => code.slice(a, b).trim());
      if (/^[\w$]+$/.test(args[0] || '') && args.length === 1) continue; // ev(x) with one argument: not an event call
      const line = lineAt(src, m.index);
      const input = args[1] ?? args[0] ?? '';
      const isRaw = (m[1] === 'writeEvent' && raw) || (rawAlias && m[1] === rawAlias);
      if (m[1] === 'ev' && args.length < 2) continue;
      events++;
      if (isRaw && !/\bdb\b|collection/.test(args[2] || '')) errors.push({ file, line, msg: 'calls events.js writeEvent without { db } (or { collection }) as the third argument: it throws at run time' });
      if (input.startsWith('{') && !/\bcohortId\b|\.\.\./.test(input)) errors.push({ file, line, msg: `event without a cohortId: ${input.replace(/\s+/g, ' ').slice(0, 90)}` });
    }
    const dotted = [];
    for (const m of code.matchAll(/\b(?:register|cron)\(\s*'([^']*\.[^']*)'/g)) dotted.push(m);
    for (const m of code.matchAll(/\bjob\s*:\s*'([^']*\.[^']*)'/g)) dotted.push(m);
    for (const m of blank.matchAll(/\b(?:enqueue|schedule)\s*\(/g)) {
      const args = argsAt(blank, m.index + m[0].length - 1);
      if (!args.length) continue;
      const text = code.slice(args[0][0], args[0][1]);
      const n = /\bname\s*:\s*'([^']*\.[^']*)'/.exec(text);
      if (n) dotted.push({ 1: n[1], index: args[0][0] + n.index });
    }
    for (const m of dotted) errors.push({ file, line: lineAt(src, m.index), msg: `job name '${m[1]}' has a dot (T04 refuses dots; use camel case, wire.js jobName C06)` });
  }
  return { name, errors, warnings: [], notes: [`${events} event writes in ${list.length} files`] };
}

runIfMain(import.meta, run);
