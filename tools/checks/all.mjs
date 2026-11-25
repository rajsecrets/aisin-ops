// The cohort checks in one run (npm run check:cohort). Zero dependencies; each check is also its own script.
//   node tools/checks/all.mjs                 every check
//   node tools/checks/all.mjs copy mock       only the ones named (by file name)
// The six from the owner's list: callables (a), testmode (b), actors (c), mock (d), copy (e), paths (f).
// From the tools audit: events (event and job shapes), dist-leaks (nothing private in dist/), colours (raw colours).
// Exit 1 when any check has an error; warnings never fail.
import { print } from './lib.mjs';

const CHECKS = ['callables', 'testmode', 'actors', 'mock', 'copy', 'paths', 'events', 'dist-leaks', 'colours'];
const want = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const unknown = want.filter((w) => !CHECKS.includes(w));
if (unknown.length) {
  console.error(`unknown check(s): ${unknown.join(', ')}. Known: ${CHECKS.join(', ')}`);
  process.exit(2);
}
let ok = true;
for (const c of want.length ? want : CHECKS) {
  const mod = await import(`./${c}.mjs`);
  let result;
  try {
    result = mod.run();
  } catch (e) {
    result = { name: mod.name || c, errors: [{ file: `tools/checks/${c}.mjs`, line: 0, msg: `the check itself failed: ${e.stack || e}` }] };
  }
  if (!print(result)) ok = false;
}
process.exitCode = ok ? 0 : 1;
