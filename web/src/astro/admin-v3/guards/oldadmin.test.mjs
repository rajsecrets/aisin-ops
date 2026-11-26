// No link a person can click in the new Admin (admin v3) or the Suite opens the old Admin (/admin-v2/). First-run test,
// 25 Nov 2026: Today's "Create your first cohort" and "Check the application form" opened the old Admin's pages.
//   node --test web/src/astro/admin-v3/guards/oldadmin.test.mjs
// Two halves: the source of every v3 and Suite page holds no "/admin-v2/" outside comments and imports (a few named
// uses that are never drawn as a link are listed, each with its reason), and the links the shared shell and the
// Get started guide draw on a v3 page go to v3 places.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { V3_PAGES } from '../pages.js';

const ASTRO = fileURLToPath(new URL('../../', import.meta.url));
const DIRS = ['admin-v3', 'suite', 'forms', 'docs', 'slides', 'ui', 'pages/admin-v3', 'pages/forms'];
// file: why its "/admin-v2/" is not a link a person can click
const ALLOWED = {
  'admin-v3/today.view.js': 'v3Href turns an old address into its v3 page, or into no link',
  'admin-v3/certificates.view.js': 'an unused name (V2), never drawn',
  'admin-v3/orgs.view.js': 'v2Href fills a field the page never draws as a link',
};

const files = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(js|astro)$/.test(n) && !/\.(test|mock|sample)\.|\.mock\.js$|\.sample\.js$/.test(n) ? [p] : [];
  });

// the code without comments and import lines (a module of admin v2 is used, not linked)
const code = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*)/.test(l) && !/^\s*import\b|\bimport\(|from\s+['"]/.test(l))
    .map((l) => l.replace(/\s\/\/\s.*$/, ''))
    .join('\n');

test('no v3 or Suite page links to the old Admin', () => {
  const bad = [];
  for (const d of DIRS) {
    let list = [];
    try {
      list = files(join(ASTRO, d));
    } catch {
      continue;
    }
    for (const f of list) {
      const rel = relative(ASTRO, f).split(sep).join('/');
      if (ALLOWED[rel]) continue;
      if (/\/admin-v2\//.test(code(readFileSync(f, 'utf8')))) bad.push(rel);
    }
  }
  assert.deepEqual(bad, [], 'these link to /admin-v2/: point them at the v3 page');
});

test('the shell and the Get started guide link to v3 places on a v3 page', async () => {
  const S = await import('../../admin-v2/shell.js');
  const G = await import('../../admin-v2/guide.js');
  const { esc } = await import('../../../static/esc.js');
  const { icon } = await import('../../admin-v2/shell.icons.js');
  const { MOCK_PEOPLE } = await import('../../admin-v2/shell.mock.js');
  const limits = await import('../../../../../shared/schemas/cohort-limits.js');
  S.useV3Pages(V3_PAGES);
  try {
    const review = { mock: true, as: 'owner', state: 'new-org' };
    assert.equal(S.newCohortHref(review), '/admin-v3/settings?mock=1&as=owner&state=new-org#cohort-new');
    const m = { active: 'people', me: MOCK_PEOPLE.owner, review, cohorts: [], cohort: null };
    const none = S.noCohortHtml(m, { esc, icon, limits });
    assert.match(none, /href="\/admin-v3\/settings\?[^"]*#cohort-new">Create your first cohort/);
    const vm = G.guideModel({ me: { role: 'admin' }, cohorts: [], setup: null, memory: null, host: 'localhost', href: (k, h = '') => S.hrefFor(k, review, null) + h });
    for (const s of vm.steps) assert.doesNotMatch(s.href, /\/admin-v2\//, s.key);
  } finally {
    S.useV3Pages([]);
  }
  // admin v2's own pages keep their own Cohorts page
  assert.equal(S.newCohortHref({}), '/admin-v2/cohorts#new');
});
