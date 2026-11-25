// Check (h), nothing private ships: no test, spec, INTEGRATION note, Markdown file, review report or Stryker/c8 output
// ends up in dist/ (what the server serves). Sample data for the review states (*.mock.js) is allowed: the pages
// load it on localhost and the test host only.
import { files, runIfMain } from './lib.mjs';

export const name = 'dist leaks';
const BAD = [
  [/\.(test|spec)\.[cm]?[jt]s$/, 'a test file'],
  [/(^|\/)INTEGRATION[^/]*$/i, 'an INTEGRATION note'],
  [/\.md$/i, 'a Markdown file'],
  [/(^|\/)(coverage|\.stryker-tmp|reports|test-results|playwright-report)\//, 'a test or coverage report'],
  [/\.prop\.test\.|\.fakedb\.|(^|\/)testkit\//, 'a test helper'],
  [/\.(log|map)$/, 'a log or source map'],
];

export function run() {
  const errors = [];
  const list = files(['web/dist'], [''], { skip: null });
  for (const file of list) {
    const bad = BAD.find(([re]) => re.test(file.slice('web/dist/'.length)));
    if (bad) errors.push({ file, line: 1, msg: `${bad[1]} is in dist/ and would be served` });
  }
  return { name, errors, warnings: [], notes: [`${list.length} files in dist/`] };
}

runIfMain(import.meta, run);
