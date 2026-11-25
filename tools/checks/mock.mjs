// Check (d), mock mode: every place browser code reads ?mock (q.get('mock'), q.has('mock')) is gated off the live host,
// as src/astro/admin-v2/shell.js readReview does (v2.10 red team C1): review states run on localhost and the test host
// only. A read passes when, on its line or in the 12 lines around it, the code tests the host against the live-host
// pattern (LIVE_HOST, LIVE_HOSTS, LIVE_SITE, a /aisafetyindia\.(org|com)/ test of location.hostname, a `live` flag,
// readReview) or drops the review keys there, or when the same params object had the review keys deleted on the live
// host earlier in the file (if (live) [...].forEach((k) => Q.delete(k))). Each LIVE_HOST-style constant must cover
// www, .org and .com.
import { browserFiles, codeOf } from './callables.mjs';
import { lineAt, runIfMain } from './lib.mjs';

export const name = 'mock mode';
const READ = /\.(?:get|has)\(\s*['"`]mock['"`]\s*\)|[^\w.]get\(\s*['"`]mock['"`]\s*\)/g;
const GATE = /LIVE_HOSTS?\b|LIVE_SITE\b|aisafetyindia\\?\.\(org\|com\)|aisafetyindia\\\.(?:org|com)|\breadReview\(|!\s*live\b|\blive\s*\?|REVIEW_OFF/;
const CONST = /(?:const|let)\s+(LIVE_HOSTS?|LIVE_SITE)\s*=\s*([^;\n]+)/g;

export function run() {
  const errors = [];
  const list = browserFiles();
  let reads = 0;
  for (const file of list) {
    const { src, code } = codeOf(file);
    const lines = code.split('\n');
    for (const m of code.matchAll(READ)) {
      reads++;
      const line = lineAt(src, m.index);
      const around = lines.slice(Math.max(0, line - 13), line + 12).join('\n');
      const v = /([\w$]+)\s*$/.exec(code.slice(Math.max(0, m.index - 40), m.index))?.[1];
      const cleaned = v && code.slice(0, m.index).split('\n').some((l) => GATE.test(l) && l.includes(`${v}.delete(`));
      if (!GATE.test(around) && !cleaned) errors.push({ file, line, msg: 'reads ?mock with no live-host gate nearby: the sample would run on aisafetyindia.org (gate it like shell.js readReview)' });
    }
    for (const m of code.matchAll(CONST)) {
      const v = m[2];
      if (!(/www/.test(v) && /org/.test(v) && /com/.test(v) && /aisafetyindia/.test(v))) errors.push({ file, line: lineAt(src, m.index), msg: `${m[1]} does not cover www, .org and .com of aisafetyindia: ${v.trim().slice(0, 80)}` });
    }
  }
  return { name, errors, warnings: [], notes: [`${reads} ?mock reads in ${list.length} browser files`] };
}

runIfMain(import.meta, run);
